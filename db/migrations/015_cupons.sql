-- Cupons de desconto. Rodar uma vez no SQL Editor do Supabase (pode repetir sem efeito colateral).
-- Regras:
-- * O desconto vale só sobre os produtos (subtotal); o frete não muda.
-- * Percentual de 1% a 90%. Valor fixo exige pedido mínimo maior que o desconto (o total nunca zera).
-- * O limite de usos conta pedidos com cupom que não foram cancelados (Pix expirado devolve o uso).
-- * O servidor da loja valida tudo de novo ao criar o pedido; o navegador nunca define o desconto.
-- * Nenhum cupom é criado aqui: só quem administra a loja cria, pelo painel.
begin;

create table if not exists sports.coupons (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z0-9]{3,30}$'),
  kind text not null check (kind in ('percent', 'fixed')),
  value integer not null check (value > 0),
  min_subtotal_cents integer not null default 0 check (min_subtotal_cents >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  max_uses integer check (max_uses is null or max_uses > 0),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (kind <> 'percent' or value <= 90),
  check (kind <> 'fixed' or min_subtotal_cents > value),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table if not exists sports.coupon_redemptions (
  order_id uuid primary key references sports.orders on delete cascade,
  coupon_id bigint not null references sports.coupons,
  discount_cents integer not null check (discount_cents > 0),
  created_at timestamptz not null default now()
);
create index if not exists coupon_redemptions_coupon on sports.coupon_redemptions(coupon_id);
revoke all on sports.coupons, sports.coupon_redemptions from public;
alter table sports.coupons enable row level security;
alter table sports.coupon_redemptions enable row level security;

-- Avalia um cupom para um subtotal. reason: null (válido), 'invalido', 'minimo', 'esgotado'.
create or replace function sports.coupon_evaluate(p_code text, p_subtotal integer)
returns table(coupon_id bigint, code text, discount_cents integer, reason text, min_subtotal_cents integer)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  c sports.coupons%rowtype;
  used integer;
begin
  select * into c from sports.coupons x where x.code = upper(btrim(coalesce(p_code, '')));
  if not found or not c.active or (c.starts_at is not null and c.starts_at > now()) or (c.ends_at is not null and c.ends_at <= now()) then
    return query select null::bigint, null::text, 0, 'invalido'::text, null::integer; return;
  end if;
  if p_subtotal < c.min_subtotal_cents then
    return query select c.id, c.code, 0, 'minimo'::text, c.min_subtotal_cents; return;
  end if;
  if c.max_uses is not null then
    select count(*) into used from sports.coupon_redemptions r join sports.orders o on o.id = r.order_id
      where r.coupon_id = c.id and o.status <> 'cancelled';
    if used >= c.max_uses then
      return query select c.id, c.code, 0, 'esgotado'::text, c.min_subtotal_cents; return;
    end if;
  end if;
  return query select c.id, c.code,
    least(case when c.kind = 'percent' then (p_subtotal::bigint * c.value / 100)::integer else c.value end, p_subtotal - 1),
    null::text, c.min_subtotal_cents;
end $$;
revoke all on function sports.coupon_evaluate(text, integer) from public;

-- Aplica o cupom a um pedido recém-criado, antes de qualquer cobrança. Idempotente para o mesmo código.
create or replace function sports.apply_order_coupon(p_order uuid, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  o sports.orders%rowtype;
  previous sports.coupon_redemptions%rowtype;
  e record;
begin
  select * into o from sports.orders where id = p_order for update;
  if not found then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  -- Reenvio do mesmo formulário: o cupom já aplicado vale, seja qual for a situação atual do pedido.
  select * into previous from sports.coupon_redemptions where order_id = p_order;
  if found then
    if (select c.code from sports.coupons c where c.id = previous.coupon_id) = upper(btrim(p_code)) then
      return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents);
    end if;
    raise exception using errcode = 'P0110', message = 'O pedido já tem outro cupom.';
  end if;
  if o.status <> 'awaiting_payment' then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  if exists (select 1 from sports.payments p where p.order_id = p_order and p.status in ('pending', 'paid', 'refunded')) then
    raise exception using errcode = 'P0110', message = 'O pedido já tem cobrança.';
  end if;
  -- Trava o cupom para o limite de usos valer mesmo com pedidos simultâneos.
  perform 1 from sports.coupons c where c.code = upper(btrim(coalesce(p_code, ''))) for update;
  select * into e from sports.coupon_evaluate(p_code, o.subtotal_cents);
  if e.reason is not null or e.discount_cents < 1 then
    raise exception using errcode = 'P0111', message = coalesce(e.reason, 'invalido');
  end if;
  update sports.orders set discount_cents = e.discount_cents where id = p_order returning * into o;
  insert into sports.coupon_redemptions(order_id, coupon_id, discount_cents) values (p_order, e.coupon_id, e.discount_cents);
  return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents);
end $$;
revoke all on function sports.apply_order_coupon(uuid, text) from public;

-- Painel: listar, criar, ativar e desativar (não apaga cupons nem histórico de uso).
create or replace function public.sc_cupom(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  codigo text := upper(btrim(coalesce(dados->>'codigo', '')));
  tipo text := coalesce(dados->>'tipo', '');
  valor integer;
  minimo integer;
  limite integer;
  inicio timestamptz;
  fim timestamptz;
  resultado jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(l) order by l.criado desc), '[]') into resultado from (
      select c.code codigo, c.kind tipo, c.value valor, c.min_subtotal_cents minimo, c.starts_at inicio, c.ends_at fim,
             c.max_uses limite, c.active ativo, c.created_at criado,
             (select count(*) from sports.coupon_redemptions r join sports.orders o on o.id = r.order_id
               where r.coupon_id = c.id and o.status <> 'cancelled')::int usos,
             (select count(*) from sports.coupon_redemptions r join sports.orders o on o.id = r.order_id
               where r.coupon_id = c.id and o.status not in ('awaiting_payment', 'cancelled'))::int pagos
      from sports.coupons c order by c.created_at desc limit 200) l;
    return resultado;
  end if;
  if codigo !~ '^[A-Z0-9]{3,30}$' then raise exception 'Código: 3 a 30 letras ou números, sem espaços.'; end if;
  if acao = 'criar' then
    if tipo not in ('percent', 'fixed') then raise exception 'Escolha o tipo de desconto.'; end if;
    begin
      valor := (dados->>'valor')::integer;
      minimo := coalesce(nullif(dados->>'minimo', ''), '0')::integer;
      limite := nullif(dados->>'limite', '')::integer;
      inicio := nullif(dados->>'inicio', '')::timestamptz;
      fim := nullif(dados->>'fim', '')::timestamptz;
    exception when others then raise exception 'Confira os números e as datas.';
    end;
    if valor is null or valor < 1 or (tipo = 'percent' and valor > 90) then raise exception 'Percentual de 1 a 90, ou valor maior que zero.'; end if;
    if tipo = 'fixed' and minimo <= valor then raise exception 'No desconto em reais, o pedido mínimo precisa ser maior que o desconto.'; end if;
    if minimo < 0 or (limite is not null and limite < 1) then raise exception 'Pedido mínimo e limite de usos não podem ser negativos.'; end if;
    if fim is not null and fim <= coalesce(inicio, now()) then raise exception 'A data final precisa ser depois do início.'; end if;
    if exists (select 1 from sports.coupons where code = codigo) then raise exception 'Já existe um cupom com esse código.'; end if;
    insert into sports.coupons(code, kind, value, min_subtotal_cents, starts_at, ends_at, max_uses, created_by)
      values (codigo, tipo, valor, minimo, inicio, fim, limite, auth.uid());
  elsif acao in ('ativar', 'desativar') then
    update sports.coupons set active = (acao = 'ativar') where code = codigo;
    if not found then raise exception 'Cupom não encontrado.'; end if;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'cupom.' || acao, codigo);
  return 'true'::jsonb;
end $$;
revoke all on function public.sc_cupom(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_cupom(text, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.sc_cupom(text, jsonb) to authenticated;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;

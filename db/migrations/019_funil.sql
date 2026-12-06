-- Funil de conversão próprio e anônimo (visitas → produto → carrinho → checkout → pedido pago).
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–018 (pode repetir sem efeito colateral).
--
-- Privacidade (LGPD):
-- * Nenhum cookie, nenhum IP, e-mail ou identificador guardado. O "visitante" é um resumo de 16 caracteres de
--   (sal do dia + IP + navegador), calculado no servidor. O sal é sorteado por dia e apagado no dia seguinte:
--   depois disso não dá para ligar o resumo a ninguém, nem juntar dias diferentes (visitantes = únicos por dia).
-- * Eventos com mais de 400 dias são apagados automaticamente.
-- * Pedidos e receita NÃO vêm destes eventos: vêm de sports.orders/sports.payments (fonte oficial).
begin;

create table if not exists sports.funnel_salts (
  day date primary key,
  salt text not null default gen_random_uuid()::text
);
alter table sports.funnel_salts enable row level security;
revoke all on sports.funnel_salts from public;

create table if not exists sports.funnel_events (
  id bigint generated always as identity primary key,
  day date not null default (now() at time zone 'America/Sao_Paulo')::date,
  event text not null check (event in ('page_view', 'view_item', 'search', 'add_to_cart', 'begin_checkout')),
  visitor text not null check (visitor ~ '^[0-9a-f]{16}$'),
  product_slug text check (product_slug is null or product_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(product_slug) <= 100),
  search_term text check (search_term is null or length(search_term) <= 100),
  results integer check (results is null or results between 0 and 1000000),
  value_cents integer check (value_cents is null or value_cents between 0 and 100000000),
  created_at timestamptz not null default now()
);
create index if not exists funnel_events_day_event on sports.funnel_events(day, event);
alter table sports.funnel_events enable row level security;
revoke all on sports.funnel_events from public;

/** Sal do dia (cria se faltar) e limpeza: apaga sais antigos e eventos com mais de 400 dias. */
create or replace function sports.funnel_salt() returns text language plpgsql set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; s text;
begin
  insert into sports.funnel_salts(day) values (hoje) on conflict (day) do nothing;
  select salt into s from sports.funnel_salts where day = hoje;
  delete from sports.funnel_salts where day < hoje;
  delete from sports.funnel_events where day < hoje - 400;
  return s;
end $$;
revoke all on function sports.funnel_salt() from public;

-- =============================================================== PAINEL: FUNIL
create or replace function public.sc_funil(dias integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  inicio date;
  desde timestamptz;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if dias is null or dias not between 1 and 400 then raise exception 'Período inválido.'; end if;
  inicio := hoje - (dias - 1);
  desde := inicio::timestamp at time zone 'America/Sao_Paulo';

  with ev as (select * from sports.funnel_events where day >= inicio),
  uv as (select event, count(distinct (day, visitor))::int n from ev group by event),
  pagos as (
    select o.id, o.total_cents, (p.paid_at at time zone 'America/Sao_Paulo')::date dia
    from sports.orders o join lateral (
      select min(paid_at) paid_at from sports.payments where order_id = o.id and status = 'paid'
    ) p on p.paid_at is not null
    where p.paid_at >= desde
  )
  select jsonb_build_object(
    'dias', dias, 'inicio', inicio,
    'medindo_desde', (select min(day) from sports.funnel_events),
    'visitantes', (select count(distinct (day, visitor))::int from ev),
    'viram_produto', coalesce((select n from uv where event = 'view_item'), 0),
    'buscaram', coalesce((select n from uv where event = 'search'), 0),
    'adicionaram', coalesce((select n from uv where event = 'add_to_cart'), 0),
    'checkout', coalesce((select n from uv where event = 'begin_checkout'), 0),
    'pedidos_criados', (select count(*)::int from sports.orders where created_at >= desde),
    'pedidos_pagos', (select count(*)::int from pagos),
    'receita_centavos', (select coalesce(sum(total_cents), 0)::bigint from pagos),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia,
        'visitantes', (select count(distinct visitor) from ev where day = d.dia),
        'carrinho', (select count(distinct visitor) from ev where day = d.dia and event = 'add_to_cart'),
        'checkout', (select count(distinct visitor) from ev where day = d.dia and event = 'begin_checkout'),
        'pedidos', (select count(*) from pagos where pagos.dia = d.dia),
        'receita_centavos', (select coalesce(sum(total_cents), 0) from pagos where pagos.dia = d.dia)) order by d.dia), '[]')
      from (select generate_series(inicio, hoje, interval '1 day')::date dia) d),
    'buscas', (select coalesce(jsonb_agg(to_jsonb(b) order by b.vezes desc), '[]') from (
        select search_term termo, count(*)::int vezes, bool_or(results = 0) sem_resultado, min(results) resultados
        from ev where event = 'search' and search_term is not null group by search_term order by count(*) desc limit 15) b),
    'produtos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.visitantes desc), '[]') from (
        select product_slug slug, count(distinct (day, visitor)) filter (where event = 'view_item')::int visitantes,
          count(distinct (day, visitor)) filter (where event = 'add_to_cart')::int adicionaram
        from ev where product_slug is not null group by product_slug
        order by count(distinct (day, visitor)) filter (where event = 'view_item') desc limit 15) t)
  ) into r;
  return r;
end $$;
revoke all on function public.sc_funil(integer) from public;
grant execute on function public.sc_funil(integer) to authenticated;

notify pgrst, 'reload schema';
commit;

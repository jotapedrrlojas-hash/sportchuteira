-- Order bump: oferta adicional no carrinho ("Complete seu pedido"), configurada em Configurações → Checkout.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–080 (pode repetir sem efeito colateral).
-- Reversão: db/reverter/082_order_bump_down.sql. Não altera produto, campanha, cupom nem pedido existente.
--
-- O que muda:
--   1. sports.order_bumps: as ofertas (produto real, variações, preço, quando aparece, prioridade e validade).
--   2. sports.order_bump_lines: item do pedido que veio da oferta, com preço normal, preço cobrado e desconto.
--   3. sports.order_bump_events: visualizações, adições e remoções, uma por visitante (resumo anônimo) por dia.
--   4. sports.order_bump_for_cart / apply_order_bump: escolhem a oferta do carrinho e aplicam o preço no pedido.
--   5. apply_order_campaigns e apply_order_coupon: iguais às de hoje, mas o adicional não conta como segunda chuteira,
--      não dispara brinde e não recebe cupom. Pedido sem adicional dá exatamente o mesmo resultado de antes.
--   6. public.sc_order_bump: cadastro e métricas no painel.
begin;

-- 1. Tabelas ------------------------------------------------------------------------------------------------------
create table if not exists sports.order_bumps (
  id bigint generated always as identity primary key,
  name text not null check (length(btrim(name)) between 3 and 80),
  title text not null default 'Complete seu pedido' check (length(btrim(title)) between 3 and 60),
  description text not null default '' check (length(description) <= 140),
  image_key text check (image_key is null or length(image_key) between 3 and 300),
  product_id uuid not null references sports.products,
  variant_ids uuid[] not null default '{}', -- vazio = todas as variações à venda
  price_mode text not null check (price_mode in ('price', 'percent', 'amount')),
  price_value integer not null check (price_value > 0),
  trigger_scope text not null default 'all' check (trigger_scope in ('all', 'products', 'category', 'campaign')),
  trigger_values text[] not null default '{}',
  min_quantity integer not null default 1 check (min_quantity between 1 and 99),
  min_subtotal_cents integer not null default 0 check (min_subtotal_cents >= 0),
  max_quantity integer not null default 1 check (max_quantity between 1 and 10),
  priority integer not null default 0 check (priority between 0 and 999),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default false,
  deleted_at timestamptz, -- excluir esconde a oferta; pedidos e métricas continuam
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at),
  check (price_mode <> 'percent' or price_value between 1 and 90),
  check ((trigger_scope = 'all') = (cardinality(trigger_values) = 0))
);

create table if not exists sports.order_bump_lines (
  order_id uuid not null,
  variant_id uuid not null,
  bump_id bigint not null references sports.order_bumps,
  bump_name text not null,
  quantity integer not null check (quantity > 0),
  normal_price_cents integer not null check (normal_price_cents > 0),
  charged_price_cents integer not null check (charged_price_cents > 0 and charged_price_cents <= normal_price_cents),
  discount_cents integer generated always as ((normal_price_cents - charged_price_cents) * quantity) stored,
  created_at timestamptz not null default now(),
  primary key (order_id), -- uma oferta por pedido
  foreign key (order_id, variant_id) references sports.order_items on delete cascade
);
create index if not exists order_bump_lines_bump on sports.order_bump_lines (bump_id);

create table if not exists sports.order_bump_events (
  bump_id bigint not null references sports.order_bumps,
  day date not null default (now() at time zone 'America/Sao_Paulo')::date,
  event text not null check (event in ('view', 'add', 'remove')),
  visitor text not null check (visitor ~ '^[0-9a-f]{16}$'),
  primary key (bump_id, day, event, visitor)
);

alter table sports.order_bumps enable row level security;
alter table sports.order_bump_lines enable row level security;
alter table sports.order_bump_events enable row level security;
revoke all on sports.order_bumps, sports.order_bump_lines, sports.order_bump_events from public;

-- 2. Regras -------------------------------------------------------------------------------------------------------
/** Preço da oferta para uma variação. Nunca acima do preço normal; desconto em reais maior que o preço não vale. */
create or replace function sports.order_bump_price(b sports.order_bumps, p_normal integer) returns integer
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case b.price_mode
    when 'price' then least(b.price_value, p_normal)
    when 'percent' then greatest(p_normal - round(p_normal * b.price_value / 100.0)::integer, 1)
    else case when b.price_value < p_normal then p_normal - b.price_value else p_normal end end;
$$;
revoke all on function sports.order_bump_price(sports.order_bumps, integer) from public;

/**
 * A compra dá direito à oferta? p_items = [{product_id, quantity, unit_price_cents}] SEM o próprio adicional e sem brindes.
 * O valor mínimo é dos produtos a preço de loja, antes de cupom e promoções.
 */
create or replace function sports.order_bump_applies(b sports.order_bumps, p_items jsonb) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(sum((x->>'quantity')::bigint * (x->>'unit_price_cents')::bigint), 0) >= b.min_subtotal_cents
     and coalesce(sum((x->>'quantity')::bigint) filter (where case b.trigger_scope
       when 'all' then true
       when 'products' then exists (select 1 from sports.products p where p.id = (x->>'product_id')::uuid and p.slug = any(b.trigger_values))
       when 'category' then exists (select 1 from sports.products p join sports.categories k on k.id = p.category_id
         where p.id = (x->>'product_id')::uuid and k.slug = any(b.trigger_values))
       else exists (select 1 from sports.campaigns c where c.id::text = any(b.trigger_values) and c.active
         and now() >= c.starts_at and now() < c.ends_at and sports.campaign_matches(c, (x->>'product_id')::uuid)) end), 0) >= b.min_quantity
  from jsonb_array_elements(p_items) x;
$$;
revoke all on function sports.order_bump_applies(sports.order_bumps, jsonb) from public;

/** Variações da oferta à venda agora, com preço normal e preço da oferta. */
create or replace function sports.order_bump_variants(b sports.order_bumps) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('sku', c.sku, 'size', c.size_label, 'color', c.color_label, 'normal_cents', c.unit_price_cents,
      'price_cents', sports.order_bump_price(b, c.unit_price_cents),
      'max', case when c.unlimited_stock then b.max_quantity else least(b.max_quantity, c.available_quantity)::integer end)
    order by c.color_label, case when c.size_label ~ '^[0-9]{1,3}$' then c.size_label::integer end, array_position(array['PP','P','M','G','GG','XG','XGG'], c.size_label), c.size_label), '[]')
  from sports.checkout_catalog c join sports.variants v on v.sku = c.sku
  where v.product_id = b.product_id and (cardinality(b.variant_ids) = 0 or v.id = any(b.variant_ids))
    and (c.unlimited_stock or c.available_quantity > 0);
$$;
revoke all on function sports.order_bump_variants(sports.order_bumps) from public;

/**
 * Sem p_bump: a oferta a mostrar neste carrinho (a de maior prioridade; uma só) ou null.
 * Com p_bump e p_sku: situação do adicional já escolhido. situacao = ok | condicao | encerrada | repetido | indisponivel.
 * p_lines = [{sku, quantity}] dos itens comuns; p_gifts = SKUs dos brindes automáticos (o mesmo produto não é oferecido).
 */
create or replace function sports.order_bump_for_cart(p_lines jsonb, p_gifts text[] default '{}', p_bump bigint default null, p_sku text default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  items jsonb; b sports.order_bumps%rowtype; variacoes jsonb; escolhida jsonb; situacao text := 'ok';
  v record; no_carrinho uuid[]; brindes uuid[];
begin
  select coalesce(jsonb_agg(jsonb_build_object('product_id', v1.product_id, 'sku', c.sku, 'quantity', q.quantity, 'unit_price_cents', c.unit_price_cents)), '[]'),
         coalesce(array_agg(v1.product_id), '{}')
    into items, no_carrinho
    from jsonb_to_recordset(case when jsonb_typeof(p_lines) = 'array' then p_lines else '[]' end) q(sku text, quantity integer)
    join sports.checkout_catalog c on c.sku = q.sku join sports.variants v1 on v1.sku = c.sku where q.quantity between 1 and 99;
  select coalesce(array_agg(product_id), '{}') into brindes from sports.variants where sku = any(coalesce(p_gifts, '{}'));

  if p_bump is null then
    if jsonb_array_length(items) = 0 then return null; end if;
    for b in select * from sports.order_bumps o where o.active and o.deleted_at is null and now() >= o.starts_at and (o.ends_at is null or now() < o.ends_at)
             order by o.priority desc, o.id desc loop
      if b.product_id = any(no_carrinho) or b.product_id = any(brindes) or not sports.order_bump_applies(b, items) then continue; end if;
      variacoes := sports.order_bump_variants(b);
      if jsonb_array_length(variacoes) > 0 then exit; end if;
      variacoes := null;
    end loop;
    if variacoes is null then return null; end if;
  else
    select * into b from sports.order_bumps where id = p_bump;
    if not found then return null; end if;
    select c.sku, c.size_label, c.color_label, c.unit_price_cents, c.unlimited_stock, c.available_quantity, x.id, x.product_id into v
      from sports.checkout_catalog c join sports.variants x on x.sku = c.sku where c.sku = p_sku and x.product_id = b.product_id;
    variacoes := sports.order_bump_variants(b);
    if v.id is null or not (v.unlimited_stock or v.available_quantity > 0) then situacao := 'indisponivel';
    elsif exists (select 1 from jsonb_array_elements(items) x where x->>'sku' = p_sku) or b.product_id = any(brindes) then situacao := 'repetido';
    elsif not b.active or b.deleted_at is not null or now() < b.starts_at or (b.ends_at is not null and now() >= b.ends_at)
          or (cardinality(b.variant_ids) > 0 and not v.id = any(b.variant_ids)) then situacao := 'encerrada';
    elsif jsonb_array_length(items) = 0 or not sports.order_bump_applies(b, items) then situacao := 'condicao';
    end if;
    if v.id is not null then
      escolhida := jsonb_build_object('sku', v.sku, 'size', v.size_label, 'color', v.color_label, 'normal_cents', v.unit_price_cents,
        'price_cents', sports.order_bump_price(b, v.unit_price_cents),
        'max', case when v.unlimited_stock then b.max_quantity else least(b.max_quantity, v.available_quantity)::integer end);
    end if;
  end if;
  return (select jsonb_build_object('id', b.id, 'situacao', situacao, 'title', b.title, 'description', b.description, 'slug', p.slug, 'product_name', p.name,
      'image', coalesce(b.image_key, (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1)),
      'max_quantity', b.max_quantity, 'variants', variacoes, 'variant', escolhida,
      'rating', (select jsonb_build_object('avg', round(avg(r.rating)::numeric, 1), 'count', count(*)) from sports.public_reviews r where r.slug = p.slug having count(*) > 0))
    from sports.products p where p.id = b.product_id);
end $$;
revoke all on function sports.order_bump_for_cart(jsonb, text[], bigint, text) from public;

/**
 * Aplica o preço da oferta ao item já gravado no pedido (chamada logo depois da montagem, antes de promoções e cupom).
 * Confere tudo de novo no banco; p_preco é o que o cliente viu. Mudou: P0130 e nada é cobrado. Pode repetir.
 */
create or replace function sports.apply_order_bump(p_order uuid, p_bump bigint, p_sku text, p_quantity integer, p_preco integer)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  o sports.orders%rowtype; b sports.order_bumps%rowtype; l sports.order_bump_lines%rowtype; i sports.order_items%rowtype;
  items jsonb; unitario integer;
begin
  select * into o from sports.orders where id = p_order for update;
  if not found then raise exception using errcode = 'P0130', message = 'Pedido indisponível.'; end if;
  select * into i from sports.order_items where order_id = p_order and sku_snapshot = p_sku and not is_gift;
  select * into l from sports.order_bump_lines where order_id = p_order;
  if found then
    if l.bump_id = p_bump and l.variant_id = i.variant_id and l.quantity = p_quantity and l.charged_price_cents = p_preco then
      return jsonb_build_object('total_cents', o.total_cents, 'discount_cents', o.discount_cents, 'reused', true);
    end if;
    raise exception using errcode = 'P0130', message = 'O pedido já tem outra oferta.';
  end if;
  if o.status <> 'awaiting_payment' or o.discount_cents <> 0 or exists (select 1 from sports.order_campaign_runs where order_id = p_order)
     or exists (select 1 from sports.payments p where p.order_id = p_order and p.status in ('pending', 'paid', 'refunded')) then
    raise exception using errcode = 'P0130', message = 'Pedido indisponível para a oferta.';
  end if;
  select * into b from sports.order_bumps where id = p_bump for share;
  if b.id is null or i.variant_id is null or i.quantity <> p_quantity or p_quantity > b.max_quantity
     or not b.active or b.deleted_at is not null or now() < b.starts_at or (b.ends_at is not null and now() >= b.ends_at)
     or not exists (select 1 from sports.variants v where v.id = i.variant_id and v.product_id = b.product_id
       and (cardinality(b.variant_ids) = 0 or v.id = any(b.variant_ids))) then
    raise exception using errcode = 'P0130', message = 'A oferta mudou.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('product_id', v.product_id, 'quantity', oi.quantity, 'unit_price_cents', oi.unit_price_cents)), '[]')
    into items from sports.order_items oi join sports.variants v on v.id = oi.variant_id
    where oi.order_id = p_order and not oi.is_gift and oi.variant_id <> i.variant_id;
  unitario := sports.order_bump_price(b, i.unit_price_cents);
  if jsonb_array_length(items) = 0 or unitario is distinct from p_preco or not sports.order_bump_applies(b, items) then
    raise exception using errcode = 'P0130', message = 'A oferta mudou.';
  end if;
  insert into sports.order_bump_lines (order_id, variant_id, bump_id, bump_name, quantity, normal_price_cents, charged_price_cents)
    values (p_order, i.variant_id, b.id, b.name, i.quantity, i.unit_price_cents, unitario);
  update sports.order_items set unit_price_cents = unitario where order_id = p_order and variant_id = i.variant_id;
  update sports.orders set subtotal_cents = subtotal_cents - (i.unit_price_cents - unitario) * i.quantity where id = p_order returning * into o;
  return jsonb_build_object('total_cents', o.total_cents, 'discount_cents', o.discount_cents, 'reused', false);
end $$;
revoke all on function sports.apply_order_bump(uuid, bigint, text, integer, integer) from public;

/** Uma contagem por visitante, oferta e dia. Quem adiciona também viu: a taxa de adesão nunca passa de 100%. */
create or replace function sports.order_bump_event(p_bump bigint, p_event text, p_visitor text) returns void
language sql volatile security definer set search_path = pg_catalog, pg_temp as $$
  insert into sports.order_bump_events (bump_id, event, visitor)
    select b.id, e, p_visitor from sports.order_bumps b cross join unnest(case when p_event = 'add' then array['view', 'add'] else array[p_event] end) e
    where b.id = p_bump and b.deleted_at is null
  on conflict do nothing;
$$;
revoke all on function sports.order_bump_event(bigint, text, text) from public;

-- 3. Promoções e cupom ignoram o adicional ------------------------------------------------------------------------
create or replace function sports.apply_order_campaigns(p_order uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  o sports.orders%rowtype;
  items jsonb; r jsonb; gift jsonb; expires timestamptz; unlimited boolean;
  applied jsonb := '[]'; disc integer;
begin
  select * into o from sports.orders where id = p_order for update;
  if not found then raise exception using errcode = 'P0120', message = 'Pedido indisponível.'; end if;
  if exists (select 1 from sports.order_campaign_runs where order_id = p_order) then
    return jsonb_build_object('discount_cents', (select campaign_discount_cents from sports.order_campaign_runs where order_id = p_order),
      'gifts', (select coalesce(jsonb_agg(oi.sku_snapshot order by oi.sku_snapshot), '[]') from sports.order_items oi where oi.order_id = p_order and oi.is_gift),
      'total_cents', o.total_cents, 'reused', true);
  end if;
  if o.status <> 'awaiting_payment' or o.discount_cents <> 0
     or exists (select 1 from sports.payments p where p.order_id = p_order and p.status in ('pending', 'paid', 'refunded')) then
    raise exception using errcode = 'P0120', message = 'Pedido indisponível para promoções.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('variant_id', oi.variant_id, 'sku', oi.sku_snapshot, 'product_id', v.product_id,
           'quantity', oi.quantity, 'unit_price_cents', oi.unit_price_cents)), '[]')
    into items from sports.order_items oi join sports.variants v on v.id = oi.variant_id where oi.order_id = p_order and not oi.is_gift
      -- O adicional (order bump) não conta para brinde, combo nem desconto.
      and not exists (select 1 from sports.order_bump_lines l where l.order_id = oi.order_id and l.variant_id = oi.variant_id);
  r := sports.campaign_eval(items);
  select a.reservation_expires_at into expires from sports.order_assembly_requests a where a.order_id = p_order;
  expires := coalesce(expires, clock_timestamp() + interval '15 minutes');

  for gift in select * from jsonb_array_elements(r->'gifts') loop
    if exists (select 1 from sports.order_items where order_id = p_order and variant_id = (gift->>'variant_id')::uuid) then continue; end if;
    select v.unlimited_stock into unlimited from sports.variants v where v.id = (gift->>'variant_id')::uuid and v.active for share;
    if unlimited is null then continue; end if;
    if not unlimited then
      update sports.inventory i set reserved = i.reserved + 1
        where i.variant_id = (gift->>'variant_id')::uuid and i.on_hand - i.reserved >= 1;
      if not found then continue; end if;  -- acabou agora: o pedido segue sem este brinde
    end if;
    insert into sports.order_items (order_id, variant_id, sku_snapshot, product_snapshot, size_snapshot, color_snapshot, quantity, unit_price_cents, is_gift)
      values (p_order, (gift->>'variant_id')::uuid, gift->>'sku', 'Brinde: ' || (gift->>'product_name'), gift->>'size', gift->>'color', 1, 0, true);
    if not unlimited then
      insert into sports.stock_reservations (order_id, variant_id, quantity, expires_at) values (p_order, (gift->>'variant_id')::uuid, 1, expires);
    end if;
    insert into sports.order_campaigns (order_id, campaign_id, campaign_name, benefit, gift_variant_id)
      values (p_order, (gift->>'campaign_id')::bigint, gift->>'campaign', 'gift', (gift->>'variant_id')::uuid);
    applied := applied || jsonb_build_array(gift->>'sku');
  end loop;

  disc := least(coalesce((r->>'discount_cents')::integer, 0), o.subtotal_cents - 1);
  if disc > 0 then
    update sports.orders set discount_cents = disc where id = p_order returning * into o;
    insert into sports.order_campaigns (order_id, campaign_id, campaign_name, benefit, discount_cents)
      values (p_order, (r->'discount'->>'campaign_id')::bigint, r->'discount'->>'campaign', 'discount', disc);
  else
    disc := 0;
  end if;
  insert into sports.order_campaign_runs (order_id, campaign_discount_cents) values (p_order, disc);
  return jsonb_build_object('discount_cents', disc, 'gifts', applied, 'total_cents', o.total_cents, 'reused', false);
end $$;
revoke all on function sports.apply_order_campaigns(uuid) from public;
create or replace function sports.apply_order_coupon(p_order uuid, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  o sports.orders%rowtype;
  previous sports.coupon_redemptions%rowtype;
  e record;
  campaign integer;
  adicional integer; -- order bump: fora da base do cupom
begin
  select * into o from sports.orders where id = p_order for update;
  if not found then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  select * into previous from sports.coupon_redemptions where order_id = p_order;
  if found then
    if (select c.code from sports.coupons c where c.id = previous.coupon_id) = upper(btrim(p_code)) then
      return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents, 'coupon_cents', previous.discount_cents);
    end if;
    raise exception using errcode = 'P0110', message = 'O pedido já tem outro cupom.';
  end if;
  if o.status <> 'awaiting_payment' then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  if exists (select 1 from sports.payments p where p.order_id = p_order and p.status in ('pending', 'paid', 'refunded')) then
    raise exception using errcode = 'P0110', message = 'O pedido já tem cobrança.';
  end if;
  campaign := coalesce((select r.campaign_discount_cents from sports.order_campaign_runs r where r.order_id = p_order), 0);
  adicional := coalesce((select l.charged_price_cents * l.quantity from sports.order_bump_lines l where l.order_id = p_order), 0);
  if o.discount_cents <> campaign then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  perform 1 from sports.coupons c where c.code = upper(btrim(coalesce(p_code, ''))) for update;
  select * into e from sports.coupon_evaluate(p_code, o.subtotal_cents - campaign - adicional);
  if e.reason is not null or e.discount_cents < 1 then
    raise exception using errcode = 'P0111', message = coalesce(e.reason, 'invalido');
  end if;
  update sports.orders set discount_cents = campaign + e.discount_cents where id = p_order returning * into o;
  insert into sports.coupon_redemptions(order_id, coupon_id, discount_cents) values (p_order, e.coupon_id, e.discount_cents);
  return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents, 'coupon_cents', e.discount_cents);
end $$;
revoke all on function sports.apply_order_coupon(uuid, text) from public;

create or replace function sports.apply_order_coupon(p_order uuid, p_code text, p_chaves text[])
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  o sports.orders%rowtype;
  previous sports.coupon_redemptions%rowtype;
  e record;
  campaign integer;
  adicional integer; -- order bump: fora da base do cupom
begin
  select * into o from sports.orders where id = p_order for update;
  if not found then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  select * into previous from sports.coupon_redemptions where order_id = p_order;
  if found then
    if (select c.code from sports.coupons c where c.id = previous.coupon_id) = upper(btrim(p_code)) then
      return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents, 'coupon_cents', previous.discount_cents);
    end if;
    raise exception using errcode = 'P0110', message = 'O pedido já tem outro cupom.';
  end if;
  if o.status <> 'awaiting_payment' then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  if exists (select 1 from sports.payments p where p.order_id = p_order and p.status in ('pending', 'paid', 'refunded')) then
    raise exception using errcode = 'P0110', message = 'O pedido já tem cobrança.';
  end if;
  campaign := coalesce((select r.campaign_discount_cents from sports.order_campaign_runs r where r.order_id = p_order), 0);
  adicional := coalesce((select l.charged_price_cents * l.quantity from sports.order_bump_lines l where l.order_id = p_order), 0);
  if o.discount_cents <> campaign then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  -- Trava o cupom: limite total e por cliente valem mesmo com pedidos simultâneos.
  perform 1 from sports.coupons c where c.code = upper(btrim(coalesce(p_code, ''))) for update;
  select * into e from sports.coupon_evaluate(p_code, o.subtotal_cents - campaign - adicional, coalesce(p_chaves, '{}'));
  if e.reason is not null or e.discount_cents < 1 then
    raise exception using errcode = 'P0111', message = coalesce(e.reason, 'invalido');
  end if;
  update sports.orders set discount_cents = campaign + e.discount_cents where id = p_order returning * into o;
  insert into sports.coupon_redemptions(order_id, coupon_id, discount_cents, buyer_keys) values (p_order, e.coupon_id, e.discount_cents, coalesce(p_chaves, '{}'));
  return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents, 'coupon_cents', e.discount_cents);
end $$;
revoke all on function sports.apply_order_coupon(uuid, text, text[]) from public;

-- 4. Painel -------------------------------------------------------------------------------------------------------
create or replace function public.sc_order_bump(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text; resultado jsonb; desde timestamptz;
  oferta bigint; produto uuid; skus text[]; ids uuid[]; alvos text[]; menor integer;
  modo text := coalesce(dados->>'modo', ''); escopo text := coalesce(dados->>'escopo', '');
  valor integer; qtd integer; minimo integer; maximo integer; prioridade integer; inicio timestamptz; fim timestamptz;
  pagos text[] := array['confirmed', 'preparing', 'shipped', 'in_transit', 'delivered'];
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null then raise insufficient_privilege; end if;
  -- Quem vê pedidos vê qual item veio da oferta.
  if acao = 'pedido' then
    if perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento', 'estoque') then raise insufficient_privilege; end if;
    select jsonb_build_object('sku', i.sku_snapshot, 'oferta', l.bump_name, 'preco_normal', l.normal_price_cents, 'preco', l.charged_price_cents, 'desconto', l.discount_cents)
      into resultado from sports.order_bump_lines l join sports.orders o on o.id = l.order_id
      join sports.order_items i on i.order_id = l.order_id and i.variant_id = l.variant_id where o.order_number = (dados->>'numero')::bigint;
    return resultado;
  end if;
  if perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;

  if acao = 'listar' then
    desde := case when coalesce(dados->>'dias', '') ~ '^[1-9][0-9]{0,2}$'
      then (((now() at time zone 'America/Sao_Paulo')::date - ((dados->>'dias')::integer - 1))::timestamp at time zone 'America/Sao_Paulo') end;
    select coalesce(jsonb_agg(to_jsonb(t) order by t.prioridade desc, t.id desc), '[]') into resultado from (
      select b.id, b.name nome, b.title titulo, b.description descricao, b.image_key imagem, p.slug produto, p.name produto_nome,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) produto_imagem,
        (select coalesce(jsonb_agg(v.sku order by v.sku), '[]') from sports.variants v where v.id = any(b.variant_ids)) skus,
        sports.order_bump_variants(b) variacoes, b.price_mode modo, b.price_value valor, b.trigger_scope escopo, b.trigger_values alvos,
        b.min_quantity qtd_minima, b.min_subtotal_cents minimo, b.max_quantity qtd_maxima, b.priority prioridade, b.starts_at inicio, b.ends_at fim, b.active ativa,
        case when not b.active then 'Pausada' when now() < b.starts_at then 'Agendada' when b.ends_at is not null and now() >= b.ends_at then 'Encerrada' else 'Ativa' end situacao,
        (select jsonb_build_object('avg', round(avg(r.rating)::numeric, 1), 'count', count(*)) from sports.public_reviews r where r.slug = p.slug having count(*) > 0) avaliacao,
        e.visualizacoes, e.adicoes, e.remocoes, coalesce(r.pedidos, 0)::int pedidos_pagos, coalesce(r.receita, 0)::bigint receita
      from sports.order_bumps b join sports.products p on p.id = b.product_id
      cross join lateral (select count(*) filter (where x.event = 'view')::int visualizacoes, count(*) filter (where x.event = 'add')::int adicoes,
          count(*) filter (where x.event = 'remove')::int remocoes
        from sports.order_bump_events x where x.bump_id = b.id and (desde is null or x.day >= (desde at time zone 'America/Sao_Paulo')::date)) e
      -- Receita recebida: só pedido com pagamento confirmado e não estornado, pelo preço cobrado no adicional.
      cross join lateral (select count(*) pedidos, sum(l.charged_price_cents::bigint * l.quantity) receita
        from sports.order_bump_lines l join sports.orders o on o.id = l.order_id
        where l.bump_id = b.id and o.status::text = any(pagos)
          and exists (select 1 from sports.payments g where g.order_id = o.id and g.status = 'paid' and (desde is null or g.paid_at >= desde))) r
      where b.deleted_at is null) t;
    return resultado;
  end if;
  if acao = 'opcoes' then
    return jsonb_build_object(
      'categorias', (select coalesce(jsonb_agg(jsonb_build_object('slug', k.slug, 'nome', k.name) order by k.name), '[]') from sports.categories k
        where exists (select 1 from sports.products p where p.category_id = k.id and p.published_at is not null)),
      'campanhas', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.name, 'principal', c.featured, 'qtd_minima', c.min_quantity, 'fim', c.ends_at,
          'situacao', case when not c.active then 'Desativada' when now() < c.starts_at then 'Agendada' when now() >= c.ends_at then 'Encerrada' else 'Em andamento' end)
        order by c.featured desc, c.starts_at desc), '[]') from (select * from sports.campaigns order by featured desc, starts_at desc limit 100) c));
  end if;
  if acao = 'variantes' then
    select coalesce(jsonb_agg(jsonb_build_object('sku', v.sku, 'size', v.size_label, 'color', v.color_label, 'normal_cents', coalesce(v.sale_price_cents, v.price_cents),
        'disponivel', case when v.unlimited_stock then -1 else coalesce(i.on_hand - i.reserved, 0) end) order by v.sku), '[]') into resultado
      from sports.variants v join sports.products p on p.id = v.product_id left join sports.inventory i on i.variant_id = v.id
      where p.slug = dados->>'produto' and v.active;
    return resultado;
  end if;

  if acao = 'salvar' then
    if length(btrim(coalesce(dados->>'nome', ''))) not between 3 and 80 then raise exception 'Dê um nome à oferta (3 a 80 caracteres).'; end if;
    if length(btrim(coalesce(dados->>'titulo', ''))) not between 3 and 60 then raise exception 'Título do card: 3 a 60 caracteres.'; end if;
    if length(coalesce(dados->>'descricao', '')) > 140 then raise exception 'Descrição curta: até 140 caracteres.'; end if;
    select id into produto from sports.products where slug = dados->>'produto' and published_at is not null;
    if produto is null then raise exception 'Escolha um produto publicado na loja.'; end if;
    if modo not in ('price', 'percent', 'amount') then raise exception 'Escolha preço especial, desconto percentual ou desconto em reais.'; end if;
    if escopo not in ('all', 'products', 'category', 'campaign') then raise exception 'Escolha quando a oferta aparece.'; end if;
    begin
      oferta := nullif(dados->>'id', '')::bigint;
      valor := (dados->>'valor')::integer;
      qtd := coalesce(nullif(dados->>'qtd_minima', ''), '1')::integer;
      minimo := coalesce(nullif(dados->>'minimo', ''), '0')::integer;
      maximo := coalesce(nullif(dados->>'qtd_maxima', ''), '1')::integer;
      prioridade := coalesce(nullif(dados->>'prioridade', ''), '0')::integer;
      inicio := coalesce(nullif(dados->>'inicio', '')::timestamptz, now());
      fim := nullif(dados->>'fim', '')::timestamptz;
      select coalesce(array_agg(distinct x), '{}') into skus from jsonb_array_elements_text(coalesce(dados->'skus', '[]')) x;
      select coalesce(array_agg(distinct x), '{}') into alvos from jsonb_array_elements_text(coalesce(dados->'alvos', '[]')) x;
    exception when others then raise exception 'Confira os números e as datas.';
    end;
    if valor is null or valor < 1 then raise exception 'Informe o preço especial ou o desconto.'; end if;
    if modo = 'percent' and valor > 90 then raise exception 'Desconto de 1 a 90 por cento.'; end if;
    if qtd not between 1 and 99 or minimo < 0 then raise exception 'Quantidade mínima de 1 a 99 e valor mínimo não negativo.'; end if;
    if maximo not between 1 and 10 then raise exception 'Quantidade máxima por pedido: 1 a 10.'; end if;
    if prioridade not between 0 and 999 then raise exception 'Prioridade de 0 a 999.'; end if;
    if fim is not null and fim <= inicio then raise exception 'A data final precisa ser depois do início.'; end if;
    select coalesce(array_agg(id), '{}') into ids from sports.variants where product_id = produto and active and sku = any(skus);
    if cardinality(ids) <> cardinality(skus) then raise exception 'Uma das variações não é deste produto ou está inativa.'; end if;
    select min(coalesce(sale_price_cents, price_cents)) into menor from sports.variants where product_id = produto and active and (cardinality(ids) = 0 or id = any(ids));
    if menor is null then raise exception 'O produto não tem variação ativa.'; end if;
    if modo = 'price' and valor > menor then raise exception 'O preço especial não pode ser maior que o preço normal do produto.'; end if;
    if modo = 'amount' and valor >= menor then raise exception 'O desconto em reais precisa ser menor que o preço normal do produto.'; end if;
    if escopo = 'all' then alvos := '{}';
    elsif cardinality(alvos) not between 1 and 100 then raise exception 'Escolha os produtos, as categorias ou a promoção que liberam a oferta.';
    elsif (escopo = 'products' and exists (select 1 from unnest(alvos) a where not exists (select 1 from sports.products p where p.slug = a)))
       or (escopo = 'category' and exists (select 1 from unnest(alvos) a where not exists (select 1 from sports.categories k where k.slug = a)))
       or (escopo = 'campaign' and exists (select 1 from unnest(alvos) a where not exists (select 1 from sports.campaigns c where c.id::text = a))) then
      raise exception 'Um dos itens escolhidos não existe mais. Escolha de novo.';
    end if;
    if oferta is null then
      insert into sports.order_bumps (name, title, description, image_key, product_id, variant_ids, price_mode, price_value, trigger_scope, trigger_values,
          min_quantity, min_subtotal_cents, max_quantity, priority, starts_at, ends_at, active)
        values (btrim(dados->>'nome'), btrim(dados->>'titulo'), btrim(coalesce(dados->>'descricao', '')), nullif(btrim(coalesce(dados->>'imagem', '')), ''), produto, ids, modo, valor,
          escopo, alvos, qtd, minimo, maximo, prioridade, inicio, fim, coalesce((dados->>'ativa')::boolean, false)) returning id into oferta;
    else
      update sports.order_bumps set name = btrim(dados->>'nome'), title = btrim(dados->>'titulo'), description = btrim(coalesce(dados->>'descricao', '')),
          image_key = nullif(btrim(coalesce(dados->>'imagem', '')), ''), product_id = produto, variant_ids = ids, price_mode = modo, price_value = valor,
          trigger_scope = escopo, trigger_values = alvos, min_quantity = qtd, min_subtotal_cents = minimo, max_quantity = maximo, priority = prioridade,
          starts_at = inicio, ends_at = fim, active = coalesce((dados->>'ativa')::boolean, active), updated_at = now()
        where id = oferta and deleted_at is null;
      if not found then raise exception 'Oferta não encontrada.'; end if;
    end if;
  elsif acao in ('duplicar', 'pausar', 'ativar', 'excluir') then
    oferta := (dados->>'id')::bigint;
    if not exists (select 1 from sports.order_bumps where id = oferta and deleted_at is null) then raise exception 'Oferta não encontrada.'; end if;
    if acao = 'duplicar' then -- nasce pausada, para conferir antes de mostrar
      insert into sports.order_bumps (name, title, description, image_key, product_id, variant_ids, price_mode, price_value, trigger_scope, trigger_values,
          min_quantity, min_subtotal_cents, max_quantity, priority, starts_at, ends_at, active)
        select left(name, 72) || ' (cópia)', title, description, image_key, product_id, variant_ids, price_mode, price_value, trigger_scope, trigger_values,
          min_quantity, min_subtotal_cents, max_quantity, priority, starts_at, ends_at, false from sports.order_bumps where id = oferta returning id into oferta;
    elsif acao = 'excluir' then
      update sports.order_bumps set active = false, deleted_at = now(), updated_at = now() where id = oferta;
    else
      update sports.order_bumps set active = (acao = 'ativar'), updated_at = now() where id = oferta;
    end if;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'order_bump.' || acao, oferta::text);
  return jsonb_build_object('id', oferta);
end $$;
revoke all on function public.sc_order_bump(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_order_bump(text, jsonb) from anon;
    revoke all on sports.order_bumps, sports.order_bump_lines, sports.order_bump_events from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on sports.order_bumps, sports.order_bump_lines, sports.order_bump_events from authenticated;
    grant execute on function public.sc_order_bump(text, jsonb) to authenticated;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;

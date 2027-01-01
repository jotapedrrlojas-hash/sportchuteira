-- Reverte a 082 (order bump): some a oferta adicional do carrinho e a seção do painel; promoções e cupom voltam às funções da 020 e da 056.
-- APAGA as ofertas configuradas e as métricas. Os pedidos não mudam: o item continua no pedido pelo preço cobrado.
begin;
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
    into items from sports.order_items oi join sports.variants v on v.id = oi.variant_id where oi.order_id = p_order and not oi.is_gift;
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
  if o.discount_cents <> campaign then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  perform 1 from sports.coupons c where c.code = upper(btrim(coalesce(p_code, ''))) for update;
  select * into e from sports.coupon_evaluate(p_code, o.subtotal_cents - campaign);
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
  if o.discount_cents <> campaign then
    raise exception using errcode = 'P0110', message = 'Pedido indisponível para cupom.';
  end if;
  -- Trava o cupom: limite total e por cliente valem mesmo com pedidos simultâneos.
  perform 1 from sports.coupons c where c.code = upper(btrim(coalesce(p_code, ''))) for update;
  select * into e from sports.coupon_evaluate(p_code, o.subtotal_cents - campaign, coalesce(p_chaves, '{}'));
  if e.reason is not null or e.discount_cents < 1 then
    raise exception using errcode = 'P0111', message = coalesce(e.reason, 'invalido');
  end if;
  update sports.orders set discount_cents = campaign + e.discount_cents where id = p_order returning * into o;
  insert into sports.coupon_redemptions(order_id, coupon_id, discount_cents, buyer_keys) values (p_order, e.coupon_id, e.discount_cents, coalesce(p_chaves, '{}'));
  return jsonb_build_object('discount_cents', o.discount_cents, 'total_cents', o.total_cents, 'coupon_cents', e.discount_cents);
end $$;
revoke all on function sports.apply_order_coupon(uuid, text, text[]) from public;

drop function if exists public.sc_order_bump(text, jsonb);
drop function if exists sports.order_bump_event(bigint, text, text);
drop function if exists sports.apply_order_bump(uuid, bigint, text, integer, integer);
drop function if exists sports.order_bump_for_cart(jsonb, text[], bigint, text);
-- As funções que recebem a linha da oferta saem junto com a tabela.
drop table if exists sports.order_bump_events;
drop table if exists sports.order_bump_lines;
drop table if exists sports.order_bumps cascade;
notify pgrst, 'reload schema';
commit;

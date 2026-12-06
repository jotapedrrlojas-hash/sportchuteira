-- Catálogo comercial: departamentos e categorias novas, coleções (Premium etc.) e campanhas de brinde/desconto no carrinho.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–019 (pode repetir sem efeito colateral).
-- Aditiva: não apaga produtos, SKUs, pedidos nem promoções existentes.
--
-- Regras garantidas pelo banco:
-- * Categoria sem produto publicado não aparece no menu da loja; o painel ainda pode ocultar qualquer uma.
-- * Coleção manual (Premium, Pronta entrega) só LIGA produtos já cadastrados: o produto continua com sua
--   categoria, marca, SKUs e numerações, e aparece na categoria e na coleção ao mesmo tempo.
-- * Campanhas são avaliadas pelo banco com os preços do próprio banco. O navegador só envia SKU e quantidade.
--   - Brinde só é oferecido se o SKU do brinde estiver ativo e com estoque (ou estoque ilimitado), e é reservado
--     junto com o pedido; Pix expirado devolve a reserva; pagamento confirmado dá baixa.
--   - Desconto de campanha: vale o MAIOR entre as campanhas que o carrinho cumpre (não acumulam entre si).
--   - Cupom continua valendo e é calculado sobre o valor dos produtos já com o desconto da campanha.
--   - Se o carrinho deixa de cumprir a condição, o benefício some (é recalculado a cada tela e no pedido).
begin;

-- =============================================================== CATEGORIAS
alter table sports.categories add column if not exists department text not null default 'chuteiras';
alter table sports.categories add column if not exists visible boolean not null default true;
alter table sports.categories add column if not exists position integer not null default 100;
alter table sports.categories add column if not exists short_name text;
alter table sports.categories add column if not exists description text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'categories_department_check') then
    alter table sports.categories add constraint categories_department_check
      check (department in ('chuteiras', 'bolas', 'bolsas', 'garrafas', 'acessorios'));
  end if;
end $$;

insert into sports.categories (slug, name, department, position, short_name) values
  ('infantil', 'Chuteiras infantis', 'chuteiras', 50, 'Infantil'),
  ('bola-campo', 'Bolas de campo', 'bolas', 110, 'Campo'),
  ('bola-society', 'Bolas de society', 'bolas', 120, 'Society'),
  ('bola-futsal', 'Bolas de futsal', 'bolas', 130, 'Futsal'),
  ('bola-treino', 'Bolas de treino', 'bolas', 140, 'Treino'),
  ('bolsas-mochilas', 'Bolsas e mochilas', 'bolsas', 200, null),
  ('garrafas-hidratacao', 'Garrafas e hidratação', 'garrafas', 300, null),
  ('acessorios', 'Acessórios', 'acessorios', 400, null)
on conflict (slug) do nothing;
update sports.categories set position = case slug when 'campo' then 10 when 'society' then 20 when 'futsal' then 30 when 'trava-mista' then 40 end
  where slug in ('campo', 'society', 'futsal', 'trava-mista') and position = 100;

-- Menu público: categorias visíveis com a contagem de produtos publicados (a loja esconde as vazias).
create or replace view sports.public_menu_categories with (security_barrier = true) as
select c.slug, c.name, coalesce(nullif(btrim(c.short_name), ''), c.name) as short_name, c.department, c.position, c.description,
  (select count(distinct ci.product_id) from sports.catalog_items ci where ci.category_slug = c.slug)::int as products
from sports.categories c
where c.visible;
revoke all on sports.public_menu_categories from public;

-- =============================================================== COLEÇÕES
create table if not exists sports.collections (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(btrim(name)) between 2 and 60),
  description text not null default '' check (length(description) <= 300),
  -- manual: produtos escolhidos no painel. As demais são calculadas com dados reais do catálogo.
  mode text not null check (mode in ('manual', 'ofertas', 'mais-vendidos', 'novidades')),
  visible boolean not null default true,
  position integer not null default 100,
  updated_at timestamptz not null default now()
);
create table if not exists sports.collection_products (
  collection_slug text not null references sports.collections on delete cascade,
  product_id uuid not null references sports.products on delete cascade,
  position integer not null default 0,
  added_at timestamptz not null default now(),
  added_by uuid,
  primary key (collection_slug, product_id)
);
create index if not exists collection_products_product on sports.collection_products(product_id);
alter table sports.collections enable row level security;
alter table sports.collection_products enable row level security;
revoke all on sports.collections, sports.collection_products from public;

insert into sports.collections (slug, name, description, mode, position) values
  ('premium', 'Chuteiras Premium', 'Seleção de chuteiras de alto desempenho, escolhidas pela SportsChuteiras.', 'manual', 10),
  ('mais-vendidos', 'Mais vendidos', 'Os modelos com mais pedidos pagos na loja.', 'mais-vendidos', 20),
  ('novidades', 'Novidades', 'Os últimos modelos que chegaram ao catálogo.', 'novidades', 30),
  ('pronta-entrega', 'Pronta entrega', 'Produtos separados para envio logo após a confirmação do pagamento.', 'manual', 40),
  ('ofertas', 'Ofertas', 'Produtos com preço promocional real.', 'ofertas', 50)
on conflict (slug) do nothing;

-- Produtos publicados de cada coleção manual visível (leitura do servidor da loja).
create or replace view sports.public_collection_products with (security_barrier = true) as
select cp.collection_slug, p.id as product_id, p.slug, cp.position
from sports.collection_products cp
join sports.collections c on c.slug = cp.collection_slug and c.visible and c.mode = 'manual'
join sports.products p on p.id = cp.product_id and p.published_at is not null and p.published_at <= now()
where exists (select 1 from sports.variants v where v.product_id = p.id and v.active);
revoke all on sports.public_collection_products from public;

-- =============================================================== CAMPANHAS (brinde ou desconto no carrinho)
create table if not exists sports.campaigns (
  id bigint generated always as identity primary key,
  name text not null check (length(btrim(name)) between 3 and 80),
  headline text not null default '' check (length(headline) <= 140),
  benefit text not null check (benefit in ('gift', 'percent', 'fixed')),
  value integer,
  gift_variant_id uuid references sports.variants,
  scope text not null check (scope in ('all', 'department', 'category', 'collection', 'products')),
  scope_value text,
  product_slugs text[] not null default '{}' check (cardinality(product_slugs) <= 500),
  min_quantity integer not null default 1 check (min_quantity between 1 and 99),
  min_subtotal_cents integer not null default 0 check (min_subtotal_cents >= 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check ((benefit = 'gift') = (gift_variant_id is not null)),
  check (benefit <> 'gift' or value is null),
  check (benefit <> 'percent' or value between 1 and 90),
  check (benefit <> 'fixed' or (value > 0 and min_subtotal_cents > value)),
  check (scope = 'all' or (scope = 'products' and cardinality(product_slugs) > 0)
         or (scope in ('department', 'category', 'collection') and scope_value is not null))
);
create index if not exists campaigns_period on sports.campaigns(active, starts_at, ends_at);
-- Benefícios gravados em cada pedido (histórico; não muda se a campanha for alterada depois).
create table if not exists sports.order_campaigns (
  order_id uuid not null references sports.orders on delete cascade,
  campaign_id bigint not null references sports.campaigns,
  campaign_name text not null,
  benefit text not null,
  discount_cents integer not null default 0 check (discount_cents >= 0),
  gift_variant_id uuid,
  primary key (order_id, campaign_id)
);
create table if not exists sports.order_campaign_runs (
  order_id uuid primary key references sports.orders on delete cascade,
  campaign_discount_cents integer not null default 0 check (campaign_discount_cents >= 0),
  applied_at timestamptz not null default now()
);
alter table sports.campaigns enable row level security;
alter table sports.order_campaigns enable row level security;
alter table sports.order_campaign_runs enable row level security;
revoke all on sports.campaigns, sports.order_campaigns, sports.order_campaign_runs from public;

-- Brinde é um item do pedido com preço zero e marcado como brinde (estoque reservado e baixado como os demais).
alter table sports.order_items add column if not exists is_gift boolean not null default false;
alter table sports.order_items drop constraint if exists order_items_unit_price_cents_check;
alter table sports.order_items drop constraint if exists order_items_gift_price_check;
alter table sports.order_items add constraint order_items_gift_price_check
  check ((is_gift and unit_price_cents = 0) or (not is_gift and unit_price_cents > 0));

/** SKU do brinde pode ser entregue agora? (ativo e com 1 unidade livre, ou estoque ilimitado) */
create or replace function sports.gift_available(p_variant uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select v.active and (v.unlimited_stock or coalesce(i.on_hand - i.reserved, 0) >= 1)
    from sports.variants v left join sports.inventory i on i.variant_id = v.id where v.id = p_variant), false);
$$;
revoke all on function sports.gift_available(uuid) from public;

/** O produto entra no escopo da campanha? */
create or replace function sports.campaign_matches(c sports.campaigns, p_product uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case c.scope
    when 'all' then true
    when 'department' then exists (select 1 from sports.products p join sports.categories k on k.id = p.category_id where p.id = p_product and k.department = c.scope_value)
    when 'category' then exists (select 1 from sports.products p join sports.categories k on k.id = p.category_id where p.id = p_product and k.slug = c.scope_value)
    when 'collection' then exists (select 1 from sports.collection_products cp where cp.collection_slug = c.scope_value and cp.product_id = p_product)
    when 'products' then exists (select 1 from sports.products p where p.id = p_product and p.slug = any(c.product_slugs))
    else false end;
$$;
revoke all on function sports.campaign_matches(sports.campaigns, uuid) from public;

/**
 * Avalia as campanhas vigentes para itens JÁ PRECIFICADOS pelo banco:
 * p_items = [{variant_id, sku, product_id, quantity, unit_price_cents}].
 * Retorna { subtotal_cents, discount_cents, discount, gifts[], hints[] }.
 */
create or replace function sports.campaign_eval(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  c sports.campaigns%rowtype;
  qty integer; sub bigint; total bigint; d integer;
  best_d integer := 0; best jsonb := null;
  gifts jsonb := '[]'; hints jsonb := '[]';
  g record;
  gift_name text;
  skus text[];
begin
  if jsonb_typeof(p_items) is distinct from 'array' then return jsonb_build_object('subtotal_cents', 0, 'discount_cents', 0, 'gifts', '[]'::jsonb, 'hints', '[]'::jsonb); end if;
  select coalesce(sum((x->>'quantity')::bigint * (x->>'unit_price_cents')::bigint), 0), coalesce(array_agg(x->>'sku'), '{}')
    into total, skus from jsonb_array_elements(p_items) x;
  for c in select * from sports.campaigns k where k.active and now() >= k.starts_at and now() < k.ends_at order by k.id loop
    select coalesce(sum((x->>'quantity')::integer), 0), coalesce(sum((x->>'quantity')::bigint * (x->>'unit_price_cents')::bigint), 0)
      into qty, sub
      from jsonb_array_elements(p_items) x where sports.campaign_matches(c, (x->>'product_id')::uuid);
    gift_name := null;
    if c.benefit = 'gift' then
      -- Brinde: só se houver estoque e se o mesmo SKU não estiver sendo comprado.
      select v.id, v.sku, p.name, p.slug, v.size_label, v.color_label,
             (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) as storage_key
        into g from sports.variants v join sports.products p on p.id = v.product_id where v.id = c.gift_variant_id;
      if g.id is null or not sports.gift_available(g.id) or g.sku = any(skus) then continue; end if;
      gift_name := g.name;
    end if;
    if qty >= c.min_quantity and sub >= c.min_subtotal_cents and qty > 0 then
      if c.benefit = 'gift' then
        gifts := gifts || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline,
          'variant_id', g.id, 'sku', g.sku, 'product_name', g.name, 'slug', g.slug, 'size', g.size_label, 'color', g.color_label, 'storage_key', g.storage_key));
      else
        d := case when c.benefit = 'percent' then (sub * c.value / 100)::integer else least(c.value, sub)::integer end;
        if d > best_d then best_d := d; best := jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline); end if;
      end if;
    elsif qty > 0 or c.scope = 'all' then
      -- Quanto falta para ganhar (só para quem já tem algo do escopo no carrinho, ou campanha geral).
      hints := hints || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline, 'benefit', c.benefit,
        'missing_cents', greatest(c.min_subtotal_cents - sub, 0), 'missing_quantity', greatest(c.min_quantity - qty, 0),
        'gift', gift_name));
    end if;
  end loop;
  best_d := least(best_d, greatest(total - 1, 0)::integer);
  return jsonb_build_object('subtotal_cents', total, 'discount_cents', best_d, 'discount', case when best_d > 0 then best end,
    'gifts', gifts, 'hints', hints);
end $$;
revoke all on function sports.campaign_eval(jsonb) from public;

/** Benefícios para um carrinho [{sku, quantity}]: preços e produtos lidos do banco (o navegador não define nada). */
create or replace function sports.campaign_benefits(p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare items jsonb;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) > 25 then raise exception 'Carrinho inválido.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('variant_id', v.id, 'sku', v.sku, 'product_id', p.id, 'quantity', x.quantity,
           'unit_price_cents', coalesce(v.sale_price_cents, v.price_cents))), '[]')
    into items
    from jsonb_to_recordset(p_lines) x(sku text, quantity integer)
    join sports.variants v on v.sku = x.sku and v.active
    join sports.products p on p.id = v.product_id and p.published_at is not null and p.published_at <= now()
    where x.quantity between 1 and 99;
  return sports.campaign_eval(items);
end $$;
revoke all on function sports.campaign_benefits(jsonb) from public;

/**
 * Aplica as campanhas a um pedido recém-montado, antes do cupom e de qualquer cobrança. Idempotente:
 * a segunda chamada devolve o que já foi aplicado. Brinde sem estoque no instante do pedido não entra.
 */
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

-- Cupom passa a somar com o desconto de campanha: calculado sobre o valor dos produtos já com a campanha.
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

/** Campanhas vigentes que valem para estes produtos (página do produto e selos dos cards). Brinde sem estoque fica de fora. */
create or replace function sports.campaigns_for_products(p_slugs text[]) returns table(
  slug text, campaign_id bigint, name text, headline text, benefit text, value integer,
  min_quantity integer, min_subtotal_cents integer, ends_at timestamptz, scope text, scope_value text,
  gift_name text, gift_slug text)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select p.slug, c.id, c.name, c.headline, c.benefit, c.value, c.min_quantity, c.min_subtotal_cents, c.ends_at, c.scope, c.scope_value,
         gp.name, gp.slug
  from sports.products p
  join sports.campaigns c on c.active and now() >= c.starts_at and now() < c.ends_at
  left join sports.variants gv on gv.id = c.gift_variant_id
  left join sports.products gp on gp.id = gv.product_id
  where p.slug = any(p_slugs[1:60]) and p.published_at is not null and p.published_at <= now()
    and sports.campaign_matches(c, p.id)
    and (c.benefit <> 'gift' or sports.gift_available(c.gift_variant_id))
  order by p.slug, c.id;
$$;
revoke all on function sports.campaigns_for_products(text[]) from public;

/** Campanhas vigentes para a vitrine "Promoções especiais" da home (sem brinde esgotado). */
create or replace view sports.public_campaigns with (security_barrier = true) as
select c.id, c.name, c.headline, c.benefit, c.value, c.scope, c.scope_value, c.min_quantity, c.min_subtotal_cents, c.ends_at,
       gp.name as gift_name, gp.slug as gift_slug,
       (select i.storage_key from sports.product_images i where i.product_id = gp.id order by i.position limit 1) as gift_image,
       c.product_slugs
from sports.campaigns c
left join sports.variants gv on gv.id = c.gift_variant_id
left join sports.products gp on gp.id = gv.product_id
where c.active and now() >= c.starts_at and now() < c.ends_at
  and (c.benefit <> 'gift' or sports.gift_available(c.gift_variant_id));
revoke all on sports.public_campaigns from public;

-- =============================================================== PAINEL: CATEGORIAS E COLEÇÕES
create or replace function public.sc_catalogo_vitrine(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  resultado jsonb;
  col sports.collections%rowtype;
  alvo text := nullif(btrim(coalesce(dados->>'slug', '')), '');
  slugs text[];
  n integer;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'estoque') then raise insufficient_privilege; end if;

  if acao = 'categorias' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.ordem, t.nome), '[]') into resultado from (
      select c.id, c.slug, c.name nome, coalesce(c.short_name, '') nome_menu, c.department departamento, c.visible visivel, c.position ordem,
        (select count(*) from sports.products p where p.category_id = c.id)::int produtos,
        (select count(*) from sports.products p where p.category_id = c.id and p.published_at is not null and p.published_at <= now()
           and exists (select 1 from sports.variants v where v.product_id = p.id and v.active))::int publicados
      from sports.categories c) t;
    return resultado;
  end if;
  if acao = 'colecoes' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.ordem, t.nome), '[]') into resultado from (
      select c.slug, c.name nome, c.description descricao, c.mode modo, c.visible visivel, c.position ordem,
        (select count(*) from sports.collection_products cp where cp.collection_slug = c.slug)::int produtos,
        (select count(*) from sports.public_collection_products pc where pc.collection_slug = c.slug)::int publicados
      from sports.collections c) t;
    return resultado;
  end if;
  if acao = 'colecao_produtos' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.ordem, t.nome), '[]') into resultado from (
      select p.slug, p.name nome, k.name categoria, b.name marca, cp.position ordem, (p.published_at is not null) publicado,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) capa,
        (select min(coalesce(v.sale_price_cents, v.price_cents)) from sports.variants v where v.product_id = p.id and v.active) preco
      from sports.collection_products cp join sports.products p on p.id = cp.product_id
      join sports.categories k on k.id = p.category_id left join sports.brands b on b.id = p.brand_id
      where cp.collection_slug = alvo) t;
    return resultado;
  end if;
  if acao = 'buscar_produtos' then
    select coalesce(jsonb_agg(to_jsonb(t)), '[]') into resultado from (
      select p.slug, p.name nome, k.name categoria, b.name marca, (p.published_at is not null) publicado,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) capa
      from sports.products p join sports.categories k on k.id = p.category_id left join sports.brands b on b.id = p.brand_id
      where strpos(lower(p.name || ' ' || p.slug || ' ' || coalesce(b.name, '') || ' ' || k.name), lower(left(btrim(coalesce(dados->>'busca', '')), 100))) > 0
      order by p.published_at is null, p.name, p.slug limit 40) t;
    return resultado;
  end if;

  if perfil = 'estoque' then raise insufficient_privilege; end if;  -- estoque só consulta
  if acao = 'categoria_salvar' then
    update sports.categories set
      visible = coalesce((dados->>'visivel')::boolean, visible),
      position = coalesce(nullif(dados->>'ordem', '')::integer, position),
      short_name = case when dados ? 'nome_menu' then nullif(left(btrim(dados->>'nome_menu'), 40), '') else short_name end
    where slug = alvo;
    if not found then raise exception 'Categoria não encontrada.'; end if;
  elsif acao = 'colecao_salvar' then
    if dados ? 'nome' and length(btrim(dados->>'nome')) not between 2 and 60 then raise exception 'Nome da coleção: 2 a 60 caracteres.'; end if;
    if dados ? 'descricao' and length(dados->>'descricao') > 300 then raise exception 'Descrição: até 300 caracteres.'; end if;
    update sports.collections set
      visible = coalesce((dados->>'visivel')::boolean, visible),
      name = coalesce(nullif(btrim(dados->>'nome'), ''), name),
      description = coalesce(btrim(dados->>'descricao'), description),
      position = coalesce(nullif(dados->>'ordem', '')::integer, position),
      updated_at = now()
    where slug = alvo;
    if not found then raise exception 'Coleção não encontrada.'; end if;
  elsif acao in ('colecao_adicionar', 'colecao_remover', 'colecao_ordenar') then
    select * into col from sports.collections where slug = alvo;
    if not found then raise exception 'Coleção não encontrada.'; end if;
    if col.mode <> 'manual' then raise exception 'Esta coleção é calculada automaticamente pela loja.'; end if;
    select coalesce(array_agg(btrim(x)), '{}') into slugs from jsonb_array_elements_text(coalesce(dados->'produtos', '[]'::jsonb)) x where btrim(x) <> '';
    if cardinality(slugs) = 0 or cardinality(slugs) > 200 then raise exception 'Escolha de 1 a 200 produtos.'; end if;
    if exists (select 1 from unnest(slugs) s where not exists (select 1 from sports.products p where p.slug = s)) then
      raise exception 'Algum produto não foi encontrado. Confira a lista.';
    end if;
    if acao = 'colecao_adicionar' then
      select coalesce(max(position), 0) into n from sports.collection_products where collection_slug = alvo;
      insert into sports.collection_products (collection_slug, product_id, position, added_by)
        select alvo, p.id, n + s.ord::integer, auth.uid() from unnest(slugs) with ordinality s(slug, ord) join sports.products p on p.slug = s.slug
        on conflict do nothing;
    elsif acao = 'colecao_remover' then
      delete from sports.collection_products cp using sports.products p where cp.collection_slug = alvo and cp.product_id = p.id and p.slug = any(slugs);
    else
      update sports.collection_products cp set position = s.ord::integer
        from unnest(slugs) with ordinality s(slug, ord) join sports.products p on p.slug = s.slug
        where cp.collection_slug = alvo and cp.product_id = p.id;
    end if;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'vitrine_catalogo.' || acao, alvo);
  return jsonb_build_object('ok', true);
end $$;

-- =============================================================== PAINEL: CAMPANHAS
create or replace function public.sc_campanha(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  resultado jsonb;
  cid bigint := nullif(dados->>'id', '')::bigint;
  beneficio text := coalesce(dados->>'beneficio', '');
  escopo text := coalesce(dados->>'escopo', '');
  alvo text := nullif(btrim(coalesce(dados->>'alvo', '')), '');
  valor integer; minimo integer; qtd integer; inicio timestamptz; fim timestamptz;
  brinde uuid; slugs text[];
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.inicio desc), '[]') into resultado from (
      select c.id, c.name nome, c.headline chamada, c.benefit beneficio, c.value valor, c.scope escopo, c.scope_value alvo, c.product_slugs produtos,
        c.min_quantity qtd_minima, c.min_subtotal_cents minimo, c.starts_at inicio, c.ends_at fim, c.active ativa,
        case when not c.active then 'Desativada' when now() < c.starts_at then 'Agendada' when now() >= c.ends_at then 'Encerrada' else 'Em andamento' end situacao,
        gv.sku brinde_sku, gp.name brinde_nome, gv.size_label brinde_tamanho,
        case when gv.id is null then null when gv.unlimited_stock then -1 else coalesce(gi.on_hand - gi.reserved, 0) end brinde_disponivel,
        (select count(*) from sports.order_campaigns oc join sports.orders o on o.id = oc.order_id
          where oc.campaign_id = c.id and o.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered'))::int pedidos_pagos,
        (select coalesce(sum(oc.discount_cents), 0) from sports.order_campaigns oc join sports.orders o on o.id = oc.order_id
          where oc.campaign_id = c.id and o.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered'))::int desconto_concedido
      from sports.campaigns c left join sports.variants gv on gv.id = c.gift_variant_id
      left join sports.products gp on gp.id = gv.product_id left join sports.inventory gi on gi.variant_id = gv.id
      order by c.starts_at desc limit 200) t;
    return resultado;
  end if;
  if acao = 'brindes' then
    select coalesce(jsonb_agg(to_jsonb(t)), '[]') into resultado from (
      select v.sku, p.name nome, v.size_label tamanho, v.color_label cor, k.name categoria, (p.published_at is not null) publicado,
        case when v.unlimited_stock then -1 else coalesce(i.on_hand - i.reserved, 0) end disponivel
      from sports.variants v join sports.products p on p.id = v.product_id join sports.categories k on k.id = p.category_id
      left join sports.inventory i on i.variant_id = v.id
      where v.active and strpos(lower(p.name || ' ' || v.sku || ' ' || k.name), lower(left(btrim(coalesce(dados->>'busca', '')), 100))) > 0
      order by (k.department = 'chuteiras'), p.name, v.sku limit 40) t;
    return resultado;
  end if;
  if acao = 'criar' then
    if length(btrim(coalesce(dados->>'nome', ''))) not between 3 and 80 then raise exception 'Dê um nome à campanha (3 a 80 caracteres).'; end if;
    if length(coalesce(dados->>'chamada', '')) > 140 then raise exception 'Texto da loja: até 140 caracteres.'; end if;
    if beneficio not in ('gift', 'percent', 'fixed') then raise exception 'Escolha o benefício: brinde, desconto percentual ou desconto em reais.'; end if;
    if escopo not in ('all', 'department', 'category', 'collection', 'products') then raise exception 'Escolha em quais produtos a regra vale.'; end if;
    begin
      valor := nullif(dados->>'valor', '')::integer;
      minimo := coalesce(nullif(dados->>'minimo', ''), '0')::integer;
      qtd := coalesce(nullif(dados->>'qtd_minima', ''), '1')::integer;
      inicio := (dados->>'inicio')::timestamptz;
      fim := (dados->>'fim')::timestamptz;
    exception when others then raise exception 'Confira os números e as datas.';
    end;
    if inicio is null or fim is null or fim <= inicio then raise exception 'A data final precisa ser depois do início.'; end if;
    if qtd not between 1 and 99 or minimo < 0 then raise exception 'Quantidade mínima de 1 a 99 e valor mínimo não negativo.'; end if;
    if beneficio = 'gift' then
      select v.id into brinde from sports.variants v where v.sku = dados->>'brinde_sku' and v.active;
      if brinde is null then raise exception 'Escolha o SKU do brinde (produto cadastrado e ativo).'; end if;
      valor := null;
    elsif beneficio = 'percent' and (valor is null or valor not between 1 and 90) then raise exception 'Desconto de 1 a 90 por cento.';
    elsif beneficio = 'fixed' and (valor is null or valor < 1 or minimo <= valor) then raise exception 'No desconto em reais, o valor mínimo da compra precisa ser maior que o desconto.';
    end if;
    if escopo = 'department' and alvo not in ('chuteiras', 'bolas', 'bolsas', 'garrafas', 'acessorios') then raise exception 'Departamento inválido.'; end if;
    if escopo = 'category' and not exists (select 1 from sports.categories where slug = alvo) then raise exception 'Categoria não encontrada.'; end if;
    if escopo = 'collection' and not exists (select 1 from sports.collections where slug = alvo and mode = 'manual') then
      raise exception 'Use uma coleção escolhida no painel (ex.: Premium).';
    end if;
    select coalesce(array_agg(distinct btrim(x)), '{}') into slugs from jsonb_array_elements_text(coalesce(dados->'produtos', '[]'::jsonb)) x where btrim(x) <> '';
    if escopo = 'products' then
      if cardinality(slugs) = 0 then raise exception 'Informe ao menos um produto.'; end if;
      if exists (select 1 from unnest(slugs) s where not exists (select 1 from sports.products p where p.slug = s)) then raise exception 'Algum identificador de produto não existe. Confira a lista.'; end if;
    else
      slugs := '{}';
    end if;
    insert into sports.campaigns (name, headline, benefit, value, gift_variant_id, scope, scope_value, product_slugs, min_quantity, min_subtotal_cents, starts_at, ends_at, created_by)
      values (btrim(dados->>'nome'), btrim(coalesce(dados->>'chamada', '')), beneficio, valor, brinde, escopo,
              case when escopo in ('department', 'category', 'collection') then alvo end, slugs, qtd, minimo, inicio, fim, auth.uid())
      returning id into cid;
  elsif acao in ('ativar', 'desativar') then
    update sports.campaigns set active = (acao = 'ativar') where id = cid;
    if not found then raise exception 'Campanha não encontrada.'; end if;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'campanha.' || acao, cid::text);
  return jsonb_build_object('id', cid);
end $$;

revoke all on function public.sc_catalogo_vitrine(text, jsonb), public.sc_campanha(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_catalogo_vitrine(text, jsonb), public.sc_campanha(text, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.sc_catalogo_vitrine(text, jsonb), public.sc_campanha(text, jsonb) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'sports_panel_local') then
    grant select on sports.public_menu_categories, sports.public_collection_products, sports.public_campaigns, sports.collections to sports_panel_local;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

-- Combo com preço fechado: "2 produtos por R$ 299,90". Novo benefício das regras do carrinho (sports.campaigns).
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–062 (pode repetir sem efeito colateral).
--
-- O que muda:
--   1. sports.campaigns aceita benefit = 'bundle': "value" é o preço do combo e "min_quantity" o número de itens.
--      "bundle_each" = true exige um de cada produto escolhido; false = quaisquer itens participantes.
--   2. sports.public_campaign_bundles: produtos à venda de cada combo em vigor, para a página do produto.
--   3. sports.campaign_eval: calcula o combo (repete a cada N itens, sempre a favor do cliente). Brinde, desconto
--      percentual e desconto em reais NÃO mudam, e continua valendo só o maior desconto por compra.
--   4. public.sc_campanha: "criar" aceita o combo e recusa preço maior que o separado ou desconto acima de 90%.
-- Segura: não apaga nem altera campanha ou pedido. Reversão: db/reverter/063_combo_preco_fechado_down.sql.
begin;

-- 1. Novo benefício -----------------------------------------------------------------------------------------------
alter table sports.campaigns add column if not exists bundle_each boolean not null default false;
alter table sports.campaigns drop constraint if exists campaigns_benefit_check;
alter table sports.campaigns add constraint campaigns_benefit_check check (benefit in ('gift', 'percent', 'fixed', 'bundle'));
alter table sports.campaigns drop constraint if exists campaigns_bundle_off;
alter table sports.campaigns drop constraint if exists campaigns_bundle_check;
alter table sports.campaigns add constraint campaigns_bundle_check check (
  (benefit <> 'bundle' and not bundle_each)
  or (benefit = 'bundle' and value is not null and value > 0 and min_quantity between 2 and 10 and min_subtotal_cents = 0 and combo_scope is null
      and (not bundle_each or (scope = 'products' and cardinality(product_slugs) = min_quantity))));

-- 2. Produtos do combo que podem ser comprados agora --------------------------------------------------------------
create or replace function sports.bundle_complete(c sports.campaigns) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select not c.bundle_each or (select count(*) from sports.products p where p.slug = any(c.product_slugs)
    and p.published_at is not null and p.published_at <= now()
    and exists (select 1 from sports.variants v where v.product_id = p.id and sports.gift_available(v.id))) = c.min_quantity;
$$;
revoke all on function sports.bundle_complete(sports.campaigns) from public;

/** Nome do produto no combo; se outro item do combo tem o mesmo nome (outra cor), inclui a cor. */
create or replace function sports.bundle_item_name(c sports.campaigns, p_product uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select p.name || case when exists (select 1 from sports.products o where o.slug = any(c.product_slugs) and o.id <> p.id and o.name = p.name)
    then coalesce((select ' (' || min(v.color_label) || ')' from sports.variants v where v.product_id = p.id and v.active having count(distinct v.color_label) = 1), '') else '' end
  from sports.products p where p.id = p_product;
$$;
revoke all on function sports.bundle_item_name(sports.campaigns, uuid) from public;

-- 3. Para a loja --------------------------------------------------------------------------------------------------
create or replace view sports.public_campaign_bundles with (security_barrier = true) as
select c.id, c.bundle_each, sports.bundle_complete(c) as complete,
  coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name, 'storage_key', t.storage_key) order by t.ordem)
    from (select p.slug, sports.bundle_item_name(c, p.id) as name, array_position(c.product_slugs, p.slug) ordem,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) storage_key
      from sports.products p
      where c.scope = 'products' and p.slug = any(c.product_slugs) and p.published_at is not null and p.published_at <= now()
        and exists (select 1 from sports.variants v where v.product_id = p.id and sports.gift_available(v.id))
      order by 3 limit 12) t), '[]'::jsonb) as products
from sports.campaigns c
where c.benefit = 'bundle' and c.active and now() >= c.starts_at and now() < c.ends_at;
revoke all on sports.public_campaign_bundles from public;

-- 4. Carrinho -----------------------------------------------------------------------------------------------------
create or replace function sports.campaign_eval(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  c sports.campaigns%rowtype;
  qty integer; sub bigint; total bigint; d integer;
  combo_qty integer; base bigint; ok boolean;
  faltam text; tem integer;
  best_d integer := 0; best jsonb := null;
  gifts jsonb := '[]'; hints jsonb := '[]';
  g record;
  gift_name text;
  skus text[];
begin
  if jsonb_typeof(p_items) is distinct from 'array' then return jsonb_build_object('subtotal_cents', 0, 'discount_cents', 0, 'gifts', '[]'::jsonb, 'hints', '[]'::jsonb); end if;
  select coalesce(sum((x->>'quantity')::bigint * (x->>'unit_price_cents')::bigint), 0), coalesce(array_agg(x->>'sku'), '{}')
    into total, skus from jsonb_array_elements(p_items) x;
  for c in select * from sports.campaigns k where k.active and now() >= k.starts_at and now() < k.ends_at order by k.featured desc, k.id loop
    select coalesce(sum((x->>'quantity')::integer), 0), coalesce(sum((x->>'quantity')::bigint * (x->>'unit_price_cents')::bigint), 0)
      into qty, sub
      from jsonb_array_elements(p_items) x where sports.campaign_matches(c, (x->>'product_id')::uuid);
    if c.benefit = 'bundle' then
      -- Combo com preço fechado: separa as unidades, das mais caras para as mais baratas, e fecha um combo a cada
      -- "min_quantity" unidades (ou um de cada produto). Só conta o combo que sai mais barato que comprar separado.
      select coalesce(sum(k.soma - c.value) filter (where k.n = c.min_quantity and k.soma > c.value), 0)::integer into d
        from (select count(*) n, sum(u.preco) soma
          from (select (x->>'unit_price_cents')::bigint preco,
              case when c.bundle_each then row_number() over (partition by x->>'product_id' order by (x->>'unit_price_cents')::bigint desc)
                   else (row_number() over (order by (x->>'unit_price_cents')::bigint desc) - 1) / c.min_quantity end grupo
            from jsonb_array_elements(p_items) x cross join lateral generate_series(1, (x->>'quantity')::integer)
            where sports.campaign_matches(c, (x->>'product_id')::uuid)) u
          group by u.grupo) k;
      if d > best_d then best_d := d; best := jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline); end if;
      if d > 0 or qty = 0 then continue; end if;
      tem := qty; faltam := null;
      if c.bundle_each then
        select count(distinct x->>'product_id') into tem from jsonb_array_elements(p_items) x where sports.campaign_matches(c, (x->>'product_id')::uuid);
        select string_agg(sports.bundle_item_name(c, p.id), ' e ' order by array_position(c.product_slugs, p.slug)) into faltam from sports.products p
          where p.slug = any(c.product_slugs) and not exists (select 1 from jsonb_array_elements(p_items) x where (x->>'product_id')::uuid = p.id);
        -- Um dos produtos saiu da loja ou esgotou: o combo não fecha, então a loja não sugere.
        if not sports.bundle_complete(c) then continue; end if;
      end if;
      if tem < c.min_quantity then
        hints := hints || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline, 'benefit', c.benefit, 'value', c.value,
          'missing_cents', 0, 'missing_quantity', case when c.bundle_each then 0 else c.min_quantity - tem end, 'missing_combo', faltam,
          'gift', null, 'featured', c.featured, 'min_quantity', c.min_quantity, 'min_subtotal_cents', 0, 'quantity', tem, 'subtotal_cents', sub));
      end if;
      continue;
    end if;
    combo_qty := 1; base := sub;
    if c.combo_scope is not null then
      select coalesce(sum((x->>'quantity')::integer), 0) into combo_qty
        from jsonb_array_elements(p_items) x where sports.scope_matches(c.combo_scope, c.combo_value, (x->>'product_id')::uuid);
      select coalesce(sum((x->>'quantity')::bigint * (x->>'unit_price_cents')::bigint), 0) into base
        from jsonb_array_elements(p_items) x
        where sports.campaign_matches(c, (x->>'product_id')::uuid) or sports.scope_matches(c.combo_scope, c.combo_value, (x->>'product_id')::uuid);
    end if;
    gift_name := null;
    if c.benefit = 'gift' then
      select v.id, v.sku, p.name, p.slug, v.size_label, v.color_label,
             (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) as storage_key
        into g from sports.variants v join sports.products p on p.id = v.product_id where v.id = c.gift_variant_id;
      if g.id is null or not sports.gift_available(g.id) or g.sku = any(skus) then continue; end if;
      gift_name := coalesce(nullif(btrim(c.gift_label), ''), g.name);
    end if;
    ok := qty >= c.min_quantity and sub >= c.min_subtotal_cents and qty > 0 and combo_qty > 0;
    if ok then
      if c.benefit = 'gift' then
        gifts := gifts || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline,
          'variant_id', g.id, 'sku', g.sku, 'product_name', g.name, 'gift', gift_name, 'featured', c.featured, 'slug', g.slug, 'size', g.size_label, 'color', g.color_label, 'storage_key', g.storage_key));
      else
        d := case when c.benefit = 'percent' then (base * c.value / 100)::integer else least(c.value, base)::integer end;
        if d > best_d then best_d := d; best := jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline); end if;
      end if;
    elsif qty > 0 or c.scope = 'all' or (c.combo_scope is not null and combo_qty > 0) then
      hints := hints || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline, 'benefit', c.benefit,
        'missing_cents', greatest(c.min_subtotal_cents - sub, 0), 'missing_quantity', greatest(c.min_quantity - qty, 0),
        'missing_combo', case when c.combo_scope is not null and combo_qty = 0 then c.combo_label end,
        'gift', gift_name, 'featured', c.featured, 'min_quantity', c.min_quantity, 'min_subtotal_cents', c.min_subtotal_cents,
        'quantity', qty, 'subtotal_cents', sub));
    end if;
  end loop;
  best_d := least(best_d, greatest(total - 1, 0)::integer);
  return jsonb_build_object('subtotal_cents', total, 'discount_cents', best_d, 'discount', case when best_d > 0 then best end,
    'gifts', gifts, 'hints', hints);
end $$;
revoke all on function sports.campaign_eval(jsonb) from public;

-- 5. Painel -------------------------------------------------------------------------------------------------------
create or replace function public.sc_campanha(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  resultado jsonb;
  cid bigint := nullif(dados->>'id', '')::bigint;
  beneficio text := coalesce(dados->>'beneficio', '');
  escopo text := coalesce(dados->>'escopo', '');
  alvo text := nullif(btrim(coalesce(dados->>'alvo', '')), '');
  combo text := nullif(btrim(coalesce(dados->>'combo_escopo', '')), '');
  combo_alvo text := nullif(btrim(coalesce(dados->>'combo_alvo', '')), '');
  combo_nome text := nullif(btrim(coalesce(dados->>'combo_nome', '')), '');
  valor integer; minimo integer; qtd integer; inicio timestamptz; fim timestamptz;
  brinde uuid; slugs text[];
  rotulo text := nullif(btrim(coalesce(dados->>'brinde_rotulo', '')), '');
  principal boolean := coalesce((dados->>'principal')::boolean, false);
  cada boolean := coalesce((dados->>'combo_cada')::boolean, false);
  separado bigint; a_venda integer;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.principal desc, t.inicio desc), '[]') into resultado from (
      select c.id, c.name nome, c.headline chamada, c.benefit beneficio, c.value valor, c.scope escopo, c.scope_value alvo, c.product_slugs produtos,
        c.min_quantity qtd_minima, c.min_subtotal_cents minimo, c.starts_at inicio, c.ends_at fim, c.active ativa,
        c.combo_scope combo_escopo, c.combo_value combo_alvo, c.combo_label combo_nome, c.featured principal, c.gift_label brinde_rotulo, c.bundle_each combo_cada,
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
    if beneficio not in ('gift', 'percent', 'fixed', 'bundle') then raise exception 'Escolha o benefício: brinde, desconto percentual, desconto em reais ou combo com preço fechado.'; end if;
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
    if rotulo is not null and length(rotulo) not between 2 and 40 then raise exception 'Nome do brinde na loja: 2 a 40 caracteres (ex.: "a Society").'; end if;
    if beneficio = 'gift' then
      select v.id into brinde from sports.variants v where v.sku = dados->>'brinde_sku' and v.active;
      if brinde is null then raise exception 'Escolha o SKU do brinde (produto cadastrado e ativo).'; end if;
      valor := null;
    elsif beneficio = 'percent' and (valor is null or valor not between 1 and 90) then raise exception 'Desconto de 1 a 90 por cento.';
    elsif beneficio = 'fixed' and (valor is null or valor < 1 or minimo <= valor) then raise exception 'No desconto em reais, o valor mínimo da compra precisa ser maior que o desconto.';
    end if;
    if beneficio = 'bundle' then
      if valor is null or valor < 1 then raise exception 'Informe o preço do combo.'; end if;
      if cada and escopo <> 'products' then raise exception 'Para exigir um de cada, escolha os produtos do combo.'; end if;
      minimo := 0; combo := null;
    else
      cada := false;
    end if;
    if escopo = 'department' and alvo not in ('chuteiras', 'bolas', 'bolsas', 'garrafas', 'acessorios', 'camisas') then raise exception 'Departamento inválido.'; end if;
    if escopo = 'category' and not exists (select 1 from sports.categories where slug = alvo) then raise exception 'Categoria não encontrada.'; end if;
    if escopo = 'collection' and not exists (select 1 from sports.collections where slug = alvo and mode = 'manual') then
      raise exception 'Use uma coleção escolhida no painel (ex.: Premium).';
    end if;
    -- Combo (opcional): segundo grupo de produtos que precisa estar no carrinho.
    if combo is not null then
      if combo not in ('department', 'category', 'collection') then raise exception 'Combo: escolha um departamento, categoria ou coleção.'; end if;
      if combo = 'department' and combo_alvo not in ('chuteiras', 'bolas', 'bolsas', 'garrafas', 'acessorios', 'camisas') then raise exception 'Combo: departamento inválido.'; end if;
      if combo = 'category' and not exists (select 1 from sports.categories where slug = combo_alvo) then raise exception 'Combo: categoria não encontrada.'; end if;
      if combo = 'collection' and not exists (select 1 from sports.collections where slug = combo_alvo and mode = 'manual') then raise exception 'Combo: coleção não encontrada.'; end if;
      if combo_nome is null or length(combo_nome) not between 2 and 40 then raise exception 'Combo: diga como o item aparece para o cliente (ex.: "uma garrafa").'; end if;
      if combo = escopo and combo_alvo is not distinct from alvo then raise exception 'O combo precisa ser um grupo diferente do principal.'; end if;
    else
      combo_alvo := null; combo_nome := null;
    end if;
    select coalesce(array_agg(distinct btrim(x)), '{}') into slugs from jsonb_array_elements_text(coalesce(dados->'produtos', '[]'::jsonb)) x where btrim(x) <> '';
    if escopo = 'products' then
      if cardinality(slugs) = 0 then raise exception 'Informe ao menos um produto.'; end if;
      if exists (select 1 from unnest(slugs) s where not exists (select 1 from sports.products p where p.slug = s)) then raise exception 'Algum identificador de produto não existe. Confira a lista.'; end if;
    else
      slugs := '{}';
    end if;
    if cada then qtd := cardinality(slugs); end if;
    if beneficio = 'bundle' and qtd not between 2 and 10 then raise exception 'O combo precisa ter de 2 a 10 itens.'; end if;
    -- Promoção principal: uma só por vez (a anterior deixa de ser).
    if principal then update sports.campaigns set featured = false where featured; end if;
    insert into sports.campaigns (bundle_each, featured, gift_label, name, headline, benefit, value, gift_variant_id, scope, scope_value, product_slugs, min_quantity, min_subtotal_cents, starts_at, ends_at, created_by,
        combo_scope, combo_value, combo_label)
      values (cada, principal, case when beneficio = 'gift' then rotulo end, btrim(dados->>'nome'), btrim(coalesce(dados->>'chamada', '')), beneficio, valor, brinde, escopo,
              case when escopo in ('department', 'category', 'collection') then alvo end, slugs, qtd, minimo, inicio, fim, auth.uid(),
              combo, combo_alvo, combo_nome)
      returning id into cid;
    if beneficio = 'bundle' then
      -- Trava contra preço digitado errado: compara com o maior valor possível dos mesmos itens comprados separados.
      select case when cada then sum(t.preco) else max(t.preco) * qtd end, count(*) into separado, a_venda
        from (select max(coalesce(v.sale_price_cents, v.price_cents))::bigint preco from sports.campaigns c
          join sports.products p on sports.campaign_matches(c, p.id) join sports.variants v on v.product_id = p.id and v.active
          where c.id = cid group by p.id) t;
      if a_venda = 0 or (cada and a_venda < qtd) then raise exception 'Há produto do combo sem tamanho ativo à venda.'; end if;
      if valor >= separado then raise exception 'O preço do combo precisa ser menor que comprar os itens separados.'; end if;
      if valor::bigint * 10 < separado then raise exception 'O preço do combo dá mais de 90%% de desconto. Confira o valor digitado.'; end if;
    end if;
  elsif acao = 'principal' then
    -- Torna esta a promoção principal (home, ficha e carrinho); a anterior deixa de ser.
    if rotulo is not null and length(rotulo) not between 2 and 40 then raise exception 'Nome do brinde na loja: 2 a 40 caracteres (ex.: "a Society").'; end if;
    if not exists (select 1 from sports.campaigns where id = cid) then raise exception 'Campanha não encontrada.'; end if;
    update sports.campaigns set featured = false where featured and id <> cid;
    update sports.campaigns set featured = true, gift_label = case when benefit = 'gift' then coalesce(rotulo, gift_label) end where id = cid;
  elsif acao = 'principal_remover' then
    update sports.campaigns set featured = false where id = cid;
    if not found then raise exception 'Campanha não encontrada.'; end if;
  elsif acao = 'rotulo' then
    if rotulo is not null and length(rotulo) not between 2 and 40 then raise exception 'Nome do brinde na loja: 2 a 40 caracteres (ex.: "a Society").'; end if;
    update sports.campaigns set gift_label = rotulo where id = cid and benefit = 'gift';
    if not found then raise exception 'Só campanhas de brinde têm nome do brinde.'; end if;
  elsif acao in ('ativar', 'desativar') then
    update sports.campaigns set active = (acao = 'ativar') where id = cid;
    if not found then raise exception 'Campanha não encontrada.'; end if;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'campanha.' || acao, cid::text);
  return jsonb_build_object('id', cid);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'sports_panel_local') then
    grant select on sports.public_campaign_bundles to sports_panel_local;
  end if;
end $$;

commit;

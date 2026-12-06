-- Experiência comercial: categorias de equipamentos, atributos por tipo de produto, combos (chuteira + acessório),
-- importação de avaliações recebidas pelo WhatsApp, contador de campanha e mensagens de urgência com estoque real.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–020 (pode repetir sem efeito colateral).
-- Aditiva: não apaga produtos, SKUs, pedidos, avaliações nem campanhas existentes.
--
-- Regras garantidas pelo banco:
-- * Categorias novas nascem vazias e, por isso, ficam fora do menu até ter produto publicado (regra da 020).
-- * Combo: a campanha só vale se o carrinho tiver itens do escopo principal E ao menos um item do escopo do combo
--   (ex.: chuteira + garrafa). O desconto é calculado sobre os itens das duas partes, com preços do banco.
-- * Avaliações importadas entram com origem "importacao", exigem registro da autorização do cliente e,
--   por padrão, ficam pendentes de moderação. Nunca recebem o selo de compra verificada automaticamente.
-- * Urgência: a loja só mostra "últimas unidades" com o saldo real do SKU (estoque − reservas). Nada é inventado.
begin;

-- =============================================================== CATEGORIAS DE EQUIPAMENTOS
insert into sports.categories (slug, name, department, position, short_name) values
  ('porta-chuteiras', 'Porta-chuteiras', 'bolsas', 210, 'Porta-chuteiras'),
  ('caneleiras', 'Caneleiras', 'acessorios', 410, 'Caneleiras'),
  ('meias', 'Meias de futebol', 'acessorios', 420, 'Meias'),
  ('acessorios-treino', 'Acessórios de treino', 'acessorios', 430, 'Treino')
on conflict (slug) do nothing;

-- =============================================================== ATRIBUTOS POR TIPO DE PRODUTO
-- Ex.: chuteira {tipo_trava, cano}; bola {tamanho_bola, material, finalidade}; bolsa {capacidade, dimensoes};
-- garrafa {capacidade, material}. Só chaves conhecidas, valores curtos em texto.
alter table sports.products add column if not exists attributes jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'products_attributes_check') then
    alter table sports.products add constraint products_attributes_check
      check (jsonb_typeof(attributes) = 'object' and pg_column_size(attributes) < 4096);
  end if;
end $$;

create or replace function sports.attribute_keys() returns text[] language sql immutable as $$
  select array['tipo_trava', 'cano', 'tamanho_bola', 'material', 'finalidade', 'capacidade', 'dimensoes', 'peso', 'tamanho', 'composicao', 'indicacao', 'garantia']::text[];
$$;

-- Atributos públicos de produtos publicados (página do produto).
create or replace view sports.public_product_attributes with (security_barrier = true) as
select p.slug, p.attributes from sports.products p
where p.published_at is not null and p.published_at <= now() and p.attributes <> '{}'::jsonb;
revoke all on sports.public_product_attributes from public;

-- Saldo livre por SKU de produto publicado (estoque − reservas). Usado só para "últimas unidades".
create or replace view sports.public_variant_stock with (security_barrier = true) as
select p.slug, v.size_label, v.color_label, v.unlimited_stock,
  case when v.unlimited_stock then null else greatest(coalesce(i.on_hand - i.reserved, 0), 0) end as free_units
from sports.products p
join sports.variants v on v.product_id = p.id and v.active
left join sports.inventory i on i.variant_id = v.id
where p.published_at is not null and p.published_at <= now();
revoke all on sports.public_variant_stock from public;

-- =============================================================== COMBOS NAS CAMPANHAS
alter table sports.campaigns add column if not exists combo_scope text;
alter table sports.campaigns add column if not exists combo_value text;
alter table sports.campaigns add column if not exists combo_label text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'campaigns_combo_check') then
    alter table sports.campaigns add constraint campaigns_combo_check check (
      (combo_scope is null and combo_value is null)
      or (combo_scope in ('department', 'category', 'collection') and combo_value is not null
          and length(btrim(coalesce(combo_label, ''))) between 2 and 40));
  end if;
end $$;

/** O produto pertence a um escopo (departamento, categoria ou coleção)? */
create or replace function sports.scope_matches(p_scope text, p_value text, p_product uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case p_scope
    when 'department' then exists (select 1 from sports.products p join sports.categories k on k.id = p.category_id where p.id = p_product and k.department = p_value)
    when 'category' then exists (select 1 from sports.products p join sports.categories k on k.id = p.category_id where p.id = p_product and k.slug = p_value)
    when 'collection' then exists (select 1 from sports.collection_products cp where cp.collection_slug = p_value and cp.product_id = p_product)
    else false end;
$$;
revoke all on function sports.scope_matches(text, text, uuid) from public;

/**
 * Mesma avaliação da migração 020, agora com combos. Para campanha com combo:
 * - exige itens do escopo principal (quantidade e valor mínimos) e ao menos 1 item do combo;
 * - o desconto incide sobre os itens das duas partes (sem contar duas vezes o mesmo item);
 * - a dica do carrinho avisa o que falta ("adicione uma garrafa").
 */
create or replace function sports.campaign_eval(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  c sports.campaigns%rowtype;
  qty integer; sub bigint; total bigint; d integer;
  combo_qty integer; base bigint; ok boolean;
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
      gift_name := g.name;
    end if;
    ok := qty >= c.min_quantity and sub >= c.min_subtotal_cents and qty > 0 and combo_qty > 0;
    if ok then
      if c.benefit = 'gift' then
        gifts := gifts || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline,
          'variant_id', g.id, 'sku', g.sku, 'product_name', g.name, 'slug', g.slug, 'size', g.size_label, 'color', g.color_label, 'storage_key', g.storage_key));
      else
        d := case when c.benefit = 'percent' then (base * c.value / 100)::integer else least(c.value, base)::integer end;
        if d > best_d then best_d := d; best := jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline); end if;
      end if;
    elsif qty > 0 or c.scope = 'all' or (c.combo_scope is not null and combo_qty > 0) then
      hints := hints || jsonb_build_array(jsonb_build_object('campaign_id', c.id, 'campaign', c.name, 'headline', c.headline, 'benefit', c.benefit,
        'missing_cents', greatest(c.min_subtotal_cents - sub, 0), 'missing_quantity', greatest(c.min_quantity - qty, 0),
        'missing_combo', case when c.combo_scope is not null and combo_qty = 0 then c.combo_label end,
        'gift', gift_name));
    end if;
  end loop;
  best_d := least(best_d, greatest(total - 1, 0)::integer);
  return jsonb_build_object('subtotal_cents', total, 'discount_cents', best_d, 'discount', case when best_d > 0 then best end,
    'gifts', gifts, 'hints', hints);
end $$;
revoke all on function sports.campaign_eval(jsonb) from public;

-- Nome do combo das campanhas vigentes (página do produto, selos e vitrine). View separada para não mudar o
-- tipo de retorno de sports.campaigns_for_products nem as colunas de sports.public_campaigns (020 continua reexecutável).
create or replace view sports.public_campaign_combos with (security_barrier = true) as
select c.id, c.combo_label
from sports.campaigns c
where c.active and now() >= c.starts_at and now() < c.ends_at and c.combo_label is not null;
revoke all on sports.public_campaign_combos from public;

-- =============================================================== PAINEL: CAMPANHAS (com combo)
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
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.inicio desc), '[]') into resultado from (
      select c.id, c.name nome, c.headline chamada, c.benefit beneficio, c.value valor, c.scope escopo, c.scope_value alvo, c.product_slugs produtos,
        c.min_quantity qtd_minima, c.min_subtotal_cents minimo, c.starts_at inicio, c.ends_at fim, c.active ativa,
        c.combo_scope combo_escopo, c.combo_value combo_alvo, c.combo_label combo_nome,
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
    -- Combo (opcional): segundo grupo de produtos que precisa estar no carrinho.
    if combo is not null then
      if combo not in ('department', 'category', 'collection') then raise exception 'Combo: escolha um departamento, categoria ou coleção.'; end if;
      if combo = 'department' and combo_alvo not in ('chuteiras', 'bolas', 'bolsas', 'garrafas', 'acessorios') then raise exception 'Combo: departamento inválido.'; end if;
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
    insert into sports.campaigns (name, headline, benefit, value, gift_variant_id, scope, scope_value, product_slugs, min_quantity, min_subtotal_cents, starts_at, ends_at, created_by,
        combo_scope, combo_value, combo_label)
      values (btrim(dados->>'nome'), btrim(coalesce(dados->>'chamada', '')), beneficio, valor, brinde, escopo,
              case when escopo in ('department', 'category', 'collection') then alvo end, slugs, qtd, minimo, inicio, fim, auth.uid(),
              combo, combo_alvo, combo_nome)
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

-- =============================================================== PAINEL: ATRIBUTOS DO PRODUTO
create or replace function public.sc_produto_atributos(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  pid uuid;
  attrs jsonb := '{}'::jsonb;
  k text; v text;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'estoque') then raise insufficient_privilege; end if;
  select p.id into pid from sports.products p where p.slug = dados->>'slug';
  if pid is null then raise exception 'Produto não encontrado.'; end if;
  if acao = 'obter' then
    return (select jsonb_build_object('slug', p.slug, 'atributos', p.attributes, 'departamento', k.department, 'categoria', k.name)
      from sports.products p join sports.categories k on k.id = p.category_id where p.id = pid);
  end if;
  if acao <> 'salvar' then raise exception 'Ação inválida.'; end if;
  if jsonb_typeof(dados->'atributos') is distinct from 'object' then raise exception 'Atributos inválidos.'; end if;
  for k, v in select key, btrim(value) from jsonb_each_text(dados->'atributos') loop
    if not (k = any(sports.attribute_keys())) then raise exception 'Atributo desconhecido: %.', k; end if;
    if length(v) > 120 then raise exception 'Cada atributo tem no máximo 120 caracteres.'; end if;
    if v <> '' then attrs := attrs || jsonb_build_object(k, v); end if;
  end loop;
  update sports.products set attributes = attrs where id = pid;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'produto.atributos', pid::text);
  return jsonb_build_object('slug', dados->>'slug', 'atributos', attrs);
end $$;

-- =============================================================== PAINEL: IMPORTAR AVALIAÇÕES (WHATSAPP)
/**
 * dados = { autorizacao: texto, status: 'pending'|'approved', itens: [{produto, nome, nota, comentario, titulo?, data?}] }
 * Até 100 itens por vez, tudo ou nada. Origem "importacao", nunca "compra verificada".
 */
create or replace function public.sc_avaliacao_importar(dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  item jsonb;
  produto uuid;
  nota integer;
  estado text := coalesce(nullif(dados->>'status', ''), 'pending');
  nota_aut text := left(btrim(coalesce(dados->>'autorizacao', '')), 300);
  n integer := 0;
  dia date;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento') then raise insufficient_privilege; end if;
  if estado not in ('pending', 'approved') then raise exception 'Situação inválida.'; end if;
  if length(nota_aut) < 10 then raise exception 'Registre a autorização dos clientes para publicar (ex.: "Autorizaram por WhatsApp em 06/12/2026").'; end if;
  if jsonb_typeof(dados->'itens') is distinct from 'array' or jsonb_array_length(dados->'itens') not between 1 and 100 then
    raise exception 'Envie de 1 a 100 avaliações por vez.';
  end if;
  for item in select * from jsonb_array_elements(dados->'itens') loop
    n := n + 1;
    select id into produto from sports.products where slug = item->>'produto';
    if produto is null then raise exception 'Avaliação %: escolha um produto cadastrado.', n; end if;
    nota := case when coalesce(item->>'nota', '') ~ '^[1-5]$' then (item->>'nota')::integer end;
    if nota is null then raise exception 'Avaliação %: informe a nota de 1 a 5.', n; end if;
    if length(btrim(coalesce(item->>'nome', ''))) not between 2 and 60 then raise exception 'Avaliação %: nome público de 2 a 60 caracteres.', n; end if;
    if length(btrim(coalesce(item->>'comentario', ''))) not between 10 and 2000 then raise exception 'Avaliação %: o texto precisa ter de 10 a 2000 caracteres.', n; end if;
    begin dia := coalesce(nullif(item->>'data', '')::date, current_date); exception when others then raise exception 'Avaliação %: data inválida.', n; end;
    if dia > current_date then raise exception 'Avaliação %: a data não pode estar no futuro.', n; end if;
    insert into sports.product_reviews (product_id, public_name, rating, title, comment, status, verified_purchase, source,
        authorization_note, reviewed_at, moderated_at, moderated_by)
      values (produto, btrim(item->>'nome'), nota, left(btrim(coalesce(item->>'titulo', '')), 120), btrim(item->>'comentario'), estado, false, 'importacao',
        nota_aut, dia, case when estado <> 'pending' then now() end, case when estado <> 'pending' then auth.uid() end);
  end loop;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'avaliacao.importar.' || estado, n::text);
  return jsonb_build_object('importadas', n, 'status', estado);
end $$;

-- =============================================================== CONTADOR E URGÊNCIA
create table if not exists sports.conversion_settings (
  singleton boolean primary key default true check (singleton),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and pg_column_size(config) < 8192),
  updated_at timestamptz not null default now(),
  updated_by uuid references sports.admins(subject_id)
);
insert into sports.conversion_settings (singleton) values (true) on conflict do nothing;
alter table sports.conversion_settings enable row level security;
revoke all on sports.conversion_settings from public;

/**
 * config = {
 *   countdown: { active, title, text, href, ends_at, places: ['home','produto','topo'] },
 *   low_stock: { active, threshold (1–10), text com {n} },
 *   message:   { active, text }   -- mensagem fixa (ex.: "Promoção válida só neste fim de semana")
 * }
 * O contador some sozinho quando ends_at passa. A loja valida tudo de novo ao ler.
 */
create or replace function public.sc_conversao(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  c jsonb := coalesce(dados->'config', '{}'::jsonb);
  fim timestamptz;
  limite integer;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if acao = 'obter' then
    return (select jsonb_build_object('config', config, 'atualizado', updated_at) from sports.conversion_settings where singleton);
  end if;
  if acao <> 'salvar' then raise exception 'Ação inválida.'; end if;
  if jsonb_typeof(c) <> 'object' then raise exception 'Configuração inválida.'; end if;
  if coalesce((c->'countdown'->>'active')::boolean, false) then
    begin fim := (c->'countdown'->>'ends_at')::timestamptz; exception when others then fim := null; end;
    if fim is null or fim <= now() then raise exception 'Contador: escolha uma data de término no futuro.'; end if;
    if length(btrim(coalesce(c->'countdown'->>'title', ''))) not between 3 and 80 then raise exception 'Contador: título de 3 a 80 caracteres.'; end if;
    if coalesce(c->'countdown'->>'href', '') <> '' and (c->'countdown'->>'href') !~ '^/[^/\s<>"''\\][^\s<>"''\\]*$|^/$' then
      raise exception 'Contador: o link precisa ser uma página da loja (começando com /).';
    end if;
  end if;
  if coalesce((c->'low_stock'->>'active')::boolean, false) then
    begin limite := (c->'low_stock'->>'threshold')::integer; exception when others then limite := null; end;
    if limite is null or limite not between 1 and 10 then raise exception 'Últimas unidades: limite de 1 a 10.'; end if;
    if strpos(coalesce(c->'low_stock'->>'text', ''), '{n}') = 0 then raise exception 'Últimas unidades: use {n} no texto para mostrar a quantidade real.'; end if;
  end if;
  if coalesce((c->'message'->>'active')::boolean, false) and length(btrim(coalesce(c->'message'->>'text', ''))) not between 5 and 140 then
    raise exception 'Mensagem de urgência: de 5 a 140 caracteres.';
  end if;
  update sports.conversion_settings set config = c, updated_at = now(), updated_by = auth.uid() where singleton;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'conversao.salvar', null);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.sc_produto_atributos(text, jsonb), public.sc_avaliacao_importar(jsonb), public.sc_conversao(text, jsonb), public.sc_campanha(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_produto_atributos(text, jsonb), public.sc_avaliacao_importar(jsonb), public.sc_conversao(text, jsonb), public.sc_campanha(text, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.sc_produto_atributos(text, jsonb), public.sc_avaliacao_importar(jsonb), public.sc_conversao(text, jsonb), public.sc_campanha(text, jsonb) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'sports_panel_local') then
    grant select on sports.public_product_attributes, sports.public_variant_stock, sports.conversion_settings, sports.public_campaign_combos to sports_panel_local;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

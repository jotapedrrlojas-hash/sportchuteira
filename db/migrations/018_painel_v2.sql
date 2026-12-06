-- Painel v2: consultas de leitura para a nova interface administrativa.
-- Somente leitura e aditiva: não altera tabelas nem funções existentes. Rodar uma vez no SQL Editor do
-- Supabase, depois das migrações 001–017 (pode repetir). Sem ela, o painel volta às listagens antigas.
--
-- Ações:
--   produtos   → listagem com foto de capa, preço, estoque e filtros (categoria, situação, estoque, ordem)
--   variantes  → SKUs de um produto (preço, preço promocional, saldo, reservado)
--   contagens  → números do dashboard que ainda não existiam (produtos, estoque baixo, avaliações pendentes)
--   atividade  → últimos eventos reais (mudanças de situação de pedidos e avaliações recebidas)
begin;
create or replace function public.sc_painel_v2(acao text, dados jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  perfil text;
  pagina integer := coalesce(nullif(dados->>'pagina', '')::integer, 0);
  busca text := left(btrim(coalesce(dados->>'busca', '')), 100);
  retorno jsonb;
  catalogo boolean;
  pedidos boolean;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null then raise insufficient_privilege; end if;
  if pagina not between 0 and 9999 then raise exception 'Página inválida.'; end if;
  catalogo := perfil in ('superadmin', 'store_admin', 'gerente', 'estoque');
  pedidos := perfil in ('superadmin', 'store_admin', 'gerente', 'atendimento');

  if acao = 'produtos' then
    if not catalogo then raise insufficient_privilege; end if;
    with base as (
      select p.id, p.slug, p.name nome, p.description descricao, c.name categoria, c.slug categoria_slug, b.name marca,
        p.published_at publicacao, p.created_at criado,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) capa,
        (select count(*) from sports.variants v where v.product_id = p.id) variantes,
        (select min(coalesce(v.sale_price_cents, v.price_cents)) from sports.variants v where v.product_id = p.id and v.active) preco,
        (select min(v.price_cents) from sports.variants v where v.product_id = p.id and v.active and v.sale_price_cents is not null) preco_original,
        (select bool_or(v.unlimited_stock) from sports.variants v where v.product_id = p.id and v.active) ilimitado,
        (select coalesce(sum(greatest(coalesce(i.on_hand - i.reserved, 0), 0)), 0) from sports.variants v
           left join sports.inventory i on i.variant_id = v.id where v.product_id = p.id and v.active and not v.unlimited_stock) disponivel,
        (select count(*) from sports.variants v left join sports.inventory i on i.variant_id = v.id
           where v.product_id = p.id and v.active and not v.unlimited_stock and coalesce(i.on_hand - i.reserved, 0) <= coalesce(i.low_threshold, 0)) skus_baixos
      from sports.products p join sports.categories c on c.id = p.category_id left join sports.brands b on b.id = p.brand_id
      where (busca = '' or strpos(lower(p.name || ' ' || p.slug || ' ' || coalesce(b.name, '')), lower(busca)) > 0
             or exists (select 1 from sports.variants v where v.product_id = p.id and lower(v.sku) = lower(busca)))
        and (nullif(dados->>'categoria', '') is null or c.slug = dados->>'categoria')
        and (coalesce(dados->>'situacao', '') = '' or (dados->>'situacao' = 'publicado' and p.published_at is not null)
             or (dados->>'situacao' = 'rascunho' and p.published_at is null))
    ), filtrado as (
      select * from base
      where coalesce(dados->>'estoque', '') = ''
         or (dados->>'estoque' = 'disponivel' and (ilimitado or disponivel > 0))
         or (dados->>'estoque' = 'esgotado' and not coalesce(ilimitado, false) and disponivel = 0)
         or (dados->>'estoque' = 'baixo' and skus_baixos > 0)
    )
    select jsonb_build_object(
      'total', (select count(*) from filtrado),
      'itens', coalesce((select jsonb_agg(to_jsonb(t) - 'id') from (
        select * from filtrado order by
          case when dados->>'ordem' = 'recentes' then extract(epoch from criado) end desc nulls last,
          case when dados->>'ordem' = 'preco' then preco end asc nulls last,
          case when dados->>'ordem' = 'estoque' then disponivel end asc nulls last,
          nome, slug
        limit 25 offset pagina * 25) t), '[]'))
    into retorno;
    return retorno;

  elsif acao = 'variantes' then
    if not catalogo then raise insufficient_privilege; end if;
    select coalesce(jsonb_agg(to_jsonb(t) order by t.cor, t.ordem, t.tamanho), '[]') into retorno from (
      select v.sku, v.size_label tamanho, v.color_label cor, v.price_cents preco, v.sale_price_cents promocional, v.active ativo,
        v.unlimited_stock ilimitado, i.on_hand saldo, coalesce(i.reserved, 0) reservado,
        case when v.size_label ~ '^[0-9]+$' then v.size_label::integer end ordem
      from sports.variants v join sports.products p on p.id = v.product_id left join sports.inventory i on i.variant_id = v.id
      where p.slug = dados->>'slug') t;
    return retorno;

  elsif acao = 'contagens' then
    return jsonb_build_object(
      'produtos_publicados', (select count(*) from sports.products where published_at is not null),
      'produtos_rascunho', (select count(*) from sports.products where published_at is null),
      'skus_estoque_baixo', (select count(*) from sports.variants v join sports.products p on p.id = v.product_id
                             left join sports.inventory i on i.variant_id = v.id
                             where v.active and p.published_at is not null and not v.unlimited_stock
                               and coalesce(i.on_hand - i.reserved, 0) > 0 and coalesce(i.on_hand - i.reserved, 0) <= greatest(i.low_threshold, 2)),
      'avaliacoes_pendentes', case when to_regclass('sports.product_reviews') is null then null
                               else (select count(*) from sports.product_reviews where status = 'pending') end,
      'clientes', case when pedidos or perfil = 'financeiro' then (select count(*) from sports.customers) end);

  elsif acao = 'atividade' then
    if not pedidos then raise insufficient_privilege; end if;
    select coalesce(jsonb_agg(to_jsonb(t) order by t.data desc), '[]') into retorno from (
      (select 'pedido' tipo, o.order_number::text referencia, h.status::text detalhe, h.created_at data
         from sports.order_history h join sports.orders o on o.id = h.order_id order by h.id desc limit 12)
      union all
      (select 'avaliacao', p.name, r.status || ':' || r.rating, r.created_at
         from sports.product_reviews r join sports.products p on p.id = r.product_id
         where r.source = 'site' order by r.created_at desc limit 6)
    ) t;
    return retorno;
  end if;
  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_painel_v2(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.sc_painel_v2(text, jsonb) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.sc_painel_v2(text, jsonb) to authenticated; end if;
end $$;
notify pgrst, 'reload schema';
commit;

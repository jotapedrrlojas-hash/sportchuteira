-- Cores do mesmo modelo: cada cor continua sendo um produto (página, fotos, preço e estoque próprios), mas os
-- produtos do mesmo modelo ficam ligados. A loja mostra "Cores disponíveis" na página do produto e um card por
-- modelo no catálogo.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–024 (pode repetir sem efeito colateral).
-- Aditiva: não apaga nem altera produtos, fotos, preços ou pedidos; só acrescenta a ligação entre as cores.
--
-- Regras:
-- * sports.products.model_key agrupa as cores. Vem preenchido automaticamente pela categoria + nome do produto
--   (ex.: "Nike Mercurial Superfly Elite" em Campo → campo-nike-mercurial-superfly-elite), inclusive para produtos
--   cadastrados depois desta migração. O painel permite juntar e separar cores.
-- * Só produtos publicados e com numeração ativa aparecem para o cliente (view sports.catalog_models).
begin;

alter table sports.products add column if not exists model_key text;
do $$ begin
  alter table sports.products add constraint products_model_key_ck
    check (model_key is null or (model_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(model_key) <= 160));
exception when duplicate_object then null; end $$;
create index if not exists products_model_key on sports.products (model_key);

-- Chave do modelo: identificador da categoria + nome sem acentos, em minúsculas, separado por hífens.
-- O que vem depois de "•" é o nome da cor ("Mercurial Vapor 16 Elite • Chromatic") e não entra na chave.
create or replace function sports.chave_modelo(p_categoria uuid, p_nome text) returns text
language sql stable set search_path = '' as $$
  select left(trim(both '-' from regexp_replace(
           lower(translate(coalesce((select c.slug from sports.categories c where c.id = p_categoria), '') || ' ' || split_part(coalesce(p_nome, ''), '•', 1),
             'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')),
           '[^a-z0-9]+', '-', 'g')), 160);
$$;

-- Produtos novos (painel, importação) já entram agrupados pelo nome.
create or replace function sports.produto_chave_modelo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.model_key is null or new.model_key = '' then
    new.model_key := nullif(sports.chave_modelo(new.category_id, new.name), '');
  end if;
  return new;
end $$;
drop trigger if exists produtos_chave_modelo on sports.products;
create trigger produtos_chave_modelo before insert on sports.products
  for each row execute function sports.produto_chave_modelo();

-- Produtos que já existem: agrupa pelo nome só quem ainda não tem modelo (não desfaz ajustes feitos no painel).
update sports.products set model_key = nullif(sports.chave_modelo(category_id, name), '') where model_key is null;

-- O que a loja enxerga: só produtos publicados e com numeração ativa.
create or replace view sports.catalog_models with (security_barrier = true) as
select p.id as product_id, p.slug, p.model_key
from sports.products p
where p.model_key is not null and p.published_at is not null and p.published_at <= now()
  and exists (select 1 from sports.variants v where v.product_id = p.id and v.active);
revoke all on sports.catalog_models from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'sports_panel_local') then
    grant select on sports.catalog_models to sports_panel_local;
  end if;
end $$;

-- Painel: ver as cores do modelo de um produto, juntar outros produtos a ele ou separá-lo.
create or replace function public.sc_modelos(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  v_id uuid;
  v_modelo text;
  v_slugs text[];
  n integer;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'estoque', 'marketing') then raise insufficient_privilege; end if;
  select p.id, p.model_key into v_id, v_modelo from sports.products p where p.slug = dados->>'slug';
  if v_id is null then raise exception 'Produto não encontrado.'; end if;

  if acao = 'juntar' then
    -- dados.slugs: outros produtos (outras cores) que passam a ser do mesmo modelo deste produto.
    select array_agg(distinct x) into v_slugs from jsonb_array_elements_text(dados->'slugs') x where x <> dados->>'slug';
    if v_slugs is null then raise exception 'Escolha pelo menos uma cor para juntar.'; end if;
    if cardinality(v_slugs) > 200 then raise exception 'Escolha até 200 produtos por vez.'; end if;
    if v_modelo is null then
      v_modelo := coalesce(nullif(sports.chave_modelo((select category_id from sports.products where id = v_id), (select name from sports.products where id = v_id)), ''), 'unico-' || (dados->>'slug'));
      update sports.products set model_key = v_modelo where id = v_id;
    end if;
    update sports.products set model_key = v_modelo where slug = any(v_slugs);
    get diagnostics n = row_count;
    if n <> cardinality(v_slugs) then raise exception 'Algum produto escolhido não existe mais. Recarregue e tente de novo.'; end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'modelo_juntar', left(v_modelo, 128));

  elsif acao = 'separar' then
    -- O produto vira um modelo só dele (as outras cores continuam juntas entre si).
    v_modelo := left('unico-' || (dados->>'slug'), 160);
    update sports.products set model_key = v_modelo where id = v_id;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'modelo_separar', dados->>'slug');

  elsif acao is distinct from 'ver' then
    raise exception 'Ação desconhecida.';
  end if;

  return jsonb_build_object('modelo', v_modelo, 'cores', (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.atual desc, t.publicado desc, t.nome, t.slug), '[]')
    from (
      select p.slug, p.name as nome, (p.slug = dados->>'slug') as atual, (p.published_at is not null) as publicado,
        (select min(v.color_label) from sports.variants v where v.product_id = p.id and v.active) as cor,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) as capa
      from sports.products p
      where p.id = v_id or (v_modelo is not null and p.model_key = v_modelo)
      limit 300) t));
end $$;
revoke all on function public.sc_modelos(text, jsonb) from public, anon;
grant execute on function public.sc_modelos(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

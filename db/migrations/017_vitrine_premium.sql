-- Vitrine premium: avaliações de produtos, editor da página inicial e promoções com período.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–016 (pode repetir sem efeito colateral).
--
-- Regras:
-- * Avaliações só aparecem na loja quando APROVADAS. "Compra verificada" só é marcada pelo servidor
--   (pedido pago com o produto) ou pelo administrador que conferiu o pedido. Nada é gerado automaticamente.
-- * Moderação registra quem moderou e quando; toda ação do painel vai para sports.admin_audit.
-- * Editor da home: rascunho separado do publicado; a pré-visualização usa um token aleatório que vence em 2 h.
-- * Promoções gravam o preço promocional em sports.variants.sale_price_cents (o mesmo campo que o checkout usa),
--   e o devolvem ao valor anterior quando a promoção termina. Assim vitrine, carrinho e pedido sempre concordam.
begin;

-- =============================================================== AVALIAÇÕES
create table if not exists sports.product_reviews (
  id bigint generated always as identity primary key,
  product_id uuid not null references sports.products on delete cascade,
  customer_id uuid references sports.customers on delete set null,
  order_id uuid references sports.orders on delete set null,
  public_name text not null check (length(btrim(public_name)) between 2 and 60),
  rating smallint not null check (rating between 1 and 5),
  title text not null default '' check (length(title) <= 120),
  comment text not null check (length(btrim(comment)) between 10 and 2000),
  photo_keys text[] not null default '{}' check (cardinality(photo_keys) <= 4),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'hidden')),
  verified_purchase boolean not null default false,
  source text not null default 'admin' check (source in ('admin', 'site', 'importacao')),
  authorization_note text check (authorization_note is null or length(authorization_note) <= 300),
  reviewed_at date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  moderated_at timestamptz,
  moderated_by uuid references sports.admins(subject_id)
);
create index if not exists product_reviews_product_status on sports.product_reviews(product_id, status, reviewed_at desc);
create index if not exists product_reviews_status on sports.product_reviews(status, created_at desc);
-- Um pedido avalia cada produto uma única vez.
create unique index if not exists product_reviews_once_per_order on sports.product_reviews(order_id, product_id) where order_id is not null;
alter table sports.product_reviews enable row level security;
revoke all on sports.product_reviews from public;

-- Somente avaliações aprovadas de produtos publicados (leitura do servidor da loja).
create or replace view sports.public_reviews with (security_barrier = true) as
select r.id, p.slug, r.public_name, r.rating, r.title, r.comment, r.photo_keys, r.verified_purchase, r.reviewed_at
from sports.product_reviews r join sports.products p on p.id = r.product_id
where r.status = 'approved' and p.published_at is not null and p.published_at <= now();
revoke all on sports.public_reviews from public;

-- =============================================================== EDITOR DA HOME
create table if not exists sports.home_settings (
  singleton boolean primary key default true check (singleton),
  published jsonb not null default '{}'::jsonb,
  draft jsonb not null default '{}'::jsonb,
  revision integer not null default 1,
  preview_token uuid,
  preview_expires_at timestamptz,
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references sports.admins(subject_id),
  check (pg_column_size(published) < 65536 and pg_column_size(draft) < 65536)
);
insert into sports.home_settings (singleton) values (true) on conflict do nothing;
alter table sports.home_settings enable row level security;
revoke all on sports.home_settings from public;

-- =============================================================== PROMOÇÕES
create table if not exists sports.promotions (
  id bigint generated always as identity primary key,
  name text not null check (length(btrim(name)) between 3 and 80),
  percent smallint not null check (percent between 1 and 90),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  category_slug text,
  product_slugs text[] not null default '{}' check (cardinality(product_slugs) <= 500),
  active boolean not null default true,
  show_countdown boolean not null default true,
  created_by uuid references sports.admins(subject_id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (category_slug is not null or cardinality(product_slugs) > 0)
);
-- Variantes que a promoção alterou e o preço promocional que havia antes (para devolver no fim).
create table if not exists sports.promotion_variants (
  variant_id uuid primary key references sports.variants on delete cascade,
  promotion_id bigint not null references sports.promotions on delete cascade,
  previous_sale_cents integer,
  applied_sale_cents integer not null check (applied_sale_cents > 0),
  applied_at timestamptz not null default now()
);
create index if not exists promotion_variants_promotion on sports.promotion_variants(promotion_id);
alter table sports.promotions enable row level security;
alter table sports.promotion_variants enable row level security;
revoke all on sports.promotions, sports.promotion_variants from public;

-- Aplica as promoções vigentes e desfaz as encerradas. Idempotente; chamada pelo painel e pelo servidor da loja.
create or replace function sports.sync_promotions() returns integer
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  changed integer := 0;
  n integer;
begin
  -- 1. Desfaz o que pertence a promoções fora do período, desativadas ou apagadas.
  with ended as (
    delete from sports.promotion_variants pv
    using sports.promotions pr
    where pr.id = pv.promotion_id and (not pr.active or now() < pr.starts_at or now() >= pr.ends_at)
    returning pv.variant_id, pv.previous_sale_cents, pv.applied_sale_cents
  )
  update sports.variants v set sale_price_cents = case when e.previous_sale_cents < v.price_cents then e.previous_sale_cents end
  from ended e
  where v.id = e.variant_id
    and v.sale_price_cents is not distinct from e.applied_sale_cents;  -- não sobrescreve ajuste manual feito durante a promoção
  get diagnostics n = row_count; changed := changed + n;

  -- 2. Aplica promoções vigentes a variantes ainda sem promoção (a mais antiga vence em caso de conflito).
  with candidates as (
    select distinct on (v.id) v.id as variant_id, pr.id as promotion_id, v.sale_price_cents as previous_sale_cents,
           greatest(1, round(v.price_cents * (100 - pr.percent) / 100.0))::integer as promo_cents
    from sports.promotions pr
    join sports.products p on (p.slug = any(pr.product_slugs)
      or (pr.category_slug is not null and p.category_id = (select c.id from sports.categories c where c.slug = pr.category_slug)))
    join sports.variants v on v.product_id = p.id and v.active
    where pr.active and now() >= pr.starts_at and now() < pr.ends_at
      and not exists (select 1 from sports.promotion_variants pv where pv.variant_id = v.id)
    order by v.id, pr.created_at
  ), better as (
    select * from candidates c
    where c.promo_cents < (select coalesce(v.sale_price_cents, v.price_cents) from sports.variants v where v.id = c.variant_id)
  ), ins as (
    insert into sports.promotion_variants (variant_id, promotion_id, previous_sale_cents, applied_sale_cents)
    select variant_id, promotion_id, previous_sale_cents, promo_cents from better
    returning variant_id, applied_sale_cents
  )
  update sports.variants v set sale_price_cents = ins.applied_sale_cents from ins where v.id = ins.variant_id;
  get diagnostics n = row_count; changed := changed + n;
  return changed;
end $$;
revoke all on function sports.sync_promotions() from public;

-- Promoção vigente por produto, para a loja mostrar o fim real da campanha.
create or replace view sports.public_promotions with (security_barrier = true) as
select distinct on (p.slug) p.slug, pr.name, pr.percent, pr.ends_at, pr.show_countdown
from sports.promotion_variants pv
join sports.promotions pr on pr.id = pv.promotion_id
join sports.variants v on v.id = pv.variant_id
join sports.products p on p.id = v.product_id
where pr.active and now() >= pr.starts_at and now() < pr.ends_at
order by p.slug, pr.ends_at;
revoke all on sports.public_promotions from public;

-- =============================================================== PAINEL: AVALIAÇÕES
create or replace function public.sc_avaliacao(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  resultado jsonb;
  pagina integer := coalesce(nullif(dados->>'pagina', '')::integer, 0);
  rid bigint := nullif(dados->>'id', '')::bigint;
  produto uuid;
  nota integer;
  estado text;
  fotos text[];
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento') then raise insufficient_privilege; end if;
  if pagina not between 0 and 9999 then raise exception 'Página inválida.'; end if;

  if acao = 'painel' then
    return jsonb_build_object(
      'total', (select count(*) from sports.product_reviews),
      'pendentes', (select count(*) from sports.product_reviews where status = 'pending'),
      'aprovadas', (select count(*) from sports.product_reviews where status = 'approved'),
      'media', (select round(avg(rating)::numeric, 2) from sports.product_reviews where status = 'approved'),
      'produtos_sem_avaliacao', (select count(*) from sports.products p where p.published_at is not null
         and not exists (select 1 from sports.product_reviews r where r.product_id = p.id and r.status = 'approved')),
      'mais_avaliados', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from (
         select p.slug, p.name nome, count(*)::int avaliacoes, round(avg(r.rating)::numeric, 1) media
         from sports.product_reviews r join sports.products p on p.id = r.product_id
         where r.status = 'approved' group by p.slug, p.name order by count(*) desc, p.name limit 5) t));
  end if;

  if acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(t)), '[]') into resultado from (
      select r.id, p.slug produto, p.name produto_nome, r.public_name nome, r.rating nota, r.title titulo, r.comment comentario,
             r.photo_keys fotos, r.status, r.verified_purchase verificada, r.source origem, r.authorization_note autorizacao,
             r.reviewed_at data, r.created_at criado, r.moderated_at moderado_em
      from sports.product_reviews r join sports.products p on p.id = r.product_id
      where (coalesce(dados->>'produto', '') = '' or strpos(lower(p.slug || ' ' || p.name), lower(left(dados->>'produto', 100))) > 0)
        and (coalesce(dados->>'status', '') = '' or r.status = dados->>'status')
        and (coalesce(dados->>'nota', '') = '' or r.rating = (dados->>'nota')::integer)
      order by (r.status = 'pending') desc, r.created_at desc
      limit 25 offset pagina * 25) t;
    return resultado;
  end if;

  if acao = 'produtos' then
    select coalesce(jsonb_agg(to_jsonb(t)), '[]') into resultado from (
      select p.slug, p.name nome from sports.products p
      where p.published_at is not null and strpos(lower(p.slug || ' ' || p.name), lower(left(coalesce(dados->>'busca', ''), 100))) > 0
      order by p.name, p.slug limit 30) t;
    return resultado;
  end if;

  if acao in ('criar', 'editar') then
    select id into produto from sports.products where slug = dados->>'produto';
    if produto is null then raise exception 'Escolha um produto cadastrado.'; end if;
    nota := nullif(dados->>'nota', '')::integer;
    if nota is null or nota not between 1 and 5 then raise exception 'A nota vai de 1 a 5 estrelas.'; end if;
    if length(btrim(coalesce(dados->>'nome', ''))) not between 2 and 60 then raise exception 'Informe o nome público (2 a 60 caracteres).'; end if;
    if length(btrim(coalesce(dados->>'comentario', ''))) not between 10 and 2000 then raise exception 'O comentário precisa ter de 10 a 2000 caracteres.'; end if;
    estado := coalesce(nullif(dados->>'status', ''), 'pending');
    if estado not in ('pending', 'approved', 'rejected', 'hidden') then raise exception 'Situação inválida.'; end if;
    select coalesce(array_agg(btrim(x)), '{}') into fotos
      from jsonb_array_elements_text(coalesce(dados->'fotos', '[]'::jsonb)) x where btrim(x) <> '';
    if cardinality(fotos) > 4 then raise exception 'No máximo 4 fotos por avaliação.'; end if;
    if exists (select 1 from unnest(fotos) f where f !~ '^avaliacoes/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$') then
      raise exception 'Fotos precisam estar na pasta avaliacoes/ do armazenamento.';
    end if;
    if acao = 'criar' then
      -- Cadastro manual: exige o registro da autorização do cliente.
      if length(btrim(coalesce(dados->>'autorizacao', ''))) < 5 then
        raise exception 'Registre de onde veio a avaliação e a autorização do cliente para publicar.';
      end if;
      insert into sports.product_reviews (product_id, public_name, rating, title, comment, photo_keys, status, verified_purchase, source,
        authorization_note, reviewed_at, moderated_at, moderated_by)
      values (produto, btrim(dados->>'nome'), nota, btrim(coalesce(dados->>'titulo', '')), btrim(dados->>'comentario'), fotos, estado,
        coalesce((dados->>'verificada')::boolean, false), 'admin', left(btrim(dados->>'autorizacao'), 300),
        coalesce(nullif(dados->>'data', '')::date, current_date),
        case when estado <> 'pending' then now() end, case when estado <> 'pending' then auth.uid() end)
      returning id into rid;
    else
      update sports.product_reviews set product_id = produto, public_name = btrim(dados->>'nome'), rating = nota,
        title = btrim(coalesce(dados->>'titulo', '')), comment = btrim(dados->>'comentario'), photo_keys = fotos,
        verified_purchase = coalesce((dados->>'verificada')::boolean, verified_purchase),
        reviewed_at = coalesce(nullif(dados->>'data', '')::date, reviewed_at),
        status = estado, updated_at = now(),
        moderated_at = case when status is distinct from estado then now() else moderated_at end,
        moderated_by = case when status is distinct from estado then auth.uid() else moderated_by end
      where id = rid;
      if not found then raise exception 'Avaliação não encontrada.'; end if;
    end if;
  elsif acao = 'moderar' then
    estado := dados->>'status';
    if estado not in ('pending', 'approved', 'rejected', 'hidden') then raise exception 'Situação inválida.'; end if;
    update sports.product_reviews set status = estado, moderated_at = now(), moderated_by = auth.uid(), updated_at = now() where id = rid;
    if not found then raise exception 'Avaliação não encontrada.'; end if;
  elsif acao = 'remover' then
    if perfil not in ('superadmin', 'store_admin', 'gerente') then raise insufficient_privilege; end if;
    delete from sports.product_reviews where id = rid;
    if not found then raise exception 'Avaliação não encontrada.'; end if;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'avaliacao.' || acao || coalesce('.' || estado, ''), rid::text);
  return jsonb_build_object('id', rid);
end $$;

-- =============================================================== PAINEL: HOME
create or replace function public.sc_home(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  h sports.home_settings%rowtype;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  select * into h from sports.home_settings where singleton for update;
  if acao = 'obter' then
    return jsonb_build_object('publicado', h.published, 'rascunho', h.draft, 'revisao', h.revision, 'publicado_em', h.published_at,
      'previa', case when h.preview_expires_at > now() then h.preview_token end);
  end if;
  if coalesce((dados->>'revisao')::integer, -1) <> h.revision then raise exception 'A página inicial foi alterada por outra pessoa. Recarregue.'; end if;
  if acao = 'salvar_rascunho' then
    if jsonb_typeof(dados->'config') <> 'object' then raise exception 'Configuração inválida.'; end if;
    if jsonb_array_length(coalesce(dados->'config'->'banners', '[]')) > 4 then raise exception 'No máximo 4 banners.'; end if;
    update sports.home_settings set draft = dados->'config', revision = revision + 1, preview_token = gen_random_uuid(),
      preview_expires_at = now() + interval '2 hours', updated_at = now(), updated_by = auth.uid() where singleton returning * into h;
  elsif acao = 'publicar' then
    update sports.home_settings set published = draft, published_at = now(), revision = revision + 1, updated_at = now(), updated_by = auth.uid()
      where singleton returning * into h;
  elsif acao = 'descartar' then
    update sports.home_settings set draft = published, revision = revision + 1, preview_token = null, updated_at = now(), updated_by = auth.uid()
      where singleton returning * into h;
  else
    raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'home.' || acao, h.revision::text);
  return jsonb_build_object('revisao', h.revision, 'previa', h.preview_token);
end $$;

-- =============================================================== PAINEL: PROMOÇÕES
create or replace function public.sc_promocao(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  resultado jsonb;
  pid bigint := nullif(dados->>'id', '')::bigint;
  slugs text[];
  inicio timestamptz;
  fim timestamptz;
  pct integer;
  cat text := nullif(btrim(coalesce(dados->>'categoria', '')), '');
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  perform sports.sync_promotions();
  if acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.inicio desc), '[]') into resultado from (
      select pr.id, pr.name nome, pr.percent percentual, pr.starts_at inicio, pr.ends_at fim, pr.category_slug categoria,
             pr.product_slugs produtos, pr.active ativa, pr.show_countdown contagem,
             case when not pr.active then 'Desativada' when now() < pr.starts_at then 'Agendada'
                  when now() >= pr.ends_at then 'Encerrada' else 'Em andamento' end situacao,
             (select count(*) from sports.promotion_variants pv where pv.promotion_id = pr.id)::int variantes_com_preco,
             -- Resultados: itens de pedidos pagos no período com produtos da promoção.
             (select coalesce(jsonb_build_object('pedidos', count(distinct o.id), 'unidades', coalesce(sum(oi.quantity), 0),
                'receita_centavos', coalesce(sum(oi.quantity * oi.unit_price_cents), 0)), '{}')
              from sports.order_items oi join sports.orders o on o.id = oi.order_id
              join sports.variants v on v.id = oi.variant_id join sports.products p on p.id = v.product_id
              where o.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered')
                and o.created_at >= pr.starts_at and o.created_at < pr.ends_at
                and (p.slug = any(pr.product_slugs) or p.category_id = (select c.id from sports.categories c where c.slug = pr.category_slug))) resultados
      from sports.promotions pr order by pr.starts_at desc limit 100) t;
    return resultado;
  end if;
  if acao = 'criar' then
    begin
      pct := (dados->>'percentual')::integer;
      inicio := (dados->>'inicio')::timestamptz;
      fim := (dados->>'fim')::timestamptz;
    exception when others then raise exception 'Confira o desconto e as datas.';
    end;
    if pct is null or pct not between 1 and 90 then raise exception 'Desconto de 1 a 90 por cento.'; end if;
    if inicio is null or fim is null or fim <= inicio then raise exception 'A data final precisa ser depois do início.'; end if;
    if length(btrim(coalesce(dados->>'nome', ''))) not between 3 and 80 then raise exception 'Dê um nome à promoção (3 a 80 caracteres).'; end if;
    select coalesce(array_agg(distinct btrim(x)), '{}') into slugs
      from jsonb_array_elements_text(coalesce(dados->'produtos', '[]'::jsonb)) x where btrim(x) <> '';
    if cat is not null and not exists (select 1 from sports.categories where slug = cat) then raise exception 'Categoria não encontrada.'; end if;
    if cat is null and cardinality(slugs) = 0 then raise exception 'Escolha uma categoria ou ao menos um produto.'; end if;
    if exists (select 1 from unnest(slugs) s where not exists (select 1 from sports.products p where p.slug = s)) then
      raise exception 'Algum identificador de produto não existe. Confira a lista.';
    end if;
    insert into sports.promotions (name, percent, starts_at, ends_at, category_slug, product_slugs, show_countdown, created_by)
      values (btrim(dados->>'nome'), pct, inicio, fim, cat, slugs, coalesce((dados->>'contagem')::boolean, true), auth.uid())
      returning id into pid;
  elsif acao in ('ativar', 'desativar') then
    update sports.promotions set active = (acao = 'ativar') where id = pid;
    if not found then raise exception 'Promoção não encontrada.'; end if;
  else
    raise exception 'Ação inválida.';
  end if;
  perform sports.sync_promotions();
  insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'promocao.' || acao, pid::text);
  return jsonb_build_object('id', pid);
end $$;

revoke all on function public.sc_avaliacao(text, jsonb), public.sc_home(text, jsonb), public.sc_promocao(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_avaliacao(text, jsonb), public.sc_home(text, jsonb), public.sc_promocao(text, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.sc_avaliacao(text, jsonb), public.sc_home(text, jsonb), public.sc_promocao(text, jsonb) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'sports_panel_local') then
    grant select on sports.public_reviews, sports.public_promotions to sports_panel_local;
  end if;
end $$;

-- Upload de banners e fotos de avaliações pelo painel (bucket público "produtos", pastas banners/ e avaliacoes/).
-- Só existe no Supabase; em outros bancos este bloco não faz nada.
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sc_painel_upload_vitrine on storage.objects';
    execute $p$create policy sc_painel_upload_vitrine on storage.objects for insert to authenticated
      with check (bucket_id = 'produtos' and (storage.foldername(name))[1] in ('banners', 'avaliacoes')
        and exists (select 1 from sports.admins a where a.subject_id = auth.uid() and a.active
                    and a.role::text in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento')))$p$;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

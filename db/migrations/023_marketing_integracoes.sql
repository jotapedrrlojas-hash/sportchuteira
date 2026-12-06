-- Marketing e integrações: seletor visual de produtos, campanhas (UTM) para Meta Ads e TikTok Ads com resultados reais,
-- pixels (Meta, TikTok, Google Analytics) configurados pelo painel e status das integrações informado pela loja.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–022 (pode repetir sem efeito colateral).
-- Aditiva: não apaga produtos, pedidos, campanhas nem eventos existentes.
--
-- Regras:
-- * Atribuição: a loja guarda a campanha (utm_*) de quem chegou por um link de anúncio e grava no pedido quando ele
--   é criado. Pedidos pagos e receita por campanha vêm de sports.orders/sports.payments (fonte oficial).
-- * Visitas por campanha vêm do contador anônimo da migração 019 (visitantes únicos por dia, sem cookie de rastreio).
-- * IDs de pixel não são segredo (aparecem no HTML da loja). Credenciais continuam só nas variáveis de ambiente.
-- * O status das integrações é escrito pelo servidor da loja (só "ligado/desligado", modo e IDs públicos).
begin;

-- =============================================================== SELETOR DE PRODUTOS (painel)
create or replace function public.sc_base_produtos() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare perfil text;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'estoque', 'atendimento') then raise insufficient_privilege; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t) order by t.publicado desc, t.nome), '[]') from (
    select p.slug, p.name nome, k.name categoria, k.slug categoria_slug, b.name marca, (p.published_at is not null) publicado,
      (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) capa,
      (select min(coalesce(v.sale_price_cents, v.price_cents)) from sports.variants v where v.product_id = p.id and v.active) preco
    from sports.products p join sports.categories k on k.id = p.category_id left join sports.brands b on b.id = p.brand_id
    order by p.published_at is null, p.name limit 2000) t);
end $$;
revoke all on function public.sc_base_produtos() from public, anon;
grant execute on function public.sc_base_produtos() to authenticated;

-- =============================================================== CAMPANHAS (UTM)
alter table sports.campanhas add column if not exists plataforma text;
alter table sports.campanhas add column if not exists utm_campaign text;
alter table sports.campanhas add column if not exists destino text;
alter table sports.campanhas add column if not exists ativa boolean not null default true;
do $$ begin
  alter table sports.campanhas add constraint campanhas_plataforma_ck
    check (plataforma is null or plataforma in ('meta', 'tiktok', 'google', 'instagram', 'whatsapp', 'influenciador', 'email', 'outro'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table sports.campanhas add constraint campanhas_utm_ck
    check (utm_campaign is null or (utm_campaign ~ '^[a-z0-9]+([_-][a-z0-9]+)*$' and length(utm_campaign) <= 80));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table sports.campanhas add constraint campanhas_destino_ck
    check (destino is null or (destino ~ '^/[^\s]*$' and destino !~ '^//' and length(destino) <= 300));
exception when duplicate_object then null; end $$;
create unique index if not exists campanhas_utm_unica on sports.campanhas (utm_campaign) where utm_campaign is not null;

-- Campanha de cada pedido (último clique em link com UTM, guardado pela loja por até 30 dias).
create table if not exists sports.order_attribution (
  order_id uuid primary key references sports.orders(id) on delete cascade,
  utm_source text not null check (length(utm_source) between 1 and 100),
  utm_medium text check (utm_medium is null or length(utm_medium) <= 100),
  utm_campaign text not null check (length(utm_campaign) between 1 and 100),
  utm_content text check (utm_content is null or length(utm_content) <= 100),
  utm_term text check (utm_term is null or length(utm_term) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists order_attribution_campaign on sports.order_attribution (utm_campaign);
alter table sports.order_attribution enable row level security;
revoke all on sports.order_attribution from public, anon, authenticated;

-- Visitas por campanha: a primeira página vista a partir do link do anúncio leva a campanha (migração 019).
alter table if exists sports.funnel_events add column if not exists utm_source text check (utm_source is null or length(utm_source) <= 100);
alter table if exists sports.funnel_events add column if not exists utm_campaign text check (utm_campaign is null or length(utm_campaign) <= 100);
do $$ begin
  if to_regclass('sports.funnel_events') is not null then
    execute 'create index if not exists funnel_events_campaign on sports.funnel_events (utm_campaign, day) where utm_campaign is not null';
  end if;
end $$;

-- =============================================================== PIXELS E STATUS DAS INTEGRAÇÕES
create table if not exists sports.store_settings (
  singleton boolean primary key default true check (singleton),
  meta_pixel text check (meta_pixel is null or meta_pixel ~ '^[0-9]{6,20}$'),
  tiktok_pixel text check (tiktok_pixel is null or tiktok_pixel ~ '^[A-Z0-9]{8,32}$'),
  ga4 text check (ga4 is null or ga4 ~ '^G-[A-Z0-9]{4,20}$'),
  updated_at timestamptz,
  updated_by uuid
);
insert into sports.store_settings (singleton) values (true) on conflict do nothing;
alter table sports.store_settings enable row level security;
revoke all on sports.store_settings from public, anon, authenticated;

create table if not exists sports.integration_status (
  singleton boolean primary key default true check (singleton),
  status jsonb not null default '{}',
  reported_at timestamptz
);
insert into sports.integration_status (singleton) values (true) on conflict do nothing;
alter table sports.integration_status enable row level security;
revoke all on sports.integration_status from public, anon, authenticated;

-- =============================================================== PAINEL: MARKETING
create or replace function public.sc_marketing(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  dias integer;
  inicio date;
  desde timestamptz;
  r jsonb;
  novo bigint;
  v_nome text; v_plat text; v_utm text; v_origem text; v_meio text; v_destino text;
  v_meta text; v_tiktok text; v_ga4 text;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;

  if acao = 'campanhas' then
    dias := coalesce(nullif(dados->>'dias', '')::integer, 30);
    if dias not between 1 and 400 then raise exception 'Período inválido.'; end if;
    inicio := hoje - (dias - 1);
    desde := inicio::timestamp at time zone 'America/Sao_Paulo';
    with pagos as (
      select a.utm_campaign, o.total_cents
      from sports.orders o join sports.order_attribution a on a.order_id = o.id
      join lateral (select min(paid_at) paid_at from sports.payments where order_id = o.id and status = 'paid') p on p.paid_at >= desde
    ), pg as (
      select utm_campaign, count(*)::int n, sum(total_cents)::bigint receita from pagos group by utm_campaign
    ), vi as (
      select utm_campaign, count(distinct (day, visitor))::int n from sports.funnel_events
      where day >= inicio and utm_campaign is not null group by utm_campaign
    ), cr as (
      select a.utm_campaign, count(*)::int n from sports.order_attribution a join sports.orders o on o.id = a.order_id
      where o.created_at >= desde group by a.utm_campaign
    ), todas as (
      select utm_campaign from vi union select utm_campaign from cr union select utm_campaign from pg
    )
    select jsonb_build_object(
      'dias', dias, 'inicio', inicio,
      'medindo_desde', (select min(day) from sports.funnel_events where utm_campaign is not null),
      'campanhas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'nome', c.nome, 'plataforma', c.plataforma, 'origem', c.origem, 'meio', c.meio,
          'utm_campaign', c.utm_campaign, 'destino', c.destino, 'ativa', c.ativa, 'criado', c.criado,
          'visitas', coalesce(vi.n, 0), 'pedidos', coalesce(cr.n, 0), 'pagos', coalesce(pg.n, 0), 'receita_centavos', coalesce(pg.receita, 0))
          order by c.ativa desc, c.id desc)
        from sports.campanhas c
        left join vi on vi.utm_campaign = c.utm_campaign
        left join cr on cr.utm_campaign = c.utm_campaign
        left join pg on pg.utm_campaign = c.utm_campaign), '[]'),
      'outras', coalesce((select jsonb_agg(to_jsonb(o) order by o.receita_centavos desc, o.visitas desc) from (
          select t.utm_campaign, coalesce(vi.n, 0) visitas, coalesce(cr.n, 0) pedidos, coalesce(pg.n, 0) pagos, coalesce(pg.receita, 0) receita_centavos
          from todas t left join vi on vi.utm_campaign = t.utm_campaign left join cr on cr.utm_campaign = t.utm_campaign
          left join pg on pg.utm_campaign = t.utm_campaign
          where not exists (select 1 from sports.campanhas c where c.utm_campaign = t.utm_campaign)
          order by coalesce(pg.receita, 0) desc, coalesce(vi.n, 0) desc limit 20) o), '[]')
    ) into r;
    return r;
  end if;

  if acao = 'criar' then
    v_nome := btrim(coalesce(dados->>'nome', ''));
    v_plat := coalesce(dados->>'plataforma', '');
    v_utm := lower(btrim(coalesce(dados->>'utm_campaign', '')));
    v_origem := lower(btrim(coalesce(dados->>'origem', '')));
    v_meio := lower(btrim(coalesce(dados->>'meio', '')));
    v_destino := coalesce(nullif(btrim(dados->>'destino'), ''), '/');
    if length(v_nome) not between 2 and 120 then raise exception 'Nome da campanha: 2 a 120 caracteres.'; end if;
    if v_plat not in ('meta', 'tiktok', 'google', 'instagram', 'whatsapp', 'influenciador', 'email', 'outro') then raise exception 'Escolha a plataforma.'; end if;
    if v_utm !~ '^[a-z0-9]+([_-][a-z0-9]+)*$' or length(v_utm) > 80 then raise exception 'Identificador da campanha: só letras minúsculas, números e hífen (até 80).'; end if;
    if v_origem !~ '^[a-z0-9]+([._-][a-z0-9]+)*$' or length(v_origem) > 100 then raise exception 'Origem inválida.'; end if;
    if v_meio !~ '^[a-z0-9]+([._-][a-z0-9]+)*$' or length(v_meio) > 100 then raise exception 'Mídia inválida.'; end if;
    if v_destino !~ '^/[^\s]*$' or v_destino ~ '^//' or length(v_destino) > 300 then raise exception 'Página de destino inválida.'; end if;
    if exists (select 1 from sports.campanhas where utm_campaign = v_utm) then raise exception 'Já existe uma campanha com esse identificador.'; end if;
    insert into sports.campanhas (nome, origem, meio, plataforma, utm_campaign, destino)
      values (v_nome, v_origem, v_meio, v_plat, v_utm, v_destino) returning id into novo;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'campanha_utm_criar', novo::text);
    return jsonb_build_object('id', novo);
  end if;

  if acao in ('arquivar', 'reativar') then
    update sports.campanhas set ativa = (acao = 'reativar') where id = nullif(dados->>'id', '')::bigint returning id into novo;
    if novo is null then raise exception 'Campanha não encontrada.'; end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'campanha_utm_' || acao, novo::text);
    return 'true'::jsonb;
  end if;

  if acao = 'integracoes' then
    select jsonb_build_object(
      'status', i.status, 'reportado', i.reported_at,
      'pixels', jsonb_build_object('meta', coalesce(s.meta_pixel, ''), 'tiktok', coalesce(s.tiktok_pixel, ''), 'ga4', coalesce(s.ga4, '')),
      'pixels_atualizados', s.updated_at)
    into r from sports.store_settings s cross join sports.integration_status i;
    return r;
  end if;

  if acao = 'salvar_pixels' then
    v_meta := nullif(regexp_replace(coalesce(dados->>'meta', ''), '\s', '', 'g'), '');
    v_tiktok := nullif(upper(regexp_replace(coalesce(dados->>'tiktok', ''), '\s', '', 'g')), '');
    v_ga4 := nullif(upper(regexp_replace(coalesce(dados->>'ga4', ''), '\s', '', 'g')), '');
    if v_meta is not null and v_meta !~ '^[0-9]{6,20}$' then raise exception 'ID do Pixel da Meta: só números (ex.: 123456789012345).'; end if;
    if v_tiktok is not null and v_tiktok !~ '^[A-Z0-9]{8,32}$' then raise exception 'ID do Pixel do TikTok: letras e números (ex.: C4ABCDEF12345678).'; end if;
    if v_ga4 is not null and v_ga4 !~ '^G-[A-Z0-9]{4,20}$' then raise exception 'ID do Google Analytics: começa com G- (ex.: G-ABC123XYZ).'; end if;
    update sports.store_settings set meta_pixel = v_meta, tiktok_pixel = v_tiktok, ga4 = v_ga4, updated_at = now(), updated_by = auth.uid() where singleton;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'pixels_salvar', null);
    return 'true'::jsonb;
  end if;

  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_marketing(text, jsonb) from public, anon;
grant execute on function public.sc_marketing(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

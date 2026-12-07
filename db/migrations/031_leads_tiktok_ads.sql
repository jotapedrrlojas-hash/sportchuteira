-- Leads da loja (cadastro sem login) e métricas reais do TikTok Ads no painel.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–030 (pode repetir sem efeito colateral).
-- Aditiva: não apaga produtos, pedidos, campanhas nem eventos existentes.
--
-- Regras:
-- * Leads: a loja grava quem deixou e-mail e/ou WhatsApp no formulário "Receba ofertas" (sem conta, com consentimento
--   LGPD obrigatório). Mesmo e-mail ou WhatsApp não duplica: atualiza a data e soma o número de cadastros.
--   A campanha (utm_*) vem do último clique em link de anúncio, como nos pedidos. Só o painel lê; a loja só grava.
-- * TikTok Ads: o servidor da loja busca o relatório oficial (Marketing API) com o token guardado na Vercel e grava
--   um resumo diário por campanha (gasto, impressões, cliques, conversões). Nenhum token fica no banco.
begin;

-- =============================================================== LEADS
create table if not exists sports.leads (
  id bigint generated always as identity primary key,
  nome text check (nome is null or length(nome) between 1 and 80),
  email text check (email is null or (length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  whatsapp text check (whatsapp is null or whatsapp ~ '^[0-9]{10,13}$'),
  origem text not null default 'site' check (origem ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(origem) <= 40),
  pagina text check (pagina is null or (pagina ~ '^/' and length(pagina) <= 300)),
  utm_source text check (utm_source is null or length(utm_source) <= 100),
  utm_medium text check (utm_medium is null or length(utm_medium) <= 100),
  utm_campaign text check (utm_campaign is null or length(utm_campaign) <= 100),
  consentimento_em timestamptz not null,
  status text not null default 'novo' check (status in ('novo', 'contatado', 'cliente', 'descartado')),
  cadastros integer not null default 1 check (cadastros >= 1),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (email is not null or whatsapp is not null)
);
create unique index if not exists leads_email_unico on sports.leads (email) where email is not null;
create unique index if not exists leads_whatsapp_unico on sports.leads (whatsapp) where whatsapp is not null;
create index if not exists leads_criado on sports.leads (criado_em desc);
create index if not exists leads_campanha on sports.leads (utm_campaign) where utm_campaign is not null;
alter table sports.leads enable row level security;
revoke all on sports.leads from public, anon, authenticated;

-- Grava (ou atualiza) um lead. Usada pelo servidor da loja; não é exposta ao navegador.
create or replace function sports.registrar_lead(p_nome text, p_email text, p_whatsapp text, p_origem text, p_pagina text,
  p_utm_source text, p_utm_medium text, p_utm_campaign text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if p_email is null and p_whatsapp is null then raise exception 'Informe e-mail ou WhatsApp.'; end if;
  select id into v_id from sports.leads
    where (p_email is not null and email = p_email) or (p_whatsapp is not null and whatsapp = p_whatsapp)
    order by id limit 1 for update;
  if v_id is null then
    insert into sports.leads (nome, email, whatsapp, origem, pagina, utm_source, utm_medium, utm_campaign, consentimento_em)
    values (p_nome, p_email, p_whatsapp, coalesce(p_origem, 'site'), p_pagina, p_utm_source, p_utm_medium, p_utm_campaign, now())
    returning id into v_id;
  else
    update sports.leads set
      nome = coalesce(p_nome, nome),
      -- Completa o contato que faltava sem trocar um já existente (nem colidir com outro lead).
      email = case when email is null and p_email is not null
        and not exists (select 1 from sports.leads o where o.email = p_email and o.id <> v_id) then p_email else email end,
      whatsapp = case when whatsapp is null and p_whatsapp is not null
        and not exists (select 1 from sports.leads o where o.whatsapp = p_whatsapp and o.id <> v_id) then p_whatsapp else whatsapp end,
      utm_source = coalesce(p_utm_source, utm_source), utm_medium = coalesce(p_utm_medium, utm_medium),
      utm_campaign = coalesce(p_utm_campaign, utm_campaign),
      consentimento_em = now(), cadastros = cadastros + 1, atualizado_em = now()
    where id = v_id;
  end if;
  return v_id;
end $$;
revoke all on function sports.registrar_lead(text, text, text, text, text, text, text, text) from public, anon, authenticated;

-- =============================================================== TIKTOK ADS (resumo diário por campanha)
create table if not exists sports.ads_campanhas_dia (
  plataforma text not null check (plataforma in ('tiktok')),
  campanha_id text not null check (campanha_id ~ '^[0-9]{1,30}$'),
  dia date not null,
  campanha_nome text check (campanha_nome is null or length(campanha_nome) <= 512),
  status text check (status is null or length(status) <= 60),
  gasto_centavos bigint not null default 0 check (gasto_centavos >= 0),
  impressoes bigint not null default 0 check (impressoes >= 0),
  cliques bigint not null default 0 check (cliques >= 0),
  conversoes bigint not null default 0 check (conversoes >= 0),
  compras bigint not null default 0 check (compras >= 0),
  atualizado_em timestamptz not null default now(),
  primary key (plataforma, campanha_id, dia)
);
create index if not exists ads_campanhas_dia_dia on sports.ads_campanhas_dia (plataforma, dia);
alter table sports.ads_campanhas_dia enable row level security;
revoke all on sports.ads_campanhas_dia from public, anon, authenticated;

-- Situação da última sincronização (escrita pelo servidor da loja; sem tokens).
create table if not exists sports.ads_sincronizacao (
  plataforma text primary key check (plataforma in ('tiktok')),
  ok boolean not null,
  mensagem text check (mensagem is null or length(mensagem) <= 300),
  moeda text check (moeda is null or moeda ~ '^[A-Z]{3}$'),
  campanhas integer,
  sincronizado_em timestamptz not null default now()
);
alter table sports.ads_sincronizacao enable row level security;
revoke all on sports.ads_sincronizacao from public, anon, authenticated;

-- Vínculo manual entre a campanha do painel (UTM) e a campanha do TikTok Ads, quando os nomes não batem.
alter table sports.campanhas add column if not exists ads_campanha_id text;
do $$ begin
  alter table sports.campanhas add constraint campanhas_ads_id_ck check (ads_campanha_id is null or ads_campanha_id ~ '^[0-9]{1,30}$');
exception when duplicate_object then null; end $$;

-- =============================================================== PAINEL: LEADS
create or replace function public.sc_leads(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  dias integer;
  inicio date;
  desde timestamptz;
  ate date;
  ate_ts timestamptz;
  busca text;
  filtro text;
  r jsonb;
  v_id bigint;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento') then raise insufficient_privilege; end if;

  if acao in ('resumo', 'listar') then
    -- Período: "dias" (últimos N dias até hoje) ou "inicio"/"fim" (datas, como no dashboard).
    if nullif(dados->>'inicio', '') is not null and nullif(dados->>'fim', '') is not null then
      inicio := (dados->>'inicio')::date; ate := least((dados->>'fim')::date, hoje);
      if ate < inicio or ate - inicio > 400 then raise exception 'Período inválido.'; end if;
      dias := ate - inicio + 1;
    else
      dias := coalesce(nullif(dados->>'dias', '')::integer, 30);
      if dias not between 1 and 400 then raise exception 'Período inválido.'; end if;
      ate := hoje; inicio := hoje - (dias - 1);
    end if;
    desde := inicio::timestamp at time zone 'America/Sao_Paulo';
    ate_ts := (ate + 1)::timestamp at time zone 'America/Sao_Paulo';
    select jsonb_build_object(
      'dias', dias, 'inicio', inicio, 'fim', ate,
      'total', (select count(*) from sports.leads),
      'periodo', (select count(*) from sports.leads where criado_em >= desde and criado_em < ate_ts),
      'hoje', (select count(*) from sports.leads where (criado_em at time zone 'America/Sao_Paulo')::date = hoje),
      'com_whatsapp', (select count(*) from sports.leads where criado_em >= desde and criado_em < ate_ts and whatsapp is not null),
      'com_email', (select count(*) from sports.leads where criado_em >= desde and criado_em < ate_ts and email is not null),
      'de_campanha', (select count(*) from sports.leads where criado_em >= desde and criado_em < ate_ts and utm_campaign is not null),
      'novos', (select count(*) from sports.leads where status = 'novo'),
      -- Leads que viraram compra: mesmo e-mail num pedido pago depois do cadastro.
      'compraram', (select count(distinct l.id) from sports.leads l
         join sports.customers c on l.email is not null and lower(c.email) = l.email
         join sports.orders o on o.customer_id = c.id and o.created_at >= l.criado_em
         join sports.payments p on p.order_id = o.id and p.status = 'paid'
         where l.criado_em >= desde and l.criado_em < ate_ts and criado_em < ate_ts),
      'visitantes', (select count(distinct (day, visitor)) from sports.funnel_events where day between inicio and ate and event = 'page_view'),
      'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', g.d::date, 'leads', coalesce(x.n, 0)) order by g.d)
         from generate_series(inicio, ate, interval '1 day') g(d)
         left join (select (criado_em at time zone 'America/Sao_Paulo')::date d, count(*)::int n from sports.leads
           where criado_em >= desde and criado_em < ate_ts group by 1) x on x.d = g.d::date), '[]'),
      'por_origem', coalesce((select jsonb_agg(jsonb_build_object('origem', origem, 'leads', n) order by n desc)
         from (select origem, count(*)::int n from sports.leads where criado_em >= desde and criado_em < ate_ts group by origem) t), '[]'),
      'por_campanha', coalesce((select jsonb_agg(jsonb_build_object('utm_campaign', utm_campaign, 'utm_source', utm_source, 'leads', n) order by n desc)
         from (select utm_campaign, min(utm_source) utm_source, count(*)::int n from sports.leads
           where criado_em >= desde and criado_em < ate_ts and utm_campaign is not null group by utm_campaign limit 50) t), '[]')
    ) into r;
    if acao = 'resumo' then return r; end if;

    busca := lower(btrim(coalesce(dados->>'busca', '')));
    filtro := nullif(dados->>'status', '');
    if filtro is not null and filtro not in ('novo', 'contatado', 'cliente', 'descartado') then raise exception 'Situação inválida.'; end if;
    return r || jsonb_build_object('leads', coalesce((select jsonb_agg(to_jsonb(t) order by t.criado_em desc) from (
      select l.id, l.nome, l.email, l.whatsapp, l.origem, l.pagina, l.utm_source, l.utm_medium, l.utm_campaign, l.status,
        l.cadastros, l.criado_em, l.atualizado_em
      from sports.leads l
      where (dados->>'todos' = 'true' or (l.criado_em >= desde and l.criado_em < ate_ts))
        and (filtro is null or l.status = filtro)
        and (busca = '' or position(busca in lower(coalesce(l.nome, '') || ' ' || coalesce(l.email, '') || ' ' || coalesce(l.whatsapp, '') || ' ' || coalesce(l.utm_campaign, ''))) > 0)
      order by l.criado_em desc limit 2000) t), '[]'));
  end if;

  if acao = 'status' then
    v_id := (dados->>'id')::bigint;
    if coalesce(dados->>'status', '') not in ('novo', 'contatado', 'cliente', 'descartado') then raise exception 'Situação inválida.'; end if;
    update sports.leads set status = dados->>'status', atualizado_em = now() where id = v_id;
    if not found then raise exception 'Lead não encontrado.'; end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'lead_status_' || (dados->>'status'), v_id::text);
    return 'true'::jsonb;
  end if;

  -- Pedido do titular (LGPD) ou cadastro indevido: apaga de vez. Só perfis de gestão.
  if acao = 'excluir' then
    if perfil not in ('superadmin', 'store_admin', 'gerente') then raise insufficient_privilege; end if;
    v_id := (dados->>'id')::bigint;
    delete from sports.leads where id = v_id;
    if not found then raise exception 'Lead não encontrado.'; end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'lead_excluir', v_id::text);
    return 'true'::jsonb;
  end if;

  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_leads(text, jsonb) from public, anon;
grant execute on function public.sc_leads(text, jsonb) to authenticated;

-- =============================================================== PAINEL: TIKTOK ADS
create or replace function public.sc_ads(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  dias integer;
  inicio date;
  desde timestamptz;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;

  if acao = 'tiktok' then
    dias := coalesce(nullif(dados->>'dias', '')::integer, 30);
    if dias not between 1 and 400 then raise exception 'Período inválido.'; end if;
    inicio := hoje - (dias - 1);
    desde := inicio::timestamp at time zone 'America/Sao_Paulo';
    with ads as (
      select campanha_id, (array_agg(campanha_nome order by dia desc))[1] nome, (array_agg(status order by dia desc))[1] status,
        sum(gasto_centavos)::bigint gasto, sum(impressoes)::bigint impressoes, sum(cliques)::bigint cliques,
        sum(conversoes)::bigint conversoes, sum(compras)::bigint compras
      from sports.ads_campanhas_dia where plataforma = 'tiktok' and dia >= inicio group by campanha_id
    ), vinc as (
      -- Campanha do painel: vínculo manual ou identificador igual ao nome da campanha no TikTok (minúsculas, sem acento, com hífens).
      select a.campanha_id, (select c.utm_campaign from sports.campanhas c
          where c.ads_campanha_id = a.campanha_id
             or (c.ads_campanha_id is null and c.utm_campaign = trim(both '-' from regexp_replace(translate(lower(coalesce(a.nome, '')), 'áàâãäåéèêëíìîïóòôõöúùûüçñ', 'aaaaaaeeeeiiiiooooouuuucn'), '[^a-z0-9]+', '-', 'g')))
          order by (c.ads_campanha_id = a.campanha_id) desc nulls last limit 1) utm_campaign
      from ads a
    ), pg as (
      select a.utm_campaign, count(*)::int n, sum(o.total_cents)::bigint receita
      from sports.orders o join sports.order_attribution a on a.order_id = o.id
      join lateral (select min(paid_at) paid_at from sports.payments where order_id = o.id and status = 'paid') p on p.paid_at >= desde
      group by a.utm_campaign
    ), vi as (
      select utm_campaign, count(distinct (day, visitor))::int n from sports.funnel_events
      where day >= inicio and utm_campaign is not null group by utm_campaign
    ), ld as (
      select utm_campaign, count(*)::int n from sports.leads where criado_em >= desde and utm_campaign is not null group by utm_campaign
    )
    select jsonb_build_object(
      'dias', dias, 'inicio', inicio,
      'sincronizacao', (select to_jsonb(s) - 'plataforma' from sports.ads_sincronizacao s where plataforma = 'tiktok'),
      'campanhas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', a.campanha_id, 'nome', a.nome, 'status', a.status, 'gasto_centavos', a.gasto, 'impressoes', a.impressoes,
          'cliques', a.cliques, 'conversoes', a.conversoes, 'compras_tiktok', a.compras, 'utm_campaign', v.utm_campaign,
          'visitas', coalesce(vi.n, 0), 'leads', coalesce(ld.n, 0), 'pagos', coalesce(pg.n, 0), 'receita_centavos', coalesce(pg.receita, 0))
          order by a.gasto desc)
        from ads a join vinc v using (campanha_id)
        left join pg on pg.utm_campaign = v.utm_campaign left join vi on vi.utm_campaign = v.utm_campaign
        left join ld on ld.utm_campaign = v.utm_campaign), '[]'),
      'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', dia, 'gasto_centavos', g, 'cliques', c) order by dia)
        from (select dia, sum(gasto_centavos)::bigint g, sum(cliques)::bigint c from sports.ads_campanhas_dia
          where plataforma = 'tiktok' and dia >= inicio group by dia) t), '[]'),
      'painel', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.nome, 'utm_campaign', c.utm_campaign, 'ads_campanha_id', c.ads_campanha_id) order by c.nome)
        from sports.campanhas c where c.plataforma = 'tiktok' and c.utm_campaign is not null), '[]')
    ) into r;
    return r;
  end if;

  if acao = 'vincular' then
    if coalesce(dados->>'ads_campanha_id', '') !~ '^[0-9]{1,30}$' then raise exception 'Campanha do TikTok inválida.'; end if;
    update sports.campanhas set ads_campanha_id = null where ads_campanha_id = dados->>'ads_campanha_id';
    if nullif(dados->>'id', '') is not null then
      update sports.campanhas set ads_campanha_id = dados->>'ads_campanha_id' where id = (dados->>'id')::bigint;
      if not found then raise exception 'Campanha não encontrada.'; end if;
    end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'ads_vincular', dados->>'ads_campanha_id');
    return 'true'::jsonb;
  end if;

  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_ads(text, jsonb) from public, anon;
grant execute on function public.sc_ads(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

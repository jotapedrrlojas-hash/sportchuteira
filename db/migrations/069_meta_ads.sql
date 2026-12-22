begin;
create table if not exists sports.meta_campanhas_dia (
  plataforma text not null check (plataforma='meta'),
  conta text not null, campanha_id text not null, dia date not null,
  campanha_nome text not null, moeda text not null, fuso text not null,
  gasto numeric not null, impressoes bigint not null, cliques bigint not null, compras bigint not null,
  primary key(plataforma, conta, campanha_id, dia)
);
create index if not exists meta_dia on sports.meta_campanhas_dia(dia);
create index if not exists meta_campanha_conta on sports.meta_campanhas_dia(campanha_id,conta);
create table if not exists sports.meta_sync (
  conta text primary key check (conta ~ '^[0-9]{1,30}$'),
  nome text, moeda text, fuso text, status_meta integer, ultimo_sucesso timestamptz,
  sincronizado_em timestamptz not null default now(), ok boolean not null, mensagem text not null
);
alter table sports.meta_sync enable row level security;
alter table sports.meta_campanhas_dia enable row level security;
revoke all on sports.meta_sync, sports.meta_campanhas_dia from public, anon, authenticated;

-- Identidade informada no lançamento. Não inferir IDs de nomes ou UTMs legadas.
alter table sports.ads_gastos_manuais
  add column if not exists meta_conta_id text check (meta_conta_id ~ '^[0-9]{1,30}$'),
  add column if not exists meta_campanha_id text check (meta_campanha_id ~ '^[0-9]{1,30}$');

-- Mesma função interna da 050, mantendo a autorização de sc_trafego.
create or replace function sports.trafego_por_conta(inicio date, fim date, origem text, filtro_conta text, contas_ativas text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c sports.ads_config;
  desde timestamptz := inicio::timestamp at time zone 'America/Sao_Paulo';
  ate_ts timestamptz := (fim + 1)::timestamp at time zone 'America/Sao_Paulo';
  r jsonb;
begin
  select * into c from sports.ads_config where singleton;
  if not found then c := row(true, 0, 0, 0, null, null, 0, 30, null, null, null, now(), null)::sports.ads_config; end if;

  with
  anuncios as (
    select d.campanha_id, max(d.campanha_nome) campanha_nome, max(d.conjunto_id) conjunto_id, max(d.conjunto_nome) conjunto_nome,
           d.anuncio_id, max(d.anuncio_nome) anuncio_nome, max(d.status) status, sum(d.gasto_centavos)::bigint gasto,
           sum(d.impressoes)::bigint impressoes, sum(d.cliques)::bigint cliques, sum(d.compras)::bigint compras_plataforma
    from sports.ads_anuncios_dia d where d.plataforma = 'tiktok' and d.dia between inicio and fim
    group by d.campanha_id, d.anuncio_id),
  -- Campanhas que só têm o resumo por campanha (antes da sincronização por anúncio).
  so_campanha as (
    select d.campanha_id, max(d.campanha_nome) campanha_nome, null::text conjunto_id, null::text conjunto_nome, null::text anuncio_id,
           null::text anuncio_nome, max(d.status) status, sum(d.gasto_centavos)::bigint gasto, sum(d.impressoes)::bigint impressoes,
           sum(d.cliques)::bigint cliques, sum(d.compras)::bigint compras_plataforma
    from sports.ads_campanhas_dia d where d.plataforma = 'tiktok' and d.dia between inicio and fim
      and not exists (select 1 from anuncios a where a.campanha_id = d.campanha_id)
    group by d.campanha_id),
  meta as (
    select d.*
    from sports.meta_campanhas_dia d
    where origem in ('meta','todas') and d.dia between inicio and fim
      and (filtro_conta is null or d.conta=filtro_conta)
      and (contas_ativas is null or d.conta=any(contas_ativas))),
  -- A unicidade é global, antes dos filtros de conta, moeda e data.
  identidades as (
    select h.campanha_id, min(h.conta) conta, min(h.moeda) moeda, min(h.fuso) fuso
    from sports.meta_campanhas_dia h
    where h.campanha_id in (select campanha_id from meta)
    group by h.campanha_id
    having count(distinct (h.conta,h.moeda,h.fuso))=1),
  resumo_meta as (
    select conta, moeda, fuso, campanha_id, (array_agg(campanha_nome order by dia desc))[1] campanha,
      round(sum(gasto)*100)::bigint gasto, sum(impressoes) impressoes, sum(cliques) cliques, sum(compras) compras
    from meta group by conta,moeda,fuso,campanha_id),
  linhas as (
    select 'tiktok' plataforma, null::text conta, a.* from anuncios a where origem in ('tiktok','todas')
    union all select 'tiktok', null::text, a.* from so_campanha a where origem in ('tiktok','todas')
    union all
    select 'meta', m.conta, m.campanha_id, m.campanha, null,null,null,null,null,
      m.gasto, m.impressoes, m.cliques, m.compras
    from resumo_meta m where moeda='BRL' and fuso='America/Sao_Paulo'),

  -- Anúncios conhecidos (inclui dias antes do período: o clique pode ter sido antes).
  catalogo as (
    select distinct on (d.anuncio_id) d.anuncio_id, d.anuncio_nome, d.conjunto_nome, d.campanha_id
    from sports.ads_anuncios_dia d where d.plataforma = 'tiktok' and d.dia >= inicio - 60 order by d.anuncio_id, d.dia desc),
  pedidos as (
    select o.id, o.total_cents::bigint total, a.utm_source, a.utm_campaign,
      case when o.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered') then
             case when a.utm_source='meta' and not pagamento.confirmado then 'pendente' else 'aprovada' end
           when o.status = 'awaiting_payment' then 'pendente' when o.status = 'cancelled' then 'recusada' else 'reembolsada' end situacao,
      mi.conta, coalesce(mi.moeda='BRL' and mi.fuso='America/Sao_Paulo',true) grupo_loja,
      ad.anuncio_id, case when a.utm_source='meta' then
        case when pagamento.confirmado then mi.campanha_id end
        else coalesce(ad.campanha_id, cp.campanha_id) end campanha_id, custo.produtos, custo.incompleto,
      (o.total_cents * (case pg.metodo when 'cartao' then c.taxa_cartao_bp else c.taxa_pix_bp end) / 10000)
        + (o.total_cents * c.imposto_bp / 10000) + coalesce(c.frete_custo_cents, o.shipping_cents) despesas
    from sports.orders o
    join sports.order_attribution a on a.order_id = o.id
    left join identidades mi on a.utm_source='meta' and mi.campanha_id=a.utm_campaign
    cross join lateral (
      select exists (select 1 from sports.payments pay
                     where pay.order_id=o.id and pay.status='paid') confirmado
    ) pagamento
    left join lateral (
      select k.anuncio_id, k.campanha_id from catalogo k
      where (a.ad_id is not null and k.anuncio_id = a.ad_id)
         or (a.ad_id is null and a.utm_source = 'tiktok' and lower(k.anuncio_nome) = lower(a.utm_content)
             and (a.utm_term is null or lower(coalesce(k.conjunto_nome, '')) = lower(a.utm_term)))
      order by (k.anuncio_id = a.ad_id) desc limit 1) ad on a.utm_source <> 'meta'
    left join lateral (
      select coalesce(x.ads_campanha_id, y.campanha_id) campanha_id
      from (select 1) z
      left join sports.campanhas x on x.utm_campaign = a.utm_campaign and x.ads_campanha_id is not null
      left join lateral (select d.campanha_id from sports.ads_campanhas_dia d where d.plataforma = 'tiktok'
                         and lower(d.campanha_nome) = lower(a.utm_campaign) limit 1) y on true
      where a.utm_source = 'tiktok' limit 1) cp on true
    left join lateral (
      select coalesce(sum(i.quantity * coalesce(v.cost_cents, i.unit_price_cents * c.custo_padrao_bp / 10000)), 0)::bigint produtos,
             bool_or(v.cost_cents is null and c.custo_padrao_bp is null) incompleto
      from sports.order_items i join sports.variants v on v.id = i.variant_id where i.order_id = o.id) custo on true
    left join lateral (
      select sports.payment_method(p) metodo from sports.payments p where p.order_id = o.id
      order by (p.status in ('paid', 'refunded')) desc, p.created_at desc limit 1) pg on true
    where o.created_at >= coalesce(inicio::timestamp at time zone mi.fuso, desde)
      and o.created_at < coalesce((fim + 1)::timestamp at time zone mi.fuso, ate_ts)
      and (filtro_conta is null or mi.conta=filtro_conta)
      and (a.utm_source <> 'meta' or contas_ativas is null or mi.conta is not null or not exists (
        select 1 from sports.meta_campanhas_dia h where h.campanha_id=a.utm_campaign
        and not (h.conta=any(contas_ativas))))
      and (origem = 'todas' or a.utm_source = origem)
      and (a.clicked_at is null or o.created_at <= a.clicked_at + make_interval(days => c.janela_dias))),
  vendas as (
    select p.*, case when p.situacao = 'aprovada' then p.total - p.produtos - p.despesas else 0 end lucro_bruto from pedidos p),
  conciliacao as (
    select g.*,
      case
        when g.plataforma <> 'meta' then 'incluir'
        when filtro_conta is not null and g.meta_conta_id is null then 'revisar'
        when exists (
          select 1 from meta m where m.dia=g.dia and m.conta=g.meta_conta_id
            and m.campanha_id=g.meta_campanha_id and m.moeda='BRL'
        ) then 'duplicado'
        when exists (
          select 1 from meta m where m.dia=g.dia
            and (g.meta_conta_id is null or g.meta_conta_id=m.conta)
            and (g.meta_campanha_id is null or g.meta_campanha_id=m.campanha_id)
        ) then 'revisar'
        else 'incluir'
      end decisao
    from sports.ads_gastos_manuais g
    where g.dia between inicio and fim and (origem = 'todas' or g.plataforma = origem)
      and (contas_ativas is null or g.meta_conta_id is null or g.meta_conta_id=any(contas_ativas))
      and (filtro_conta is null or g.meta_conta_id=filtro_conta or (g.meta_conta_id is null and exists (
        select 1 from meta m where m.dia=g.dia and (g.meta_campanha_id is null or g.meta_campanha_id=m.campanha_id))))),
  revisar as (
    select id, dia, campanha, valor_cents from conciliacao where decisao='revisar'),
  manuais as (
    select g.plataforma, g.campanha, sum(g.valor_cents)::bigint gasto
    from conciliacao g where g.decisao='incluir'
    group by g.plataforma, g.campanha)
  select jsonb_build_object(
    'inicio', inicio, 'fim', fim, 'origem', origem,
    'contas_meta', coalesce((select jsonb_agg(ms order by ms.nome,ms.conta) from sports.meta_sync ms
                              where origem in ('meta','todas')), '[]'),
    'gasto_revisao', (select coalesce(sum(valor_cents),0) from revisar),
    'total_incompleto', exists(select 1 from revisar),
    'gasto_duplicado', (select coalesce(sum(valor_cents),0) from conciliacao where decisao='duplicado'),
    'revisar', (select jsonb_agg(rm) from revisar rm),
    'outros_grupos', coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object(
        'plataforma','meta','compras_plataforma',m.compras,'aprovadas',v.aprovadas,
        'receita',v.receita,'lucro_bruto',v.lucro_bruto) order by m.moeda,m.fuso,m.conta,m.campanha_id)
      from resumo_meta m cross join lateral (
        select count(*) aprovadas, coalesce(sum(p.total),0) receita, coalesce(sum(p.lucro_bruto),0) lucro_bruto
        from vendas p where p.conta=m.conta and p.campanha_id=m.campanha_id and p.situacao='aprovada') v
      where m.moeda <> 'BRL' or m.fuso <> 'America/Sao_Paulo'), '[]'),
    'linhas', coalesce((select jsonb_agg(jsonb_build_object(
        'plataforma', l.plataforma, 'conta', l.conta, 'campanha_id', l.campanha_id, 'campanha', l.campanha_nome, 'conjunto_id', l.conjunto_id, 'conjunto', l.conjunto_nome,
        'anuncio_id', l.anuncio_id, 'anuncio', l.anuncio_nome, 'status', l.status, 'gasto', l.gasto, 'impressoes', l.impressoes,
        'cliques', l.cliques, 'compras_plataforma', l.compras_plataforma,
        'aprovadas', s.aprovadas, 'receita', s.receita, 'lucro_bruto', s.lucro_bruto, 'pendentes', s.pendentes,
        'recusadas', s.recusadas, 'reembolsadas', s.reembolsadas) order by l.gasto desc)
      from linhas l
      cross join lateral (
        select count(*) filter (where v.situacao = 'aprovada') aprovadas,
               coalesce(sum(v.total) filter (where v.situacao = 'aprovada'), 0) receita,
               coalesce(sum(v.lucro_bruto), 0) lucro_bruto,
               count(*) filter (where v.situacao = 'pendente') pendentes,
               count(*) filter (where v.situacao = 'recusada') recusadas,
               count(*) filter (where v.situacao = 'reembolsada') reembolsadas
        from vendas v where v.utm_source=l.plataforma and v.conta is not distinct from l.conta and ((l.anuncio_id is not null and v.anuncio_id = l.anuncio_id)
                         or (l.anuncio_id is null and v.anuncio_id is null and v.campanha_id = l.campanha_id))) s), '[]'),
    'manuais', coalesce((select jsonb_agg(jsonb_build_object('plataforma', m.plataforma, 'campanha', m.campanha, 'gasto', m.gasto,
        'aprovadas', s.aprovadas, 'receita', s.receita, 'lucro_bruto', s.lucro_bruto) order by m.gasto desc)
      from manuais m cross join lateral (
        select count(*) filter (where v.situacao = 'aprovada') aprovadas, coalesce(sum(v.total) filter (where v.situacao = 'aprovada'), 0) receita,
               coalesce(sum(v.lucro_bruto), 0) lucro_bruto
        from vendas v where m.plataforma <> 'meta' and v.utm_source = m.plataforma and v.utm_campaign = m.campanha) s), '[]'),
    'nao_identificados', coalesce((select jsonb_agg(jsonb_build_object('origem', x.utm_source, 'campanha', x.utm_campaign, 'aprovadas', x.aprovadas,
        'receita', x.receita, 'lucro_bruto', x.lucro_bruto) order by x.receita desc)
      from (select v.utm_source, v.utm_campaign, count(*) filter (where v.situacao = 'aprovada') aprovadas,
                   coalesce(sum(v.total) filter (where v.situacao = 'aprovada'), 0) receita, coalesce(sum(v.lucro_bruto), 0) lucro_bruto
            from vendas v where v.grupo_loja and v.anuncio_id is null and v.campanha_id is null
              and not exists (select 1 from manuais m where m.plataforma <> 'meta' and m.plataforma = v.utm_source and m.campanha = v.utm_campaign)
            group by v.utm_source, v.utm_campaign) x), '[]'),
    'situacoes', (select jsonb_build_object(
        'aprovadas', count(*) filter (where situacao = 'aprovada'), 'aprovadas_valor', coalesce(sum(total) filter (where situacao = 'aprovada'), 0),
        'pendentes', count(*) filter (where situacao = 'pendente'), 'pendentes_valor', coalesce(sum(total) filter (where situacao = 'pendente'), 0),
        'recusadas', count(*) filter (where situacao = 'recusada'), 'recusadas_valor', coalesce(sum(total) filter (where situacao = 'recusada'), 0),
        'reembolsadas', count(*) filter (where situacao = 'reembolsada'), 'reembolsadas_valor', coalesce(sum(total) filter (where situacao = 'reembolsada'), 0),
        'lucro_bruto', coalesce(sum(lucro_bruto), 0),
        'custo_incompleto', count(*) filter (where situacao = 'aprovada' and incompleto)) from vendas where grupo_loja),
    'gasto_anuncios', (select coalesce(sum(gasto), 0) from linhas),
    'gasto_manual', (select coalesce(sum(gasto), 0) from manuais),
    'custo_fixo', case when filtro_conta is null then c.custo_fixo_mes_cents * (fim - inicio + 1) / 30 else 0 end,
    'janela_dias', c.janela_dias
  ) into r;
  return r;
end $$;

revoke all on function sports.trafego_por_conta(date,date,text,text,text[]) from public,anon,authenticated;

-- Preserva a assinatura usada pelos alertas do TikTok.
create or replace function sports.trafego_dados(inicio date, fim date, origem text default 'tiktok')
returns jsonb language sql stable security definer set search_path = '' as $$
  select sports.trafego_por_conta(inicio,fim,origem,null,null)
$$;

-- RPC da 050 com os dois identificadores opcionais em salvar_gasto. Preserva os grants.
create or replace function public.sc_trafego(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  inicio date;
  fim date;
  origem text;
  editor boolean;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  editor := perfil in ('superadmin', 'store_admin', 'gerente');

  if acao = 'painel' then
    inicio := coalesce(nullif(dados->>'inicio', '')::date, hoje - 6);
    fim := least(coalesce(nullif(dados->>'fim', '')::date, hoje), hoje);
    if fim < inicio or fim - inicio > 92 then raise exception 'Período inválido (até 93 dias).'; end if;
    origem := coalesce(nullif(dados->>'origem', ''), 'tiktok');
    if origem !~ '^[a-z0-9_-]{1,40}$' then raise exception 'Origem inválida.'; end if;
    if nullif(dados->>'conta','') is not null and (origem <> 'meta' or dados->>'conta' !~ '^[0-9]{1,30}$') then
      raise exception 'Conta Meta inválida.';
    end if;
    return sports.trafego_por_conta(inicio, fim, origem, nullif(dados->>'conta',''),
      case when origem in ('meta','todas') and jsonb_typeof(dados->'contas')='array'
           then array(select jsonb_array_elements_text(dados->'contas')) end) || jsonb_build_object(
      'sincronizacao', (select to_jsonb(s) - 'plataforma' from sports.ads_sincronizacao s where s.plataforma = 'tiktok'),
      'editor', editor,
      'origens', (select coalesce(jsonb_agg(distinct a.utm_source), '[]') from sports.order_attribution a where a.created_at >= now() - interval '120 days'));

  elsif acao = 'config' then
    return (select to_jsonb(c) - 'singleton' from sports.ads_config c where singleton);

  elsif acao = 'salvar_config' then
    if not editor then raise insufficient_privilege; end if;
    update sports.ads_config set
      taxa_pix_bp = coalesce((dados->>'taxa_pix_bp')::integer, 0),
      taxa_cartao_bp = coalesce((dados->>'taxa_cartao_bp')::integer, 0),
      imposto_bp = coalesce((dados->>'imposto_bp')::integer, 0),
      frete_custo_cents = nullif(dados->>'frete_custo_cents', '')::integer,
      custo_padrao_bp = nullif(dados->>'custo_padrao_bp', '')::integer,
      custo_fixo_mes_cents = coalesce((dados->>'custo_fixo_mes_cents')::bigint, 0),
      janela_dias = coalesce((dados->>'janela_dias')::integer, 30),
      alerta_roas_min = nullif(dados->>'alerta_roas_min', '')::numeric,
      alerta_cpa_max_cents = nullif(dados->>'alerta_cpa_max_cents', '')::integer,
      alerta_gasto_sem_venda_cents = nullif(dados->>'alerta_gasto_sem_venda_cents', '')::integer,
      atualizado_em = now(), atualizado_por = auth.uid()
    where singleton returning to_jsonb(ads_config) - 'singleton' into r;
    insert into sports.admin_audit (actor_id, action, depois) values (auth.uid(), 'trafego.config', r - 'atualizado_em' - 'atualizado_por');
    return r;

  elsif acao = 'gastos' then
    inicio := coalesce(nullif(dados->>'inicio', '')::date, hoje - 30);
    fim := coalesce(nullif(dados->>'fim', '')::date, hoje);
    return coalesce((select jsonb_agg(to_jsonb(g) - 'criado_por' order by g.dia desc, g.id desc)
      from sports.ads_gastos_manuais g where g.dia between inicio and fim), '[]');

  elsif acao = 'salvar_gasto' then
    if not editor then raise insufficient_privilege; end if;
    if nullif(dados->>'dia', '')::date > hoje then raise exception 'A data não pode ser no futuro.'; end if;
    insert into sports.ads_gastos_manuais (plataforma, campanha, dia, valor_cents, descricao, criado_por, meta_conta_id, meta_campanha_id)
    values (dados->>'plataforma', lower(trim(dados->>'campanha')), (dados->>'dia')::date, (dados->>'valor_cents')::bigint,
            nullif(trim(dados->>'descricao'), ''), auth.uid(),
            case when dados->>'plataforma'='meta' then nullif(trim(dados->>'meta_conta_id'),'') end,
            case when dados->>'plataforma'='meta' then nullif(trim(dados->>'meta_campanha_id'),'') end)
    returning to_jsonb(ads_gastos_manuais) - 'criado_por' into r;
    insert into sports.admin_audit (actor_id, action, entity_id, depois) values (auth.uid(), 'trafego.gasto', r->>'id', r);
    return r;

  elsif acao = 'apagar_gasto' then
    if not editor then raise insufficient_privilege; end if;
    delete from sports.ads_gastos_manuais where id = (dados->>'id')::bigint returning to_jsonb(ads_gastos_manuais) - 'criado_por' into r;
    if r is null then raise exception 'Gasto não encontrado.'; end if;
    insert into sports.admin_audit (actor_id, action, entity_id, antes) values (auth.uid(), 'trafego.gasto_apagado', r->>'id', r);
    return r;

  elsif acao = 'custos' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.name, 'preco_min', x.preco_min, 'preco_max', x.preco_max,
        'custo_min', x.custo_min, 'custo_max', x.custo_max, 'sem_custo', x.sem_custo, 'variacoes', x.n) order by x.sem_custo desc, p.name)
      from sports.products p
      join lateral (select min(coalesce(v.sale_price_cents, v.price_cents)) preco_min, max(coalesce(v.sale_price_cents, v.price_cents)) preco_max,
                           min(v.cost_cents) custo_min, max(v.cost_cents) custo_max, count(*) filter (where v.cost_cents is null) sem_custo, count(*) n
                    from sports.variants v where v.product_id = p.id and v.active) x on x.n > 0), '[]');

  elsif acao = 'salvar_custo' then
    if not editor then raise insufficient_privilege; end if;
    update sports.variants set cost_cents = nullif(dados->>'custo_cents', '')::integer
    where product_id = (dados->>'produto')::uuid;
    if not found then raise exception 'Produto não encontrado.'; end if;
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'Ação inválida.';
end $$;
commit;

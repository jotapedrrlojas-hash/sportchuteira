-- Pop-up "Ganhe 15% OFF" (WhatsApp) e painel "Leads WhatsApp".
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 031 (pode repetir sem efeito colateral).
-- Aditiva: não apaga leads, cupons, pedidos nem campanhas.
--
-- * sports.leads ganha a primeira visita (utm_content, utm_term, ttclid), o navegador (user agent) e a data do pop-up.
-- * sports.registrar_lead_whatsapp grava o WhatsApp do pop-up: mesmo número não duplica (soma "cadastros");
--   a campanha guardada é a da PRIMEIRA visita (só preenche o que estava vazio).
-- * Cupom BEMVINDO15: 15% em produtos, a partir de R$ 100,00. Se já existir um cupom com esse código (criado no
--   painel), ele é mantido como está: valor, validade e limite de usos continuam sendo os do painel.
-- * public.sc_leads_whatsapp: lista para o painel, com "já comprou?" (pedido pago com o mesmo celular).
begin;

alter table sports.leads add column if not exists utm_content text;
alter table sports.leads add column if not exists utm_term text;
alter table sports.leads add column if not exists ttclid text;
alter table sports.leads add column if not exists user_agent text;
alter table sports.leads add column if not exists popup_em timestamptz;
do $$ begin
  alter table sports.leads add constraint leads_popup_campos_ck check (
    (utm_content is null or length(utm_content) <= 100) and (utm_term is null or length(utm_term) <= 100)
    and (ttclid is null or ttclid ~ '^[A-Za-z0-9._-]{1,200}$') and (user_agent is null or length(user_agent) <= 300));
exception when duplicate_object then null; end $$;
create index if not exists leads_whatsapp_recentes on sports.leads (criado_em desc) where whatsapp is not null;

create or replace function sports.registrar_lead_whatsapp(p_whatsapp text, p_pagina text, p_utm_source text, p_utm_medium text,
  p_utm_campaign text, p_utm_content text, p_utm_term text, p_ttclid text, p_user_agent text)
returns table(id bigint, novo boolean) language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if p_whatsapp is null or p_whatsapp !~ '^55[1-9][0-9]9?[0-9]{8}$' then raise exception 'WhatsApp inválido.'; end if;
  select l.id into v_id from sports.leads l where l.whatsapp = p_whatsapp for update;
  if v_id is null then
    insert into sports.leads (whatsapp, origem, pagina, utm_source, utm_medium, utm_campaign, utm_content, utm_term, ttclid,
      user_agent, consentimento_em, popup_em)
    values (p_whatsapp, 'popup', p_pagina, p_utm_source, p_utm_medium, p_utm_campaign, p_utm_content, p_utm_term, p_ttclid,
      p_user_agent, now(), now())
    returning leads.id into v_id;
    return query select v_id, true;
    return;
  end if;
  update sports.leads l set
    utm_source = coalesce(l.utm_source, p_utm_source), utm_medium = coalesce(l.utm_medium, p_utm_medium),
    utm_campaign = coalesce(l.utm_campaign, p_utm_campaign), utm_content = coalesce(l.utm_content, p_utm_content),
    utm_term = coalesce(l.utm_term, p_utm_term), ttclid = coalesce(l.ttclid, p_ttclid),
    pagina = coalesce(l.pagina, p_pagina), user_agent = coalesce(p_user_agent, l.user_agent),
    popup_em = coalesce(l.popup_em, now()), consentimento_em = now(), cadastros = l.cadastros + 1, atualizado_em = now()
  where l.id = v_id;
  return query select v_id, false;
end $$;
revoke all on function sports.registrar_lead_whatsapp(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;

-- Cupom de boas-vindas do pop-up (não altera um BEMVINDO15 já criado no painel).
insert into sports.coupons (code, kind, value, min_subtotal_cents, active)
values ('BEMVINDO15', 'percent', 15, 10000, true)
on conflict (code) do nothing;

-- =============================================================== PAINEL: LEADS WHATSAPP
create or replace function public.sc_leads_whatsapp(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  filtro text := coalesce(nullif(dados->>'filtro', ''), 'todos');
  busca text := regexp_replace(coalesce(dados->>'busca', ''), '[^0-9]', '', 'g');
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento') then raise insufficient_privilege; end if;
  if acao <> 'listar' then raise exception 'Ação inválida.'; end if;
  if filtro not in ('todos', 'nao_compraram', 'compraram') then raise exception 'Filtro inválido.'; end if;

  return (with base as (
    select l.id, l.whatsapp, l.origem, l.pagina, l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term,
      l.ttclid, l.status, l.cadastros, l.criado_em, l.popup_em,
      -- Pedido pago com o mesmo celular (o checkout grava DDD + número, sem o 55).
      exists (select 1 from sports.order_private_details d
        join sports.payments p on p.order_id = d.order_id and p.status = 'paid'
        where regexp_replace(d.buyer_phone, '[^0-9]', '', 'g') in (l.whatsapp, substr(l.whatsapp, 3))) as comprou
    from sports.leads l
    where l.whatsapp is not null
      and (busca = '' or position(busca in l.whatsapp) > 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'compraram', (select count(*) from base where comprou),
    'popup', (select count(*) from base where origem = 'popup' or popup_em is not null),
    'leads', coalesce((select jsonb_agg(to_jsonb(b) order by b.criado_em desc) from (
      select * from base
      where filtro = 'todos' or (filtro = 'nao_compraram' and not comprou) or (filtro = 'compraram' and comprou)
      order by criado_em desc limit 2000) b), '[]')));
end $$;
revoke all on function public.sc_leads_whatsapp(text, jsonb) from public, anon;
grant execute on function public.sc_leads_whatsapp(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

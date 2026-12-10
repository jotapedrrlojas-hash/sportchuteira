-- Leads: importar em massa os contatos de um formulário (Google Forms, Instagram, planilha) para chamar no WhatsApp.
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 031 e da 032 (pode repetir sem efeito colateral).
-- Aditiva: não apaga nem troca leads existentes.
--
-- Regras (public.sc_leads_importar):
-- * Até 2.000 contatos por vez. Cada um precisa de WhatsApp (55 + DDD + número) ou e-mail válido.
-- * Mesmo WhatsApp ou e-mail de um lead que já existe: não duplica; só completa nome, e-mail ou WhatsApp que faltavam.
-- * Só importa com a confirmação de que as pessoas autorizaram o contato (LGPD); a data do consentimento é a da importação.
-- * Situação inicial "Novo" e a origem escolhida no painel (ex.: "formulario", "instagram").
begin;

create or replace function public.sc_leads_importar(dados jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  v_origem text := lower(btrim(coalesce(dados->>'origem', '')));
  c jsonb;
  v_nome text;
  v_email text;
  v_whats text;
  v_id bigint;
  novos integer := 0;
  atualizados integer := 0;
  ignorados integer := 0;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento') then raise insufficient_privilege; end if;
  if coalesce((dados->>'consentimento')::boolean, false) is not true then
    raise exception 'Confirme que esses contatos autorizaram receber mensagens.';
  end if;
  if v_origem = '' then v_origem := 'importado'; end if;
  if v_origem !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(v_origem) > 40 then raise exception 'Origem inválida.'; end if;
  if jsonb_typeof(dados->'contatos') is distinct from 'array' or jsonb_array_length(dados->'contatos') = 0 then
    raise exception 'Nenhum contato para importar.';
  end if;
  if jsonb_array_length(dados->'contatos') > 2000 then raise exception 'Importe até 2.000 contatos por vez.'; end if;

  for c in select * from jsonb_array_elements(dados->'contatos') loop
    v_nome := nullif(left(btrim(regexp_replace(coalesce(c->>'nome', ''), '\s+', ' ', 'g')), 80), '');
    v_email := nullif(lower(btrim(coalesce(c->>'email', ''))), '');
    if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then v_email := null; end if;
    v_whats := regexp_replace(coalesce(c->>'whatsapp', ''), '[^0-9]', '', 'g');
    if v_whats !~ '^55[1-9][0-9]9?[0-9]{8}$' then v_whats := null; end if;
    if v_email is null and v_whats is null then ignorados := ignorados + 1; continue; end if;

    select l.id into v_id from sports.leads l
      where (v_whats is not null and l.whatsapp = v_whats) or (v_email is not null and l.email = v_email)
      order by (l.whatsapp = v_whats) desc nulls last, l.id limit 1 for update;
    if v_id is null then
      insert into sports.leads (nome, email, whatsapp, origem, consentimento_em)
      values (v_nome, v_email, v_whats, v_origem, now());
      novos := novos + 1;
    else
      update sports.leads l set
        nome = coalesce(l.nome, v_nome),
        email = case when l.email is null and v_email is not null
          and not exists (select 1 from sports.leads o where o.email = v_email and o.id <> v_id) then v_email else l.email end,
        whatsapp = case when l.whatsapp is null and v_whats is not null
          and not exists (select 1 from sports.leads o where o.whatsapp = v_whats and o.id <> v_id) then v_whats else l.whatsapp end,
        atualizado_em = now()
      where l.id = v_id;
      atualizados := atualizados + 1;
    end if;
  end loop;

  insert into sports.admin_audit (actor_id, action, entity_id)
  values (auth.uid(), 'leads_importar', v_origem || ':' || novos || '+' || atualizados);
  return jsonb_build_object('novos', novos, 'atualizados', atualizados, 'ignorados', ignorados);
end $$;
revoke all on function public.sc_leads_importar(jsonb) from public, anon;
grant execute on function public.sc_leads_importar(jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

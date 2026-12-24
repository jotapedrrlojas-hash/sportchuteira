-- Fase 10: libera a página /sobre (parte `about_page`) como parte publicável sozinha em sc_home.
-- Rodar uma vez no SQL Editor do Supabase, depois da 069 (pode repetir sem efeito colateral).
-- Reversível: db/reverter/071_sobre_publicavel_down.sql. Não apaga nem muda dados.
--
-- Igual à sc_home da 067, com "publicar_parte" aceitando { partes: ['about_page'] } além de ['offer_page', 'checkout']:
-- publica só o conteúdo da /sobre (título, subtítulo, texto, imagens e botões), sem levar junto o rascunho da
-- página inicial, dos banners, da /oferta ou do checkout. O painel funciona antes desta migração: sem ela,
-- "Publicar página Sobre" cai para "Publicar tudo".
begin;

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
  elsif acao = 'publicar_parte' then
    -- Publica só as partes pedidas (a /oferta, o checkout ou a /sobre). O resto do rascunho continua esperando.
    if jsonb_typeof(dados->'partes') is distinct from 'array' or jsonb_array_length(dados->'partes') = 0
       or exists (select 1 from jsonb_array_elements_text(dados->'partes') k where k not in ('offer_page', 'checkout', 'about_page')) then
      raise exception 'Parte inválida.';
    end if;
    update sports.home_settings set
      published = (coalesce(published, '{}') - array(select jsonb_array_elements_text(dados->'partes')))
                  || coalesce((select jsonb_object_agg(k, draft->k) from jsonb_array_elements_text(dados->'partes') k where coalesce(draft, '{}') ? k), '{}'),
      published_at = now(), revision = revision + 1, updated_at = now(), updated_by = auth.uid()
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
revoke all on function public.sc_home(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.sc_home(text, jsonb) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.sc_home(text, jsonb) to authenticated; end if;
end $$;

notify pgrst, 'reload schema';
commit;

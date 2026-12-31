-- Desfaz a 080 (área do cliente nova). Pedidos, clientes, cobranças e chamados não mudam; o login e "Meus pedidos" continuam.
-- APAGA o que os clientes salvaram nos módulos novos: cadastros sem compra, endereços extras, favoritos e o texto das solicitações.
-- O endereço principal de cada conta volta para sports.conta_dados antes. As colunas "loja" e "novo" ficam (têm valor padrão e não atrapalham).
begin;
do $$ begin
  if to_regclass('sports.conta_enderecos') is not null then -- pode repetir
    insert into sports.conta_dados (email, nome, telefone, cep, rua, numero, complemento, bairro, cidade, uf)
      select e.email, e.nome, e.telefone, e.cep, e.rua, e.numero, e.complemento, e.bairro, e.cidade, e.uf from sports.conta_enderecos e where e.principal and e.loja = 'sportschuteiras'
      on conflict (email) do update set nome = excluded.nome, telefone = excluded.telefone, cep = excluded.cep, rua = excluded.rua, numero = excluded.numero,
        complemento = excluded.complemento, bairro = excluded.bairro, cidade = excluded.cidade, uf = excluded.uf, atualizado_em = now();
  end if;
end $$;

create or replace function sports.conta_cliente_removido() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.email = old.email then return null; end if;
  delete from sports.conta_sessoes where email = old.email;
  delete from sports.conta_codigos where email = old.email;
  delete from sports.conta_dados where email = old.email;
  return null;
end $$;

create or replace function sports.conta_exportar(p_email text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_dados jsonb;
  v_acessos jsonb := '[]'::jsonb;
begin
  -- Pedido manual pode ter cliente sem e-mail: não há conta para associar.
  if v_email <> '' and to_regclass('sports.conta_dados') is not null then
    select jsonb_build_object('nome', d.nome, 'telefone', d.telefone, 'cep', d.cep, 'rua', d.rua, 'numero', d.numero, 'complemento', d.complemento,
        'bairro', d.bairro, 'cidade', d.cidade, 'uf', d.uf, 'atualizado_em', d.atualizado_em)
      into v_dados from sports.conta_dados d where d.email = v_email;
    select coalesce(jsonb_agg(jsonb_build_object('entrou_em', s.criado_em, 'valido_ate', s.expira_em) order by s.criado_em), '[]'::jsonb)
      into v_acessos from sports.conta_sessoes s where s.email = v_email;
  end if;
  return jsonb_build_object('dados_salvos', v_dados, 'acessos', v_acessos);
end $$;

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

drop function if exists public.sc_conta_clientes(text, jsonb);
drop table if exists sports.conta_solicitacoes;
drop table if exists sports.conta_favoritos;
drop table if exists sports.conta_enderecos;
drop table if exists sports.conta_perfis;
do $$ begin
  if to_regclass('sports.email_descadastros') is not null then
    update sports.email_descadastros set origem = 'link' where origem = 'conta';
    alter table sports.email_descadastros drop constraint if exists email_descadastros_origem_check;
    alter table sports.email_descadastros add constraint email_descadastros_origem_check check (origem in ('link', 'um_clique', 'painel'));
  end if;
end $$;
notify pgrst, 'reload schema';
commit;

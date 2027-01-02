-- Fábrica de Criativos: o VOIDNEXUM Studio (que roda no computador da equipe) mostra no painel os lotes, o progresso e os
-- arquivos prontos, e recebe de volta o que foi aprovado ou rejeitado. Quem abre a conexão é sempre o Studio, por HTTPS;
-- nada do computador fica exposto e nenhum vídeo é processado aqui.
-- Rodar uma vez no SQL Editor do Supabase, depois da 083 (pode repetir). Não mexe em pedidos, produtos nem no checkout.
-- Para desfazer: db/reverter/084_fabrica_criativos_down.sql.
--
-- Acesso do Studio: uma chave aleatória de 244 bits, criada no painel e mostrada uma única vez. Aqui fica só o SHA-256 dela.
-- A chave só chama public.sc_estudio, que enxerga apenas as peças do próprio Studio. Desconectar no painel corta na hora.
-- Arquivos: bucket PRIVADO "criativos". O Studio só envia para um endereço sorteado e reservado por sc_estudio, por 30 minutos,
-- uma vez. Ler e apagar exige login do painel com perfil de vitrine (e o 2FA, quando o perfil pede).
begin;

create sequence if not exists sports.fabrica_rev;

create table if not exists sports.fabrica_estudios (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(nome) between 1 and 60),
  chave_hash bytea not null unique,
  criado_em timestamptz not null default now(),
  criado_por uuid,
  visto_em timestamptz,
  versao text check (char_length(versao) <= 40),
  motor text check (motor in ('preparando', 'pronto', 'erro')),
  revogado_em timestamptz
);

create table if not exists sports.fabrica_pecas (
  id bigint generated always as identity primary key,
  estudio_id uuid not null references sports.fabrica_estudios(id),
  peca text not null check (peca ~ '^[a-f0-9]{16}$'),
  nome text not null check (char_length(nome) between 1 and 200),
  tipo text not null check (tipo in ('video', 'imagem')),
  formato text not null check (formato ~ '^[0-9]{2,5}x[0-9]{2,5}$'),
  lote text check (lote ~ '^[a-f0-9]{16}$'),
  lote_nome text check (char_length(lote_nome) <= 200),
  status text not null check (status in ('fila', 'processando', 'concluido', 'erro', 'cancelado')),
  etapa text check (char_length(etapa) <= 80),
  progresso real not null default 0 check (progresso between 0 and 1),
  erro text check (char_length(erro) <= 300),
  duracao real check (duracao >= 0),
  decisao text not null default 'pendente' check (decisao in ('pendente', 'aprovado', 'rejeitado')),
  decidido_por uuid,
  decidido_em timestamptz,
  decisao_rev bigint not null default 0,
  previa_chave text unique,
  previa_pronta boolean not null default false,
  arquivo_chave text unique,
  arquivo_tamanho bigint check (arquivo_tamanho between 1 and 52428800),
  arquivo_pronto boolean not null default false,
  criado_em timestamptz not null,
  atualizado_em timestamptz not null default now(),
  removida_em timestamptz,
  rev bigint not null default nextval('sports.fabrica_rev'),
  unique (estudio_id, peca)
);
create index if not exists fabrica_pecas_recentes on sports.fabrica_pecas (criado_em desc) where removida_em is null;

-- Endereços reservados para envio. usado = o arquivo chegou e foi conferido. lixo = pode ser apagado do Storage.
create table if not exists sports.fabrica_envios (
  chave text primary key,
  peca_id bigint not null references sports.fabrica_pecas(id) on delete cascade,
  tipo text not null check (tipo in ('previa', 'arquivo')),
  tamanho bigint not null,
  expira_em timestamptz not null,
  usado boolean not null default false,
  lixo boolean not null default false
);

alter table sports.fabrica_estudios enable row level security;
alter table sports.fabrica_pecas enable row level security;
alter table sports.fabrica_envios enable row level security;
revoke all on sports.fabrica_estudios, sports.fabrica_pecas, sports.fabrica_envios from public, anon, authenticated;
revoke all on sequence sports.fabrica_rev from public, anon, authenticated;

-- Espaço máximo da Fábrica no Storage (500 MB): os arquivos dividem o plano com as fotos dos produtos.
create or replace function sports.fabrica_limite() returns bigint language sql immutable set search_path = '' as $$ select 524288000::bigint $$;
create or replace function sports.fabrica_usado() returns bigint language sql stable set search_path = '' as $$
  select coalesce(sum(tamanho), 0)::bigint from sports.fabrica_envios where usado or expira_em > now()
$$;
revoke all on function sports.fabrica_limite(), sports.fabrica_usado() from public, anon, authenticated;

/* ------------------------------------------------------------------ Storage */
create or replace function public.sc_fabrica_envio_aberto(nome text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from sports.fabrica_envios e join sports.fabrica_pecas p on p.id = e.peca_id
    join sports.fabrica_estudios s on s.id = p.estudio_id
    where e.chave = $1 and not e.usado and not e.lixo and e.expira_em > now() and s.revogado_em is null)
$$;
create or replace function public.sc_fabrica_pode_ver() returns boolean
language sql stable security definer set search_path = '' as $$
  select not sports.mfa_pendente() and exists (select 1 from sports.admins
    where active and subject_id = auth.uid() and role::text in ('superadmin', 'store_admin', 'gerente', 'marketing'))
$$;
revoke all on function public.sc_fabrica_envio_aberto(text), public.sc_fabrica_pode_ver() from public;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_fabrica_pode_ver() from anon;
    grant execute on function public.sc_fabrica_envio_aberto(text) to anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.sc_fabrica_envio_aberto(text) from authenticated;
    grant execute on function public.sc_fabrica_pode_ver() to authenticated;
  end if;
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('criativos', 'criativos', false, 52428800, array['image/png', 'image/jpeg', 'video/mp4'])
      on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sc_fabrica_envio on storage.objects';
    execute $p$create policy sc_fabrica_envio on storage.objects for insert to anon
      with check (bucket_id = 'criativos' and public.sc_fabrica_envio_aberto(name))$p$;
    execute 'drop policy if exists sc_fabrica_ver on storage.objects';
    execute $p$create policy sc_fabrica_ver on storage.objects for select to authenticated
      using (bucket_id = 'criativos' and public.sc_fabrica_pode_ver())$p$;
    execute 'drop policy if exists sc_fabrica_apagar on storage.objects';
    execute $p$create policy sc_fabrica_apagar on storage.objects for delete to authenticated
      using (bucket_id = 'criativos' and public.sc_fabrica_pode_ver())$p$;
  end if;
end $$;

/* ------------------------------------------------------------------ Studio */
create or replace function public.sc_estudio(chave text, acao text, dados jsonb default '{}')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
declare
  e sports.fabrica_estudios%rowtype;
  p sports.fabrica_pecas%rowtype;
  v sports.fabrica_envios%rowtype;
  x jsonb;
  nova text;
  bytes bigint;
  real_ bigint;
  cursor_ bigint;
begin
  if chave is null or char_length(chave) <> 64 then raise insufficient_privilege; end if;
  -- A linha do Studio fica presa até o fim: decisões do painel e sincronização nunca se cruzam.
  update sports.fabrica_estudios set visto_em = now()
    where chave_hash = sha256(convert_to(chave, 'UTF8')) and revogado_em is null returning * into e;
  if not found then raise insufficient_privilege; end if;

  if acao = 'sincronizar' then
    if jsonb_typeof(coalesce(dados->'pecas', '[]')) <> 'array' or jsonb_array_length(coalesce(dados->'pecas', '[]')) > 50 then
      raise exception 'Envie até 50 peças por vez.';
    end if;
    update sports.fabrica_estudios set versao = left(dados->>'versao', 40), motor = dados->>'motor' where id = e.id;
    for x in select * from jsonb_array_elements(coalesce(dados->'pecas', '[]')) loop
      insert into sports.fabrica_pecas as f (estudio_id, peca, nome, tipo, formato, lote, lote_nome, status, etapa, progresso, erro, duracao, criado_em)
        values (e.id, x->>'id', x->>'nome', x->>'tipo', x->>'formato', x->>'lote', x->>'lote_nome', x->>'status', x->>'etapa',
          coalesce((x->>'progresso')::real, 0), x->>'erro', (x->>'duracao')::real, least((x->>'criado_em')::timestamptz, now()))
        on conflict (estudio_id, peca) do update set nome = excluded.nome, lote_nome = excluded.lote_nome, status = excluded.status,
          etapa = excluded.etapa, progresso = excluded.progresso, erro = excluded.erro, duracao = excluded.duracao,
          removida_em = null, atualizado_em = now(), rev = nextval('sports.fabrica_rev')
          where f.removida_em is null or coalesce((x->>'reenviar')::boolean, false)
        returning * into p;
      -- Só vem "decisao" quando alguém decidiu no próprio Studio.
      if found and x->>'decisao' is not null and p.status = 'concluido' and p.decisao <> x->>'decisao' then
        update sports.fabrica_pecas set decisao = x->>'decisao', decidido_por = null, decidido_em = now(),
          decisao_rev = nextval('sports.fabrica_rev') where id = p.id;
      end if;
    end loop;
    cursor_ := coalesce((dados->>'cursor')::bigint, 0);
    return jsonb_build_object('nome', e.nome,
      'mudancas', (select coalesce(jsonb_agg(jsonb_build_object('id', f.peca, 'decisao', f.decisao, 'removida', f.removida_em is not null) order by f.decisao_rev), '[]')
        from sports.fabrica_pecas f where f.estudio_id = e.id and f.decisao_rev > cursor_ and (f.decidido_por is not null or f.removida_em is not null)),
      'cursor', greatest(cursor_, (select coalesce(max(f.decisao_rev), 0) from sports.fabrica_pecas f where f.estudio_id = e.id)));
  end if;

  select * into p from sports.fabrica_pecas where estudio_id = e.id and peca = dados->>'id' and removida_em is null for update;
  if not found then raise exception 'Peça não encontrada.'; end if;

  if acao = 'enviar' then
    bytes := (dados->>'tamanho')::bigint;
    if p.status <> 'concluido' then raise exception 'A peça ainda não está pronta.'; end if;
    if dados->>'tipo' not in ('previa', 'arquivo') or dados->>'tipo' is null then raise exception 'Tipo inválido.'; end if;
    if bytes is null or bytes < 1 or bytes > (case when dados->>'tipo' = 'previa' then 1048576 else 52428800 end) then
      raise exception 'Arquivo acima do limite de 50 MB.';
    end if;
    -- Um envio anterior que não foi usado sai da conta e vai para a limpeza.
    update sports.fabrica_envios set lixo = true, usado = false, expira_em = now() where peca_id = p.id and tipo = dados->>'tipo';
    perform pg_advisory_xact_lock(hashtext('sports.fabrica_usado'));
    if sports.fabrica_usado() + bytes > sports.fabrica_limite() then
      raise exception 'O espaço da Fábrica no Storage acabou. Remova peças antigas no painel da loja.';
    end if;
    nova := e.id || '/' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') ||
      case when dados->>'tipo' = 'previa' then '.jpg' when p.tipo = 'video' then '.mp4' else '.png' end;
    insert into sports.fabrica_envios (chave, peca_id, tipo, tamanho, expira_em) values (nova, p.id, dados->>'tipo', bytes, now() + interval '30 minutes');
    if dados->>'tipo' = 'previa' then
      update sports.fabrica_pecas set previa_chave = null, previa_pronta = false, rev = nextval('sports.fabrica_rev') where id = p.id;
    else
      update sports.fabrica_pecas set arquivo_chave = null, arquivo_pronto = false, rev = nextval('sports.fabrica_rev') where id = p.id;
    end if;
    return jsonb_build_object('chave', nova);
  elsif acao = 'enviado' then
    select * into v from sports.fabrica_envios where chave = dados->>'chave' and peca_id = p.id and not lixo for update;
    if not found then raise exception 'Envio não encontrado.'; end if;
    -- Confere no próprio Storage que o arquivo chegou inteiro, e não só que o Studio disse que enviou.
    if to_regclass('storage.objects') is not null then
      execute $q$select (metadata->>'size')::bigint from storage.objects where bucket_id = 'criativos' and name = $1$q$ into real_ using v.chave;
      if real_ is distinct from v.tamanho then raise exception 'O arquivo não chegou inteiro.'; end if;
    end if;
    update sports.fabrica_envios set usado = true where chave = v.chave;
    if v.tipo = 'previa' then
      update sports.fabrica_pecas set previa_chave = v.chave, previa_pronta = true, rev = nextval('sports.fabrica_rev') where id = p.id;
    else
      update sports.fabrica_pecas set arquivo_chave = v.chave, arquivo_tamanho = v.tamanho, arquivo_pronto = true, rev = nextval('sports.fabrica_rev') where id = p.id;
    end if;
    return '{}';
  end if;
  raise exception 'Ação inválida.';
end $$;

/* ------------------------------------------------------------------ Painel */
create or replace function public.sc_fabrica(acao text, dados jsonb default '{}')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  perfil text;
  p sports.fabrica_pecas%rowtype;
  nova text;
  novo uuid;
  ultima bigint;
  n integer;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;

  if acao = 'listar' then
    select coalesce(max(rev), 0) into ultima from sports.fabrica_pecas;
    return jsonb_build_object(
      'estudios', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'criado_em', criado_em, 'visto_em', visto_em, 'versao', versao, 'motor', motor,
          'online', coalesce(visto_em > now() - interval '90 seconds', false)) order by criado_em), '[]') from sports.fabrica_estudios where revogado_em is null),
      'versao', ultima, 'usado', sports.fabrica_usado(), 'limite', sports.fabrica_limite(),
      'pode_conectar', perfil in ('superadmin', 'store_admin', 'gerente'),
      'limpar', (select coalesce(jsonb_agg(chave), '[]') from (select chave from sports.fabrica_envios
          where lixo or (not usado and expira_em < now() - interval '1 hour') limit 50) l),
      -- Sem novidade desde a última consulta, a lista não viaja de novo.
      'pecas', case when (dados->>'versao')::bigint is distinct from ultima then (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from (
        select f.id, f.estudio_id estudio, f.nome, f.tipo, f.formato, f.lote, f.lote_nome, f.status, f.etapa, f.progresso, f.erro, f.duracao, f.decisao, f.decidido_em,
          f.previa_chave previa, f.arquivo_chave arquivo, f.arquivo_tamanho tamanho, f.criado_em
        from sports.fabrica_pecas f where f.removida_em is null order by f.criado_em desc, f.id desc limit 400) t) end);

  elsif acao = 'decidir' then
    if dados->>'decisao' is null or dados->>'decisao' not in ('pendente', 'aprovado', 'rejeitado') then raise exception 'Decisão inválida.'; end if;
    if jsonb_typeof(dados->'ids') is distinct from 'array' or jsonb_array_length(dados->'ids') not between 1 and 200 then raise exception 'Escolha de 1 a 200 peças.'; end if;
    perform 1 from sports.fabrica_estudios order by id for update;
    update sports.fabrica_pecas set decisao = dados->>'decisao', decidido_por = auth.uid(), decidido_em = now(),
        decisao_rev = nextval('sports.fabrica_rev'), rev = nextval('sports.fabrica_rev')
      where id in (select (i)::bigint from jsonb_array_elements_text(dados->'ids') i) and removida_em is null and status = 'concluido';
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Só dá para decidir sobre peças prontas.'; end if;
    insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'fabrica.' || (dados->>'decisao'), left(dados->>'ids', 200));
    return jsonb_build_object('mudou', n);

  elsif acao = 'remover' then
    perform 1 from sports.fabrica_estudios order by id for update;
    update sports.fabrica_pecas set removida_em = now(), previa_chave = null, previa_pronta = false, arquivo_chave = null, arquivo_pronto = false,
        decisao_rev = nextval('sports.fabrica_rev'), rev = nextval('sports.fabrica_rev')
      where id = (dados->>'id')::bigint and removida_em is null returning * into p;
    if not found then raise exception 'Peça não encontrada.'; end if;
    update sports.fabrica_envios set lixo = true, usado = false, expira_em = now() where peca_id = p.id;
    insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'fabrica.remover', p.id::text);
    return '{}';

  elsif acao = 'limpo' then
    -- O navegador apagou estes arquivos do Storage.
    delete from sports.fabrica_envios where not usado and expira_em <= now() and chave in (select jsonb_array_elements_text(dados->'chaves'));
    return '{}';
  end if;

  if perfil not in ('superadmin', 'store_admin', 'gerente') then raise insufficient_privilege; end if;
  if acao = 'conectar' then
    if (select count(*) from sports.fabrica_estudios where revogado_em is null) >= 5 then raise exception 'Já há 5 Studios conectados. Desconecte um antes.'; end if;
    if nullif(trim(dados->>'nome'), '') is null then raise exception 'Dê um nome ao computador.'; end if;
    nova := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into sports.fabrica_estudios (nome, chave_hash, criado_por) values (left(trim(dados->>'nome'), 60), sha256(convert_to(nova, 'UTF8')), auth.uid()) returning id into novo;
    insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'fabrica.conectar', novo::text);
    return jsonb_build_object('id', novo, 'chave', nova);
  elsif acao = 'desconectar' then
    update sports.fabrica_estudios set revogado_em = now() where id = (dados->>'id')::uuid and revogado_em is null;
    if not found then raise exception 'Studio não encontrado.'; end if;
    insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), 'fabrica.desconectar', dados->>'id');
    return '{}';
  end if;
  raise exception 'Ação inválida.';
end $$;

revoke all on function public.sc_estudio(text, text, jsonb), public.sc_fabrica(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sc_fabrica(text, jsonb) from anon;
    grant execute on function public.sc_estudio(text, text, jsonb) to anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.sc_estudio(text, text, jsonb) from authenticated;
    grant execute on function public.sc_fabrica(text, jsonb) to authenticated;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

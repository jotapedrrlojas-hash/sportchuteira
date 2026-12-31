-- Área do cliente nova: cadastro antes da primeira compra, vários endereços, favoritos na conta, solicitações de troca/devolução
-- ligadas ao pedido e configuração pelo painel.
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 078 (pode repetir sem efeito colateral).
-- Aditiva: cria tabelas e funções, acrescenta colunas com valor padrão e repete a sc_home da 071 com mais uma parte publicável.
-- Não apaga nem muda pedido, cliente, cobrança ou cupom. Reversível: db/reverter/080_area_cliente_down.sql.
-- Sem esta migração a loja funciona: o login e os pedidos continuam, e os módulos novos ficam escondidos.
--
-- * loja: identifica a marca. Hoje existe só 'sportschuteiras'. Toda consulta da área do cliente filtra por loja + e-mail, para
--   que uma segunda marca no mesmo banco nunca veja conta nem pedido da outra.
-- * conta_perfis: quem se cadastrou (com ou sem compra). conta_enderecos: até 10 por conta, um principal.
-- * conta_favoritos: produtos salvos. conta_solicitacoes: pedido de troca, devolução, defeito ou ajuda; a situação é a do chamado
--   (Atendimento no painel), para existir uma fonte só.
begin;

-- ---------------------------------------------------------------- isolamento por loja
alter table sports.orders add column if not exists loja text not null default 'sportschuteiras';
alter table sports.conta_codigos add column if not exists loja text not null default 'sportschuteiras';
alter table sports.conta_sessoes add column if not exists loja text not null default 'sportschuteiras';
-- Código pedido por e-mail ainda sem compra nem cadastro: tem uma cota própria por dia, para cadastros novos nunca
-- esgotarem os códigos de quem já é cliente.
alter table sports.conta_codigos add column if not exists novo boolean not null default false;

-- ---------------------------------------------------------------- tabelas da conta
create table if not exists sports.conta_perfis (
  loja text not null default 'sportschuteiras' check (loja ~ '^[a-z0-9-]{2,40}$'),
  email text not null check (length(email) <= 254 and email = lower(btrim(email))),
  nome text check (nome is null or length(nome) between 1 and 120),
  telefone text check (telefone is null or telefone ~ '^[0-9]{10,11}$'),
  criado_em timestamptz not null default now(),
  ultimo_acesso_em timestamptz not null default now(),
  primary key (loja, email)
);

create table if not exists sports.conta_enderecos (
  id uuid primary key default gen_random_uuid(),
  loja text not null default 'sportschuteiras' check (loja ~ '^[a-z0-9-]{2,40}$'),
  email text not null check (length(email) <= 254 and email = lower(btrim(email))),
  apelido text not null default '' check (length(apelido) <= 40),
  nome text not null check (length(nome) <= 120),
  telefone text not null check (telefone ~ '^[0-9]{10,11}$'),
  cep text not null check (cep ~ '^[0-9]{8}$'),
  rua text not null check (length(rua) <= 160),
  numero text not null check (length(numero) <= 20),
  complemento text not null default '' check (length(complemento) <= 80),
  bairro text not null check (length(bairro) <= 80),
  cidade text not null check (length(cidade) <= 80),
  uf text not null check (uf ~ '^[A-Z]{2}$'),
  principal boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists conta_enderecos_conta on sports.conta_enderecos (loja, email);
create unique index if not exists conta_enderecos_um_principal on sports.conta_enderecos (loja, email) where principal;

create table if not exists sports.conta_favoritos (
  loja text not null default 'sportschuteiras' check (loja ~ '^[a-z0-9-]{2,40}$'),
  email text not null check (length(email) <= 254 and email = lower(btrim(email))),
  product_id uuid not null references sports.products(id) on delete cascade,
  criado_em timestamptz not null default now(),
  primary key (loja, email, product_id)
);

create table if not exists sports.conta_solicitacoes (
  id uuid primary key default gen_random_uuid(),
  loja text not null default 'sportschuteiras' check (loja ~ '^[a-z0-9-]{2,40}$'),
  email text not null check (length(email) <= 254 and email = lower(btrim(email))),
  chamado_id bigint not null unique references sports.chamados(id) on delete cascade,
  order_id uuid references sports.orders(id) on delete set null,
  tipo text not null check (tipo in ('troca', 'devolucao', 'defeito', 'ajuda')),
  detalhes text not null check (length(detalhes) between 1 and 1000),
  resposta text check (resposta is null or length(resposta) between 1 and 1000),
  respondido_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists conta_solicitacoes_conta on sports.conta_solicitacoes (loja, email, criado_em desc);
create index if not exists conta_solicitacoes_pedido on sports.conta_solicitacoes (order_id);

-- Endereço que o cliente já tinha salvo na conta (074) vira o principal. A tabela antiga continua como está.
insert into sports.conta_enderecos (email, nome, telefone, cep, rua, numero, complemento, bairro, cidade, uf, principal)
  select d.email, d.nome, d.telefone, d.cep, d.rua, d.numero, d.complemento, d.bairro, d.cidade, d.uf, true
  from sports.conta_dados d where not exists (select 1 from sports.conta_enderecos e where e.email = d.email and e.loja = 'sportschuteiras');

-- Aceite de ofertas desligado pelo próprio cliente em Configurações (só esse pode ser religado por ele).
do $$ begin
  if to_regclass('sports.email_descadastros') is not null then
    alter table sports.email_descadastros drop constraint if exists email_descadastros_origem_check;
    alter table sports.email_descadastros add constraint email_descadastros_origem_check check (origem in ('link', 'um_clique', 'painel', 'conta'));
  end if;
end $$;

-- ---------------------------------------------------------------- LGPD
-- Igual à da 074, incluindo as tabelas novas. O chamado fica no Atendimento sem texto do cliente (o assunto é só tipo e número).
create or replace function sports.conta_cliente_removido() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.email = old.email then return null; end if;
  delete from sports.conta_sessoes where email = old.email;
  delete from sports.conta_codigos where email = old.email;
  delete from sports.conta_dados where email = old.email;
  delete from sports.conta_perfis where email = old.email;
  delete from sports.conta_enderecos where email = old.email;
  delete from sports.conta_favoritos where email = old.email;
  delete from sports.conta_solicitacoes where email = old.email;
  return null;
end $$;
revoke all on function sports.conta_cliente_removido() from public;

-- Igual à da 075, com cadastro, endereços, favoritos e solicitações. Nunca devolve código, token nem hash.
create or replace function sports.conta_exportar(p_email text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_dados jsonb;
  v_acessos jsonb := '[]'::jsonb;
  v_extra jsonb := jsonb_build_object('cadastro', null, 'enderecos', '[]'::jsonb, 'favoritos', '[]'::jsonb, 'solicitacoes', '[]'::jsonb);
begin
  -- Pedido manual pode ter cliente sem e-mail: não há conta para associar.
  if v_email <> '' and to_regclass('sports.conta_dados') is not null then
    select jsonb_build_object('nome', d.nome, 'telefone', d.telefone, 'cep', d.cep, 'rua', d.rua, 'numero', d.numero, 'complemento', d.complemento,
        'bairro', d.bairro, 'cidade', d.cidade, 'uf', d.uf, 'atualizado_em', d.atualizado_em)
      into v_dados from sports.conta_dados d where d.email = v_email;
    select coalesce(jsonb_agg(jsonb_build_object('entrou_em', s.criado_em, 'valido_ate', s.expira_em) order by s.criado_em), '[]'::jsonb)
      into v_acessos from sports.conta_sessoes s where s.email = v_email;
  end if;
  if v_email <> '' then
    v_extra := jsonb_build_object(
      'cadastro', (select jsonb_agg(jsonb_build_object('loja', p.loja, 'nome', p.nome, 'telefone', p.telefone, 'criado_em', p.criado_em, 'ultimo_acesso_em', p.ultimo_acesso_em))
        from sports.conta_perfis p where p.email = v_email),
      'enderecos', (select coalesce(jsonb_agg(to_jsonb(e) - 'id' - 'email' order by e.criado_em), '[]'::jsonb) from sports.conta_enderecos e where e.email = v_email),
      'favoritos', (select coalesce(jsonb_agg(jsonb_build_object('produto', p.name, 'salvo_em', f.criado_em) order by f.criado_em), '[]'::jsonb)
        from sports.conta_favoritos f join sports.products p on p.id = f.product_id where f.email = v_email),
      'solicitacoes', (select coalesce(jsonb_agg(jsonb_build_object('chamado', s.chamado_id, 'tipo', s.tipo, 'detalhes', s.detalhes, 'resposta', s.resposta, 'criado_em', s.criado_em) order by s.criado_em), '[]'::jsonb)
        from sports.conta_solicitacoes s where s.email = v_email));
  end if;
  return jsonb_build_object('dados_salvos', v_dados, 'acessos', v_acessos) || v_extra;
end $$;
revoke all on function sports.conta_exportar(text) from public;

-- ---------------------------------------------------------------- painel
-- Conta, solicitações e linha do tempo de um cliente; cadastros ainda sem compra; detalhe e resposta de uma solicitação.
-- Mesmos perfis da sc_dados_clientes. Abrir e responder ficam na auditoria.
create or replace function public.sc_conta_clientes(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  busca text := lower(btrim(coalesce(dados->>'busca', '')));
  pagina integer := greatest(coalesce(nullif(dados->>'pagina', '')::integer, 0), 0);
  v_email text;
  v_chamado bigint;
  v_resposta text;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'atendimento') then raise insufficient_privilege; end if;
  if length(busca) > 100 then raise exception 'Busca longa demais.'; end if;

  if acao = 'cliente' then
    select c.email into v_email from sports.customers c where c.id = nullif(dados->>'id', '')::uuid;
    if v_email is null then raise exception 'Cliente não encontrado.'; end if;
    select jsonb_build_object(
      'conta', (select jsonb_build_object('criada_em', p.criado_em, 'ultimo_acesso_em', p.ultimo_acesso_em,
          'enderecos', (select count(*) from sports.conta_enderecos e where e.loja = p.loja and e.email = p.email),
          'favoritos', (select count(*) from sports.conta_favoritos f where f.loja = p.loja and f.email = p.email))
        from sports.conta_perfis p where p.email = v_email order by p.criado_em limit 1),
      'solicitacoes', (select coalesce(jsonb_agg(jsonb_build_object('chamado', s.chamado_id, 'tipo', s.tipo, 'estado', h.estado, 'pedido', o.order_number,
          'detalhes', s.detalhes, 'resposta', s.resposta, 'criado', s.criado_em) order by s.criado_em desc), '[]'::jsonb)
        from sports.conta_solicitacoes s join sports.chamados h on h.id = s.chamado_id left join sports.orders o on o.id = s.order_id where s.email = v_email),
      'historico', (select coalesce(jsonb_agg(to_jsonb(t) order by t.em desc), '[]'::jsonb) from (
          select x.em, x.tipo, x.pedido, x.valor from (
            select h.created_at em, 'pedido' tipo, o.order_number pedido, h.status::text valor from sports.order_history h join sports.orders o on o.id = h.order_id
              join sports.customers c on c.id = o.customer_id where c.email = v_email
            union all
            select s.criado_em, 'solicitacao', o.order_number, s.tipo from sports.conta_solicitacoes s left join sports.orders o on o.id = s.order_id where s.email = v_email
            union all
            select p.criado_em, 'cadastro', null, null from sports.conta_perfis p where p.email = v_email
          ) x order by x.em desc limit 60) t))
    into r;
    return r;

  elsif acao = 'cadastros' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.criado desc), '[]'::jsonb) into r from (
      select p.nome, sports.mascarar_email(p.email) email, p.criado_em criado, p.ultimo_acesso_em ultimo_acesso,
        (select count(*) from sports.conta_favoritos f where f.loja = p.loja and f.email = p.email) favoritos
      from sports.conta_perfis p
      where not exists (select 1 from sports.customers c where c.email = p.email)
        and (busca = '' or strpos(lower(concat_ws(' ', p.nome, p.email)), busca) > 0)
      order by p.criado_em desc limit 25 offset pagina * 25) t;
    return r;

  elsif acao = 'solicitacoes' then
    -- Quais chamados da lista vieram da conta do cliente (a lista de Atendimento continua a mesma).
    select coalesce(jsonb_agg(s.chamado_id), '[]'::jsonb) into r from sports.conta_solicitacoes s
      where s.chamado_id in (select (v)::bigint from jsonb_array_elements_text(coalesce(dados->'chamados', '[]'::jsonb)) v where v ~ '^[0-9]{1,18}$');
    return r;

  elsif acao in ('solicitacao', 'responder') then
    if coalesce(dados->>'chamado', '') !~ '^[0-9]{1,18}$' then raise exception 'Chamado inválido.'; end if;
    v_chamado := (dados->>'chamado')::bigint;
    if acao = 'responder' then
      v_resposta := btrim(coalesce(dados->>'resposta', ''));
      if length(v_resposta) not between 1 and 1000 then raise exception 'Escreva uma resposta de até 1000 caracteres.'; end if;
      update sports.conta_solicitacoes set resposta = v_resposta, respondido_em = now() where chamado_id = v_chamado;
      if not found then raise exception 'Solicitação não encontrada.'; end if;
      update sports.chamados set estado = 'Em atendimento' where id = v_chamado and estado = 'Aberto';
    end if;
    select jsonb_build_object('chamado', s.chamado_id, 'tipo', s.tipo, 'estado', h.estado, 'detalhes', s.detalhes, 'resposta', s.resposta, 'respondido_em', s.respondido_em,
        'criado', s.criado_em, 'pedido', o.order_number, 'pedido_situacao', o.status, 'nome', coalesce(p.nome, d.buyer_name), 'email', s.email, 'telefone', coalesce(d.buyer_phone, p.telefone))
      into r from sports.conta_solicitacoes s join sports.chamados h on h.id = s.chamado_id
      left join sports.orders o on o.id = s.order_id left join sports.order_private_details d on d.order_id = s.order_id
      left join sports.conta_perfis p on p.loja = s.loja and p.email = s.email where s.chamado_id = v_chamado;
    if r is null then raise exception 'Solicitação não encontrada.'; end if;
    insert into sports.admin_audit(actor_id, action, entity_id) values (auth.uid(), case acao when 'responder' then 'responder_solicitacao' else 'ver_solicitacao' end, v_chamado::text);
    return r;
  end if;
  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_conta_clientes(text, jsonb) from public;

-- Painel → Área do cliente: igual à sc_home da 071, com "publicar_parte" aceitando também 'account_page'.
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
    -- Publica só as partes pedidas (a /oferta, o checkout, a /sobre ou a área do cliente). O resto do rascunho continua esperando.
    if jsonb_typeof(dados->'partes') is distinct from 'array' or jsonb_array_length(dados->'partes') = 0
       or exists (select 1 from jsonb_array_elements_text(dados->'partes') k where k not in ('offer_page', 'checkout', 'about_page', 'account_page')) then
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

-- ---------------------------------------------------------------- acesso: só o servidor da loja usa as tabelas da conta
do $$ declare t text; p text; begin
  foreach t in array array['conta_perfis', 'conta_enderecos', 'conta_favoritos', 'conta_solicitacoes'] loop
    execute format('alter table sports.%I enable row level security', t);
    execute format('revoke all on sports.%I from public', t);
    foreach p in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = p) then execute format('revoke all on sports.%I from %I', t, p); end if;
    end loop;
  end loop;
  foreach p in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = p) then
      execute format('revoke all on function sports.conta_cliente_removido() from %I', p);
      execute format('revoke all on function sports.conta_exportar(text) from %I', p);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.sc_conta_clientes(text, jsonb) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.sc_conta_clientes(text, jsonb) to authenticated; end if;
end $$;

notify pgrst, 'reload schema';
commit;

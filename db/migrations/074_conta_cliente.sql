-- Conta do cliente na loja ("Entrar / Minha conta"): login opcional, sem senha, por código no e-mail.
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 059 (pode repetir sem efeito colateral).
-- Aditiva: só cria tabelas, um índice e um gatilho. Não altera pedidos, clientes nem o checkout.
-- Reversível: db/reverter/074_conta_cliente_down.sql. Sem esta migração a loja funciona igual e o login fica escondido.
--
-- * A conta é o próprio e-mail da compra: os pedidos continuam em sports.orders / sports.order_private_details.
-- * sports.conta_codigos: código de uso único, 10 minutos, 5 tentativas. Guarda só hashes. O código fica preso ao navegador que
--   pediu (desafio): sem o cookie dele, nem o código certo nem uma cópia do banco servem para entrar.
-- * sports.conta_sessoes: só o hash do cookie da sessão (30 dias).
-- * sports.conta_dados: nome, celular e endereço que o cliente salvou na conta (nunca o CPF).
begin;

create table if not exists sports.conta_codigos (
  id uuid primary key default gen_random_uuid(),
  email text not null check (length(email) <= 254 and email = lower(btrim(email))),
  desafio_hash text not null unique check (desafio_hash ~ '^[0-9a-f]{64}$'),
  codigo_hash text not null check (codigo_hash ~ '^[0-9a-f]{64}$'),
  tentativas integer not null default 0 check (tentativas between 0 and 5),
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null,
  usado_em timestamptz
);
create index if not exists conta_codigos_recentes on sports.conta_codigos (criado_em desc);

create table if not exists sports.conta_sessoes (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  email text not null check (length(email) <= 254 and email = lower(btrim(email))),
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null
);
create index if not exists conta_sessoes_email on sports.conta_sessoes (email);
create index if not exists conta_sessoes_expira on sports.conta_sessoes (expira_em);

create table if not exists sports.conta_dados (
  email text primary key check (length(email) <= 254 and email = lower(btrim(email))),
  nome text not null check (length(nome) <= 120),
  telefone text not null check (telefone ~ '^[0-9]{10,11}$'),
  cep text not null check (cep ~ '^[0-9]{8}$'),
  rua text not null check (length(rua) <= 160),
  numero text not null check (length(numero) <= 20),
  complemento text not null default '' check (length(complemento) <= 80),
  bairro text not null check (length(bairro) <= 80),
  cidade text not null check (length(cidade) <= 80),
  uf text not null check (uf ~ '^[A-Z]{2}$'),
  atualizado_em timestamptz not null default now()
);

-- Busca dos pedidos pelo e-mail da compra.
create index if not exists order_private_details_email on sports.order_private_details (lower(btrim(buyer_email)));

-- LGPD: cliente anonimizado (migração 048 troca o e-mail) ou apagado → somem sessões, códigos e dados salvos da conta.
create or replace function sports.conta_cliente_removido() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.email = old.email then return null; end if;
  delete from sports.conta_sessoes where email = old.email;
  delete from sports.conta_codigos where email = old.email;
  delete from sports.conta_dados where email = old.email;
  return null;
end $$;
revoke all on function sports.conta_cliente_removido() from public;
drop trigger if exists conta_cliente_removido on sports.customers;
create trigger conta_cliente_removido after delete or update of email on sports.customers
  for each row execute function sports.conta_cliente_removido();

-- Só o servidor da loja usa estas tabelas: nem o painel nem as chaves públicas do Supabase leem.
do $$ declare t text; p text; begin
  foreach t in array array['conta_codigos', 'conta_sessoes', 'conta_dados'] loop
    execute format('alter table sports.%I enable row level security', t);
    execute format('revoke all on sports.%I from public', t);
    foreach p in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = p) then
        execute format('revoke all on sports.%I from %I', t, p);
        execute format('revoke all on function sports.conta_cliente_removido() from %I', p);
      end if;
    end loop;
  end loop;
end $$;

commit;

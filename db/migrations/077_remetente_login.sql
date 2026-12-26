-- Remetente próprio para os códigos de "Entrar / Minha conta", separado do Gmail do marketing (059).
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 059 e da 074 (pode repetir sem efeito colateral). Não depende da 075.
-- Aditiva: cria uma tabela e colunas opcionais. Não altera campanhas, histórico, descadastro, limites, pedidos nem o checkout.
-- Enquanto a conta do login não for conectada no painel, os códigos continuam saindo pelo Gmail atual.
-- Reversível: db/reverter/077_remetente_login_down.sql.
begin;

-- Conexão do login: conta, token cifrado, situação e última falha próprios. Nenhum envio de marketing lê esta tabela.
create table if not exists sports.gmail_conexao_login (
  singleton boolean primary key default true check (singleton),
  token_cifrado text,
  situacao text not null default 'desconectado' check (situacao in ('desconectado', 'conectado', 'expirado')),
  conta_id text check (conta_id is null or length(conta_id) <= 255),
  conta_email text check (conta_email is null or length(conta_email) <= 254),
  conectado_em timestamptz,
  conectado_por uuid,
  estado_hash text,
  estado_expira timestamptz,
  estado_por uuid,
  falha_codigo text check (falha_codigo is null or length(falha_codigo) <= 40),
  falha_em timestamptz
);

-- Conta Google do marketing: preenchida na próxima vez que ela for conectada (a conexão atual não informa qual conta é).
alter table sports.gmail_conexao add column if not exists conta_id text check (conta_id is null or length(conta_id) <= 255);
alter table sports.gmail_conexao add column if not exists conta_email text check (conta_email is null or length(conta_email) <= 254);

-- Por onde cada código saiu: login = conta própria; marketing = antes de separar; reserva = a conta do login falhou.
alter table sports.conta_codigos add column if not exists remetente text check (remetente is null or remetente in ('login', 'marketing', 'reserva'));

do $$ declare p text; begin
  alter table sports.gmail_conexao_login enable row level security;
  revoke all on sports.gmail_conexao_login from public;
  foreach p in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = p) then execute format('revoke all on sports.gmail_conexao_login from %I', p); end if;
  end loop;
end $$;

commit;

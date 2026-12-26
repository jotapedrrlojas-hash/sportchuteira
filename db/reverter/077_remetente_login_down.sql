-- Desfaz a 077: os códigos de login voltam a sair pelo Gmail do marketing. Apaga só a conexão do login (o token cifrado).
-- Remova também o acesso da loja na conta do login em myaccount.google.com/permissions.
begin;
alter table if exists sports.conta_codigos drop column if exists remetente;
alter table if exists sports.gmail_conexao drop column if exists conta_id;
alter table if exists sports.gmail_conexao drop column if exists conta_email;
drop table if exists sports.gmail_conexao_login;
commit;

-- Desfaz a 074 (conta do cliente). O login some da loja em até 1 minuto; pedidos, clientes e checkout não mudam.
-- Apaga as sessões abertas e os endereços que os clientes salvaram na conta (os endereços dos pedidos continuam nos pedidos).
begin;
drop trigger if exists conta_cliente_removido on sports.customers;
drop function if exists sports.conta_cliente_removido();
drop index if exists sports.order_private_details_email;
drop table if exists sports.conta_dados;
drop table if exists sports.conta_sessoes;
drop table if exists sports.conta_codigos;
commit;

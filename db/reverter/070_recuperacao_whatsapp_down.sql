-- Reverte a 070: apaga as campanhas de WhatsApp, a fila de envios, os opt-out e a configuração de preço/limite.
-- ATENÇÃO: antes de rodar, exporte sports.whatsapp_descadastros (quem pediu para sair pelo WhatsApp não pode voltar a
-- receber). A confirmação de pagamento pelo WhatsApp (whatsapp-cloud), leads, clientes e pedidos NÃO são afetados.
begin;
drop trigger if exists whatsapp_lead_apagado on sports.leads;
drop function if exists sports.whatsapp_lead_apagado();
drop function if exists sports.whatsapp_resposta(text, boolean);
drop function if exists sports.whatsapp_status(text, text, text);
drop function if exists sports.whatsapp_cancelar(uuid);
drop function if exists sports.whatsapp_proximos(uuid, integer, integer);
drop function if exists sports.whatsapp_enfileirar(uuid, text[], uuid);
drop function if exists sports.whatsapp_reservar_teste(text, uuid, integer);
drop function if exists sports.whatsapp_enviados_24h();
drop function if exists sports.whatsapp_contatos(text);
drop function if exists sports.whatsapp_e164(text);
drop function if exists sports.whatsapp_nacional(text);
drop table if exists sports.whatsapp_envios;
drop table if exists sports.whatsapp_campanhas;
drop table if exists sports.whatsapp_descadastros;
drop table if exists sports.whatsapp_marketing_config;
notify pgrst, 'reload schema';
commit;

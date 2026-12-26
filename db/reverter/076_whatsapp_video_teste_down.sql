-- Reverte a 076: apaga a lista de vídeos do painel (os arquivos na Meta não mudam) e as aprovações de teste.
-- Os envios, as campanhas e o opt-out continuam. Depois disto a loja volta a bloquear a criação de campanhas.
begin;
drop table if exists sports.whatsapp_midias;
drop index if exists sports.whatsapp_envios_teste_conteudo;
alter table sports.whatsapp_envios drop column if exists aprovado_por;
alter table sports.whatsapp_envios drop column if exists aprovado_em;
alter table sports.whatsapp_envios drop column if exists conteudo_hash;
notify pgrst, 'reload schema';
commit;

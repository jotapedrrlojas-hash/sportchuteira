-- Reverte a 065: apaga os textos personalizados dos avisos, a opção de IA nos resumos e o ícone enviado. Tudo volta ao padrão.
begin;
drop table if exists sports.push_config;
commit;

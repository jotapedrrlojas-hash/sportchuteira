-- Reverte a 066: remove as funções do diagnóstico de pagamento. Nenhum dado é apagado; o painel volta a avisar que falta rodar.
begin;
drop function if exists public.sc_diagnostico_pagamento(text, jsonb);
drop function if exists sports.diagnostico_pagamento(timestamptz, timestamptz);
notify pgrst, 'reload schema';
commit;

-- Cartão pelo PagBank: o painel passa a mostrar essas cobranças como "PagBank / Cartão" (sem ela, apareceriam como Pix nos
-- pagamentos, no lucro e no diagnóstico). Rodar uma vez no SQL Editor do Supabase, DEPOIS da 044 (pode repetir) e ANTES de
-- ligar CARTAO_PROVEDOR=pagbank na Vercel.
-- Segura: só troca uma função de leitura. Não altera pedidos, pagamentos nem valores.
-- Reversível: db/reverter/078_cartao_pagbank_down.sql.
begin;

create or replace function sports.payment_method(p sports.payments) returns text
language sql stable set search_path = pg_catalog, pg_temp as $fn$
  select coalesce(p.method, case
    when p.provider in ('stripe', 'pagbank') then 'cartao'
    when p.provider = 'manual' and split_part(p.provider_charge_id, '-', 2) in ('pix', 'cartao', 'dinheiro', 'transferencia', 'link')
      then split_part(p.provider_charge_id, '-', 2)
    when p.provider = 'mercadopago' and p.pix_code is null then 'cartao'
    else 'pix' end)
$fn$;
revoke all on function sports.payment_method(sports.payments) from public;

commit;

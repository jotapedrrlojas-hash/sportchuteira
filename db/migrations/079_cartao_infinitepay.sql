-- Cartão pela InfinitePay: guarda o link de pagamento e os códigos da venda, e o painel mostra "InfinitePay / Cartão".
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 044 (pode repetir) e ANTES de ligar CARTAO_PROVEDOR=infinitepay na Vercel.
-- Já inclui o que a 078 faz. Aditiva: duas colunas opcionais e uma função de leitura. Não altera pedidos nem pagamentos.
-- Reversível: db/reverter/079_cartao_infinitepay_down.sql.
begin;

alter table sports.payments add column if not exists checkout_url text check (checkout_url is null or length(checkout_url) <= 4000);
alter table sports.payments add column if not exists checkout_ref text check (checkout_ref is null or length(checkout_ref) <= 250);

create or replace function sports.payment_method(p sports.payments) returns text
language sql stable set search_path = pg_catalog, pg_temp as $fn$
  select coalesce(p.method, case
    when p.provider in ('stripe', 'pagbank', 'infinitepay') then 'cartao'
    when p.provider = 'manual' and split_part(p.provider_charge_id, '-', 2) in ('pix', 'cartao', 'dinheiro', 'transferencia', 'link')
      then split_part(p.provider_charge_id, '-', 2)
    when p.provider = 'mercadopago' and p.pix_code is null then 'cartao'
    else 'pix' end)
$fn$;
revoke all on function sports.payment_method(sports.payments) from public;

commit;

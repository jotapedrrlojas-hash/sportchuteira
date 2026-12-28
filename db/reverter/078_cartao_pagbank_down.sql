-- Desfaz a 078: a forma de pagamento volta à dedução da 044 (cobranças do PagBank passam a aparecer como Pix no painel).
begin;
create or replace function sports.payment_method(p sports.payments) returns text
language sql stable set search_path = pg_catalog, pg_temp as $fn$
  select coalesce(p.method, case
    when p.provider = 'stripe' then 'cartao'
    when p.provider = 'manual' and split_part(p.provider_charge_id, '-', 2) in ('pix', 'cartao', 'dinheiro', 'transferencia', 'link')
      then split_part(p.provider_charge_id, '-', 2)
    when p.provider = 'mercadopago' and p.pix_code is null then 'cartao'
    else 'pix' end)
$fn$;
revoke all on function sports.payment_method(sports.payments) from public;
commit;

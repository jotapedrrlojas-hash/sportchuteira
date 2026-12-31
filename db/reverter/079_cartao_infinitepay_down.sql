-- Desfaz a 079. Antes, volte CARTAO_PROVEDOR para outro provedor e espere os pedidos abertos na InfinitePay terminarem:
-- os links e códigos dessas vendas são apagados. A identificação do PagBank (078) continua.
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
alter table if exists sports.payments drop column if exists checkout_url;
alter table if exists sports.payments drop column if exists checkout_ref;
commit;

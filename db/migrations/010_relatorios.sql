begin;
create function public.sc_relatorio(inicio date, fim date, agrupamento text default 'day')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 janela_inicio timestamptz;
 janela_fim timestamptz;
begin
 if not exists(select 1 from sports.admins where subject_id=auth.uid() and active and role::text in ('superadmin','store_admin','gerente','financeiro')) then raise insufficient_privilege; end if;
 if inicio is null or fim is null or fim<inicio or fim-inicio>366 or agrupamento is null or agrupamento not in ('day','week','month') then raise exception 'Período ou agrupamento inválido.'; end if;
 janela_inicio:=inicio::timestamp at time zone 'America/Sao_Paulo';
 janela_fim:=(fim+1)::timestamp at time zone 'America/Sao_Paulo';
 return (with recebimentos as (
  select p.order_id,p.amount_cents,p.paid_at from sports.payments p where p.status='paid' and p.paid_at>=janela_inicio and p.paid_at<janela_fim
 ), vendas as (
  select i.*,r.paid_at from sports.order_items i join recebimentos r using(order_id)
 ), serie as (
  select date_trunc(agrupamento,paid_at at time zone 'America/Sao_Paulo')::date periodo,sum(amount_cents) recebido,count(*) pagamentos from recebimentos group by 1
 ), produtos as (
  select sku_snapshot sku,product_snapshot produto,sum(quantity) unidades,sum(quantity::bigint*unit_price_cents) valor_centavos from vendas group by 1,2 order by unidades desc,sku limit 20
 ), categorias as (
  select c.name categoria,sum(v.quantity) unidades,sum(v.quantity::bigint*v.unit_price_cents) valor_centavos from vendas v join sports.variants sku on sku.id=v.variant_id join sports.products p on p.id=sku.product_id join sports.categories c on c.id=p.category_id group by c.name
 ), situacoes as (
  select status,count(*) quantidade from sports.orders where created_at>=janela_inicio and created_at<janela_fim group by status
 )
 select jsonb_build_object(
  'serie',coalesce((select jsonb_agg(to_jsonb(s) order by periodo) from serie s),'[]'),
  'produtos',coalesce((select jsonb_agg(to_jsonb(p) order by unidades desc,sku) from produtos p),'[]'),
  'categorias',coalesce((select jsonb_agg(to_jsonb(c) order by unidades desc,categoria) from categorias c),'[]'),
  'situacoes',coalesce((select jsonb_agg(to_jsonb(s) order by status) from situacoes s),'[]'),
  'clientes',(select count(*) from sports.customers where created_at>=janela_inicio and created_at<janela_fim),
  'unidades',(select coalesce(sum(quantity),0) from vendas),
  'ticket',(select round(avg(amount_cents)) from recebimentos),
  'anterior',(select coalesce(sum(amount_cents),0) from sports.payments where status='paid' and paid_at>=((inicio-(fim-inicio+1))::timestamp at time zone 'America/Sao_Paulo') and paid_at<janela_inicio),
  'estoque_baixo',(select count(*) from sports.inventory i join sports.variants v on v.id=i.variant_id where v.active and not v.unlimited_stock and i.on_hand-i.reserved<=i.low_threshold)
 ));
end $$;
revoke all on function public.sc_relatorio(date,date,text) from public,anon;
grant execute on function public.sc_relatorio(date,date,text) to authenticated;
notify pgrst,'reload schema';
commit;

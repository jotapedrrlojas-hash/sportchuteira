-- Visão geral do painel: o que precisa de ação agora, só com dados reais do banco.
-- Somente leitura. Mesmos perfis que já veem o resumo (superadmin, administrador, gerente, financeiro).
-- Rodar uma vez no SQL Editor do Supabase (pode repetir).
begin;
create or replace function public.sc_pendencias() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  perfil text;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'financeiro') then raise insufficient_privilege; end if;
  return jsonb_build_object(
    -- Pagos e ainda não separados: o mais antigo mostra há quanto tempo o cliente espera.
    'a_preparar', (select count(*) from sports.orders where status = 'confirmed'),
    'a_preparar_desde', (select min(p.paid_at) from sports.orders o join sports.payments p on p.order_id = o.id and p.status = 'paid' where o.status = 'confirmed'),
    'em_preparacao', (select count(*) from sports.orders where status = 'preparing'),
    'em_transporte', (select count(*) from sports.orders where status in ('shipped', 'in_transit')),
    'aguardando_pix', (select count(distinct o.id) from sports.orders o join sports.payments p on p.order_id = o.id
                       where o.status = 'awaiting_payment' and p.status = 'pending' and p.expires_at > now()),
    -- Eventos que o checkout marcou para conferência manual (valor divergente, pagamento após expirar etc.).
    'pagamentos_revisar', (select count(*) from sports.payment_events where event_type like 'review:%' and received_at > now() - interval '30 days'),
    'chamados_abertos', (select count(*) from sports.chamados where estado <> 'Concluído'),
    'skus_esgotados', (select count(*) from sports.variants v join sports.products pr on pr.id = v.product_id
                       left join sports.inventory i on i.variant_id = v.id
                       where v.active and pr.published_at is not null and not v.unlimited_stock and coalesce(i.on_hand - i.reserved, 0) <= 0),
    'pix_7d', jsonb_build_object(
      'gerados', (select count(*) from sports.payments where created_at > now() - interval '7 days'),
      'pagos', (select count(*) from sports.payments where created_at > now() - interval '7 days' and status = 'paid')),
    'ultimos_pagos', (select coalesce(jsonb_agg(to_jsonb(l) order by l.pago desc), '[]') from (
      select o.order_number::text numero, o.status, o.total_cents centavos, o.discount_cents desconto, p.provider gateway, p.paid_at pago
      from sports.payments p join sports.orders o on o.id = p.order_id
      where p.status = 'paid' order by p.paid_at desc nulls last limit 8) l)
  );
end $$;
revoke all on function public.sc_pendencias() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.sc_pendencias() from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.sc_pendencias() to authenticated; end if;
end $$;
notify pgrst, 'reload schema';
commit;

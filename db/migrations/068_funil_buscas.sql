-- Mantém a RPC da 019 e detalha os eventos de busca por termo.
begin;

create or replace function public.sc_funil(dias integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  inicio date;
  desde timestamptz;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if dias is null or dias not between 1 and 400 then raise exception 'Período inválido.'; end if;
  inicio := hoje - (dias - 1);
  desde := inicio::timestamp at time zone 'America/Sao_Paulo';

  with ev as (select * from sports.funnel_events where day >= inicio),
  uv as (select event, count(distinct (day, visitor))::int n from ev group by event),
  pagos as (
    select o.id, o.total_cents, (p.paid_at at time zone 'America/Sao_Paulo')::date dia
    from sports.orders o join lateral (
      select min(paid_at) paid_at from sports.payments where order_id = o.id and status = 'paid'
    ) p on p.paid_at is not null
    where p.paid_at >= desde
  )
  select jsonb_build_object(
    'dias', dias, 'inicio', inicio,
    'medindo_desde', (select min(day) from sports.funnel_events),
    'visitantes', (select count(distinct (day, visitor))::int from ev),
    'viram_produto', coalesce((select n from uv where event = 'view_item'), 0),
    'buscaram', coalesce((select n from uv where event = 'search'), 0),
    'adicionaram', coalesce((select n from uv where event = 'add_to_cart'), 0),
    'checkout', coalesce((select n from uv where event = 'begin_checkout'), 0),
    'pedidos_criados', (select count(*)::int from sports.orders where created_at >= desde),
    'pedidos_pagos', (select count(*)::int from pagos),
    'receita_centavos', (select coalesce(sum(total_cents), 0)::bigint from pagos),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia,
        'visitantes', (select count(distinct visitor) from ev where day = d.dia),
        'carrinho', (select count(distinct visitor) from ev where day = d.dia and event = 'add_to_cart'),
        'checkout', (select count(distinct visitor) from ev where day = d.dia and event = 'begin_checkout'),
        'pedidos', (select count(*) from pagos where pagos.dia = d.dia),
        'receita_centavos', (select coalesce(sum(total_cents), 0) from pagos where pagos.dia = d.dia)) order by d.dia), '[]')
      from (select generate_series(inicio, hoje, interval '1 day')::date dia) d),
    'buscas', (select coalesce(jsonb_agg(to_jsonb(b) order by b.vezes desc), '[]') from (
        select search_term termo, count(*)::int vezes, bool_or(results = 0) sem_resultado, min(results) resultados,
          count(*) filter (where results > 0)::int com_resultado_count,
          count(*) filter (where results = 0)::int sem_resultado_count,
          count(*) filter (where results is null)::int sem_informacao_count
        from ev where event = 'search' and search_term is not null group by search_term order by count(*) desc limit 15) b),
    'produtos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.visitantes desc), '[]') from (
        select product_slug slug, count(distinct (day, visitor)) filter (where event = 'view_item')::int visitantes,
          count(distinct (day, visitor)) filter (where event = 'add_to_cart')::int adicionaram
        from ev where product_slug is not null group by product_slug
        order by count(distinct (day, visitor)) filter (where event = 'view_item') desc limit 15) t)
  ) into r;
  return r;
end $$;
revoke all on function public.sc_funil(integer) from public;
grant execute on function public.sc_funil(integer) to authenticated;

notify pgrst, 'reload schema';
commit;

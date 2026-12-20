-- Diagnóstico de pagamento em Funil e conversão. Rodar no SQL Editor do Supabase depois da 065.
-- Só cria funções: nenhuma tabela ou dado é alterado. Sem ela, o painel funciona e só esta parte avisa que falta rodar.
-- Reversão: db/reverter/066_diagnostico_pagamento_down.sql.
--
-- Base: pedidos feitos na loja, pela data de CRIAÇÃO (horário de Brasília). Pago depois continua na turma do dia em que foi criado.
-- Ficam fora: Pix avulso (não tem pedido) e pedidos registrados à mão (036), que já nascem pagos e não passam pelo checkout.
-- "Com Iniciate checkout" = pedido com pelo menos uma tentativa em sports.payments (Pix gerado ou pagamento com cartão aberto).
-- O evento begin_checkout das visitas é anônimo e não guarda o pedido; por isso não entra aqui.
begin;

/** Uma linha por pedido da loja criado no intervalo. aprovado: houve pagamento confirmado, mesmo que estornado depois. */
create or replace function sports.diagnostico_pagamento(desde timestamptz, ate_ts timestamptz)
returns table (order_id uuid, manual boolean, com_checkout boolean, aprovado boolean, situacao text, motivo text)
language sql stable security definer set search_path = '' as $$
  with base as (
    select o.id, o.status::text pedido, t.tentativas, t.manual, t.pago, t.estornado,
           u.status::text ultimo, u.expires_at, u.provider_charge_id, u.metodo,
           -- O gateway avisou o vencimento antes do prazo local: é vencimento confirmado, não revisão.
           exists (select 1 from sports.payment_events e where e.payment_id = u.id
                     and e.event_type = 'review:provider-expiry-before-local-expiry') venceu_no_gateway,
           -- Mercado Pago recusou na hora: a cobrança local segue pendente para nova tentativa e a recusa fica no evento.
           -- Se uma nova tentativa entrou em análise, a cobrança ganhou o id real e a recusa antiga deixa de valer.
           u.provider_charge_id like 'mp-pendente:%' and exists (select 1 from sports.payment_events e where e.payment_id = u.id
                     and e.event_type like 'card_refused:%') recusa_na_hora,
           exists (select 1 from sports.payment_events e join sports.payments p on p.id = e.payment_id
                   where p.order_id = o.id and e.event_type like 'review:%'
                     and e.event_type <> 'review:provider-expiry-before-local-expiry') em_revisao
    from sports.orders o
    cross join lateral (
      select count(*) tentativas, coalesce(bool_and(p.provider = 'manual'), false) manual,
             coalesce(bool_or(p.status = 'paid'), false) pago, coalesce(bool_or(p.status = 'refunded'), false) estornado
      from sports.payments p where p.order_id = o.id) t
    left join lateral (
      select p.id, p.status, p.expires_at, p.provider_charge_id, sports.payment_method(p) metodo
      from sports.payments p where p.order_id = o.id order by p.created_at desc, p.id desc limit 1) u on true
    where o.created_at >= desde and o.created_at < ate_ts),
  classificado as (
    select b.*, case
      when (b.pago or b.estornado) and (b.pedido = 'refunded' or not b.pago) then 'estornado'
      when b.pago and b.pedido = 'cancelled' then 'cancelado'
      when b.pago then 'aprovado'
      when b.em_revisao then 'nao_identificado'
      when b.tentativas = 0 and b.pedido in ('awaiting_payment', 'cancelled') then 'sem_tentativa'
      when b.ultimo = 'cancelled' then 'cancelado'
      when b.metodo = 'cartao' and (b.ultimo = 'refused' or b.recusa_na_hora) then 'cartao_recusado'
      when b.metodo = 'pix' and (b.ultimo = 'expired' or b.ultimo = 'pending' and (b.expires_at <= now() or b.venceu_no_gateway)) then 'pix_vencido'
      when b.pedido = 'cancelled' then 'cancelado'
      when b.metodo = 'pix' and b.ultimo = 'pending' then 'pix_aberto'
      else 'nao_identificado' end sit
    from base b)
  select c.id, c.manual, c.tentativas > 0, c.pago or c.estornado, c.sit,
    case when c.sit = 'nao_identificado' then case
      when c.em_revisao then 'Pagamento em revisão: confira no gateway antes de cobrar'
      when c.tentativas = 0 then 'Pedido confirmado sem pagamento registrado'
      when c.metodo = 'cartao' and c.ultimo = 'expired' then 'Cartão não concluído: a sessão venceu'
      when c.metodo = 'cartao' and c.provider_charge_id like 'mp-pendente:%' then 'Cartão sem resultado gravado: o cliente não enviou o cartão ou a recusa é anterior ao registro'
      when c.metodo = 'cartao' then 'Cartão sem resposta final do gateway'
      when c.metodo = 'pix' and c.ultimo = 'refused' then 'Pix encerrado pelo gateway sem dizer o motivo'
      else 'Situação não reconhecida' end end
  from classificado c
$$;
revoke all on function sports.diagnostico_pagamento(timestamptz, timestamptz) from public, anon, authenticated;

/**
 * resumo  contagens do período (mesmos perfis do Funil e conversão; sem dado pessoal).
 * lista   pedidos de uma situação, com contato (só perfis do funil que já veem dados de clientes).
 */
create or replace function public.sc_diagnostico_pagamento(acao text, dados jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  perfil text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  inicio date := coalesce(nullif(dados->>'inicio', '')::date, hoje - 29);
  fim date := coalesce(nullif(dados->>'fim', '')::date, hoje);
  desde timestamptz;
  ate_ts timestamptz;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;
  if acao = 'lista' and perfil = 'marketing' then raise insufficient_privilege; end if;
  if fim < inicio or fim - inicio > 366 then raise exception 'Período inválido (até 1 ano).'; end if;
  desde := inicio::timestamp at time zone 'America/Sao_Paulo';
  ate_ts := (fim + 1)::timestamp at time zone 'America/Sao_Paulo';

  if acao = 'resumo' then
    select jsonb_build_object('inicio', inicio, 'fim', fim,
      'criados', count(*) filter (where not d.manual),
      'com_checkout', count(*) filter (where not d.manual and d.com_checkout),
      'aprovados', count(*) filter (where not d.manual and d.aprovado),
      'manuais', count(*) filter (where d.manual),
      'situacoes', jsonb_build_object(
        'aprovado', count(*) filter (where not d.manual and d.situacao = 'aprovado'),
        'pix_aberto', count(*) filter (where not d.manual and d.situacao = 'pix_aberto'),
        'pix_vencido', count(*) filter (where not d.manual and d.situacao = 'pix_vencido'),
        'cartao_recusado', count(*) filter (where not d.manual and d.situacao = 'cartao_recusado'),
        'sem_tentativa', count(*) filter (where not d.manual and d.situacao = 'sem_tentativa'),
        'cancelado', count(*) filter (where not d.manual and d.situacao = 'cancelado'),
        'estornado', count(*) filter (where not d.manual and d.situacao = 'estornado'),
        'nao_identificado', count(*) filter (where not d.manual and d.situacao = 'nao_identificado')))
      into r from sports.diagnostico_pagamento(desde, ate_ts) d;
    return r;

  elsif acao = 'lista' then
    if coalesce(dados->>'situacao', '') not in ('pix_aberto', 'pix_vencido', 'cartao_recusado', 'sem_tentativa', 'cancelado', 'estornado', 'nao_identificado') then
      raise exception 'Situação inválida.';
    end if;
    -- Mesmos campos da lista de Pedidos não pagos (051), mais a situação do pagamento e o motivo.
    select coalesce(jsonb_agg(to_jsonb(t) order by t.criado desc), '[]') into r from (
      select o.order_number numero, o.status, o.total_cents total, o.created_at criado, d.situacao, d.motivo,
             k.buyer_name nome, k.buyer_phone telefone, k.buyer_email email,
             (select string_agg(i.product_snapshot || ' (' || i.size_snapshot || ')', ', ' order by i.product_snapshot)
              from sports.order_items i where i.order_id = o.id) itens,
             exists (select 1 from sports.orders o2 where o2.customer_id = o.customer_id and o2.id <> o.id
                       and o2.created_at > o.created_at and o2.created_at < o.created_at + interval '7 days'
                       and o2.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered')) recuperado
      from sports.diagnostico_pagamento(desde, ate_ts) d join sports.orders o on o.id = d.order_id
      left join sports.order_private_details k on k.order_id = o.id
      where not d.manual and d.situacao = dados->>'situacao'
      order by o.created_at desc limit 300) t;
    return jsonb_build_object('inicio', inicio, 'fim', fim, 'situacao', dados->>'situacao', 'lista', r);
  end if;
  raise exception 'Ação desconhecida.';
end $$;
revoke all on function public.sc_diagnostico_pagamento(text, jsonb) from public, anon;
grant execute on function public.sc_diagnostico_pagamento(text, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;

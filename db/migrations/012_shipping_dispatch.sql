-- 012 — Envio de pedidos à Rastrocode e fila de comunicações pós-venda.
-- Requer 001_base.sql. Pode ser rodada de novo (IF NOT EXISTS): a 036 também cria notification_outbox. Não altera status de pedidos: o envio só passa a
-- "shipped" por confirmação operacional real, nunca pela simples requisição.
BEGIN;

CREATE TABLE IF NOT EXISTS sports.shipping_dispatches (
  order_id uuid PRIMARY KEY REFERENCES sports.orders,
  provider text NOT NULL DEFAULT 'rastrocode' CHECK (provider = 'rastrocode'),
  -- pending: aguardando envio · sending: requisição em andamento
  -- accepted: provedor respondeu com sucesso (não significa "enviado")
  -- retry: falha sem processamento (429/503), nova tentativa segura
  -- needs_review: resultado incerto (timeout, erro 5xx, rede) — conferir no painel
  --               da Rastrocode antes de reenviar, para não duplicar o pedido
  -- rejected: provedor recusou os dados (4xx) — corrigir e reenfileirar manualmente
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','sending','accepted','retry','needs_review','rejected')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{1,40}$'),
  -- Resposta do provedor, já reduzida e sem cabeçalhos/credenciais.
  provider_response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  CHECK (state <> 'accepted' OR accepted_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS shipping_dispatch_due ON sports.shipping_dispatches(next_attempt_at) WHERE state IN ('pending','retry');

CREATE TABLE IF NOT EXISTS sports.notification_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES sports.orders,
  event text NOT NULL CHECK (event IN (
    'payment_confirmed','preparing','shipped','tracking_available','in_transit',
    'delivered','return_requested','support_requested','review_request')),
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sent','skipped','failed')),
  reason text CHECK (reason IS NULL OR reason ~ '^[a-z0-9_]{1,40}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  -- Uma mensagem por evento, pedido e canal: impede envios repetidos.
  UNIQUE (order_id, event, channel)
);

REVOKE ALL ON sports.shipping_dispatches, sports.notification_outbox FROM PUBLIC;
COMMIT;

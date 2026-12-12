-- Pix avulso: cobranças Pix geradas no painel (Vendas → Gerar Pix), com valor escolhido, pelo Mercado Pago.
-- Rodar uma vez no SQL Editor do Supabase (pode repetir sem efeito colateral). Aditiva: não mexe em pedidos.
--
-- Cada cobrança vira uma order no Mercado Pago com external_reference "avulso-<id>". A situação (pago, expirado…)
-- só muda depois de reler a order na API do Mercado Pago (webhook "Order" ou botão "Atualizar" no painel).
-- Acesso só pelo servidor da loja (rotas /api/painel/pix-avulso); o painel não lê a tabela direto.
CREATE TABLE IF NOT EXISTS sports.pix_avulso (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'mercadopago',
  provider_order_id text UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 100 AND 5000000),
  description text NOT NULL CHECK (length(description) BETWEEN 3 AND 150),
  payer_name text CHECK (length(payer_name) <= 120),
  payer_email text NOT NULL CHECK (length(payer_email) <= 160),
  status text NOT NULL DEFAULT 'creating' CHECK (status IN ('creating', 'pending', 'paid', 'expired', 'cancelled', 'refunded', 'failed')),
  pix_code text CHECK (length(pix_code) <= 1000),
  expires_at timestamptz,
  paid_at timestamptz,
  created_by uuid REFERENCES sports.admins(subject_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pix_avulso_recentes ON sports.pix_avulso (created_at DESC);
REVOKE ALL ON sports.pix_avulso FROM PUBLIC;

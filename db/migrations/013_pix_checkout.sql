BEGIN;

-- Dados da cobrança Pix exibidos ao comprador (código copia e cola e QR Code).
-- Não são segredos: valem só para pagar este pedido, e só o navegador que criou o pedido os vê.
ALTER TABLE sports.payments ADD COLUMN IF NOT EXISTS pix_code text CHECK (length(pix_code) <= 1000);
ALTER TABLE sports.payments ADD COLUMN IF NOT EXISTS pix_qr_data_uri text CHECK (length(pix_qr_data_uri) <= 200000);
CREATE INDEX IF NOT EXISTS payments_order_created ON sports.payments(order_id, created_at DESC);

COMMIT;

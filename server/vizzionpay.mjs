/**
 * Gateway VizzionPay (Pix) — gateway principal da loja.
 *
 * Fonte: https://app.vizzionpay.com.br/docs/v1/llms-full.txt (lida em 07/12/2026).
 * A API é a mesma plataforma da OmegaPay (server/omegapay.mjs), com outro endereço:
 *   - Base: https://app.vizzionpay.com.br/api/v1 — cabeçalhos x-public-key e x-secret-key.
 *   - POST /gateway/pix/receive { identifier, amount (REAIS), shippingFee?, client{name,email,phone,document},
 *       products?[{id,name,quantity,price,physical}], metadata?, callbackUrl? }
 *     200: { transactionId, status OK|FAILED|PENDING|REJECTED|CANCELED, pix{ code, image?, base64 (obsoleto, vazio), expiresAt } }
 *   - GET /gateway/transactions?id=… ou ?clientIdentifier=… →
 *     { id, clientIdentifier, currency, amount, chargeAmount, status PENDING|COMPLETED|FAILED|REFUNDED|CHARGED_BACK|EXPIRED, payedAt }
 *   - Webhook (callbackUrl): { event: TRANSACTION_PAID|…, token, transaction{ id, identifier, status } }
 *   - A documentação cita bloqueio de consultas repetidas (polling) com TOO_MANY_REQUESTS: consultar só como reserva.
 *   - Nenhum valor máximo por cobrança está documentado: a VizzionPay atende pedidos de qualquer valor.
 * O webhook segue a mesma regra da OmegaPay: o corpo nunca é prova; só dispara uma consulta autenticada.
 */
import { createOmegaPayClient, createOmegaPayWebhook } from './omegapay.mjs';

export const VIZZIONPAY_API = 'https://app.vizzionpay.com.br';

/** Cliente Pix da VizzionPay (null se as chaves forem inválidas). */
export function createVizzionPayClient({ publicKey, secretKey, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  return createOmegaPayClient({ publicKey, secretKey, fetchImpl, timeoutMs, baseUrl: VIZZIONPAY_API, maxCents: Number.POSITIVE_INFINITY, provider: 'vizzionpay' });
}

/** Rota do webhook: POST /webhooks/vizzionpay/:token (token = VIZZIONPAY_WEBHOOK_TOKEN). */
export function createVizzionPayWebhook(options) {
  if (options?.client && options.client.provider !== 'vizzionpay') throw new Error('VizzionPay: cliente de outro gateway');
  return createOmegaPayWebhook(options);
}

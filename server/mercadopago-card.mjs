// Mercado Pago — cartão de crédito (Checkout Transparente com o Card Payment Brick).
// O cartão é digitado nos campos seguros do Mercado Pago (iframes) e vira um token de uso único; a loja só
// recebe esse token e cria uma order em POST /v1/orders (Checkout API via Orders) com o TOTAL DO PEDIDO gravado no banco.
// Confirmação: resposta da criação + webhook (tópico Order) + consulta na página do pedido, sempre relendo a order
// em GET /v1/orders/{id} e passando pelo mesmo applyVerifiedCharge do Pix/Stripe.
// Docs: https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/card-payment-brick/introduction
//       https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/overview
//       https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks
// Checkout Pro (padrão, MERCADOPAGO_CARTAO=pro): a loja cria a order com processing_mode "manual" e leva o cliente ao checkout_url;
// o cartão é digitado na página do Mercado Pago. MERCADOPAGO_CARTAO=site volta ao formulário dentro da loja.
//       https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-orders/create-order
// Pix: mesma API (payment_method pix/bank_transfer); a order nasce action_required/waiting_transfer com o código
// copia e cola em transactions.payments[0].payment_method.qr_code e vira processed/accredited quando o Pix cai.
//       https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/websites/pix
import express from 'express';
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import QRCode from 'qrcode';

const API = 'https://api.mercadopago.com';
/** Prefixo do provider_charge_id enquanto o cliente ainda não pagou (o id real só existe depois do pagamento). */
export const MP_PLACEHOLDER = 'mp-pendente:';

/** Lê a configuração do ambiente. Sem chave pública e access token, o cartão via Mercado Pago fica desligado. */
export function mercadoPagoSettings(env) {
  const publicKey = env.MERCADOPAGO_PUBLIC_KEY?.trim();
  const accessToken = env.MERCADOPAGO_ACCESS_TOKEN?.trim();
  const webhookSecret = env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || null;
  if (!publicKey && !accessToken) return { error: 'faltam MERCADOPAGO_PUBLIC_KEY e MERCADOPAGO_ACCESS_TOKEN' };
  if (!/^(APP_USR|TEST)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(publicKey ?? '')) return { error: 'MERCADOPAGO_PUBLIC_KEY inválida' };
  const token = /^(APP_USR|TEST)-\d{6,20}-\d{6}-[0-9a-f]{32}-(\d{4,20})$/i.exec(accessToken ?? '');
  if (!token) return { error: 'MERCADOPAGO_ACCESS_TOKEN inválido' };
  if (publicKey.split('-')[0] !== token[1]) return { error: 'chave pública e access token do Mercado Pago são de tipos diferentes (TEST/APP_USR)' };
  if (webhookSecret && webhookSecret.length < 16) return { error: 'MERCADOPAGO_WEBHOOK_SECRET inválida' };
  // O access token termina no ID da conta (collector); cada pagamento lido precisa ser desta conta.
  // 3DS: o Mercado Pago só pede confirmação ao banco nas compras que ele considera de risco. MERCADOPAGO_3DS=desligado volta ao fluxo sem 3DS.
  const tresDs = env.MERCADOPAGO_3DS?.trim().toLowerCase() || 'ligado';
  if (!['ligado', 'desligado'].includes(tresDs)) return { error: 'MERCADOPAGO_3DS inválida (use ligado ou desligado)' };
  const cartao = env.MERCADOPAGO_CARTAO?.trim().toLowerCase() || 'pro';
  if (!['pro', 'site'].includes(cartao)) return { error: 'MERCADOPAGO_CARTAO inválida (use pro ou site)' };
  return { pro: cartao === 'pro', publicKey, accessToken, webhookSecret, collectorId: token[2], origin: new URL(env.APP_ORIGIN).origin, threeDs: tresDs === 'ligado' };
}

const toCents = (s) => (typeof s === 'string' && /^\d{1,9}\.\d{2}$/.test(s) ? Number(s.replace('.', '')) : NaN);
const toAmount = (cents) => (cents / 100).toFixed(2);
/** Validade do Pix em duração ISO 8601 (PT30M, PT2H, P3D). */
const isoDuration = (min) => (min % 1440 === 0 ? `P${min / 1440}D` : min % 60 === 0 ? `PT${min / 60}H` : `PT${min}M`);
/** Endereço no formato da order, nos limites da referência (POST /v1/orders). Campo vazio não vai. */
function mpAddress(a) {
  if (!a?.zipcode) return null;
  const campos = { zip_code: [a.zipcode, 20], street_name: [a.street, 100], street_number: [a.number, 10], neighborhood: [a.neighborhood, 55],
    city: [a.city, 40], state: [a.state, 2], complement: [a.complement, 60] };
  return Object.fromEntries(Object.entries(campos).map(([k, [v, max]]) => [k, String(v ?? '').trim().slice(0, max)]).filter(([, v]) => v));
}
/**
 * Produtos da order. O Mercado Pago recusa a order (400 order_items_total_amount_mismatch) se a soma dos itens não for o total:
 * o frete vai como item e o desconto sai do preço de cada unidade, em proporção. Brindes (R$ 0) não entram.
 * Sem fechar a conta, devolve [] e a order segue sem itens.
 */
export function orderItems({ items = [], shippingCents = 0, totalCents }) {
  const units = items.filter((i) => i.unit_price_cents > 0).flatMap((i) => Array.from({ length: i.quantity }, () => i));
  const bruto = units.reduce((s, i) => s + i.unit_price_cents, 0), liquido = totalCents - shippingCents;
  if (!units.length || !(shippingCents >= 0) || liquido <= 0 || liquido > bruto) return [];
  const lines = [];
  let acumulado = 0, usado = 0;
  for (const i of units) {
    acumulado += i.unit_price_cents;
    const cents = Math.round((acumulado * liquido) / bruto) - usado;
    if (cents <= 0) return [];
    usado += cents;
    const last = lines.at(-1);
    if (last?.item === i && last.cents === cents) last.quantity += 1;
    else lines.push({ item: i, cents, quantity: 1 });
  }
  const out = lines.map(({ item: i, cents, quantity }) => ({
    external_code: String(i.sku ?? '').slice(0, 30) || undefined, title: `${i.name}${i.size ? ' nº ' + i.size : ''}`.slice(0, 120),
    description: `${i.name}${i.size ? ', numeração ' + i.size : ''}`.slice(0, 256), category_id: 'sports', quantity, unit_price: toAmount(cents) }));
  if (shippingCents > 0) out.push({ title: 'Frete', quantity: 1, unit_price: toAmount(shippingCents) });
  return out.length <= 100 ? out : [];
}
const ORDER_ID = /^ORD[A-Z0-9]{8,60}$/;
// Situação da order (Checkout API via Orders). processed = pago; failed = recusado; in_review = em análise antifraude (nem pago, nem recusado).
// https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/status/order-status
const STATUS = { processed: 'paid', created: 'pending', processing: 'pending', in_review: 'pending', action_required: 'pending',
  failed: 'refused', canceled: 'cancelled', cancelled: 'cancelled', expired: 'expired', refunded: 'refunded', charged_back: 'refunded' };

/** Página https do próprio Mercado Pago, ou null. */
function mpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && /^([a-z0-9-]+\.)*mercadopago\.com(\.br)?$/.test(u.hostname) && !u.username ? u.href : null;
  } catch { return null; }
}
/** Endereço da tela de confirmação do banco (3DS). */
function challengeUrl(o, pay) {
  if (o.status !== 'action_required' || (pay.status_detail ?? o.status_detail) !== 'pending_challenge') return null;
  return mpUrl(pay.payment_method?.transaction_security?.url);
}

/** Converte a order (lida na API do Mercado Pago) no formato verificado usado pelo pedido. */
export function paymentSnapshot(o, observedAt = new Date()) {
  const pay = o.transactions?.payments?.[0] ?? {};
  let status = STATUS[o.status] ?? 'unknown';
  if (status === 'paid' && o.status_detail !== 'accredited') status = 'pending';
  const updated = Date.parse(o.last_updated_date ?? '');
  const paidAt = status === 'paid' || status === 'refunded'
    ? new Date(Math.min(observedAt.getTime(), Number.isFinite(updated) ? updated : observedAt.getTime())).toISOString() : null;
  const type = pay.payment_method?.type;
  // Checkout Pro: só o fluxo de cartão da loja cria orders "manual". Vale como cartão mesmo sem pagamento ainda (order recém-criada).
  const pro = o.processing_mode === 'manual';
  // O cliente ainda precisa agir na página do Mercado Pago (não pagou, ou o banco pediu confirmação lá).
  const aguardando = pro && ['created', 'action_required'].includes(o.status);
  const method = pro || ['credit_card', 'debit_card', 'prepaid_card'].includes(type) ? 'card' : pay.payment_method?.id === 'pix' ? 'pix' : String(type ?? 'desconhecido');
  return {
    provider: 'mercadopago', merchantId: 'mercadopago', method, chargeId: String(o.id),
    orderId: o.external_reference || null, collectorId: o.user_id != null ? String(o.user_id) : null,
    currency: String(o.currency ?? '').toUpperCase(), amountCents: toCents(o.total_amount),
    status, paidAt, providerStatus: `${o.status}.${pay.status_detail ?? o.status_detail ?? ''}`.slice(0, 80),
    refundedAmountCents: status === 'refunded' ? toCents(o.total_amount) : 0, statusDetail: pay.status_detail ?? o.status_detail ?? '',
    // Aguardando o cliente confirmar com o banco (3DS): prazo de 40 minutos do Mercado Pago.
    pro, aguardando, checkoutUrl: aguardando ? mpUrl(o.checkout_url) : null,
    challenge: !pro && method === 'card' && o.status === 'action_required' && (pay.status_detail ?? o.status_detail) === 'pending_challenge',
    challengeUrl: pro ? null : challengeUrl(o, pay),
  };
}

/** Mensagem ao cliente para cada motivo de recusa (status_detail do Mercado Pago, com ou sem o prefixo cc_rejected_). */
export function rejectionMessage(detail) {
  const m = {
    bad_filled_card_number: 'Confira o número do cartão.',
    bad_filled_date: 'Confira a data de validade do cartão.',
    bad_filled_security_code: 'Confira o código de segurança (CVV) do cartão.',
    bad_filled_other: 'Confira os dados do cartão.',
    bad_filled_card_data: 'Confira os dados do cartão.',
    insufficient_amount: 'O cartão não tem limite suficiente. Tente outro cartão ou pague com Pix.',
    call_for_authorize: 'O banco pediu autorização para este pagamento. Ligue para a central do cartão e tente de novo, ou use outro cartão.',
    card_disabled: 'O cartão está inativo. Ative-o com o banco ou use outro cartão.',
    duplicated_payment: 'Já existe um pagamento igual com este cartão. Se não recebeu a confirmação, fale com o atendimento.',
    max_attempts: 'Limite de tentativas atingido. Use outro cartão ou pague com Pix.',
    max_attempts_exceeded: 'Limite de tentativas atingido. Use outro cartão ou pague com Pix.',
    card_error: 'O cartão não pôde ser processado. Tente outro cartão.',
    high_risk: 'O pagamento não passou na análise de segurança do Mercado Pago. Não tente de novo com o mesmo cartão agora: pague com Pix ou use outro cartão.',
    required_call_for_authorize: 'O banco pediu autorização para este pagamento. Ligue para a central do cartão e tente de novo, ou use outro cartão.',
    rejected_by_issuer: 'O banco do cartão não autorizou o pagamento. Fale com o banco, use outro cartão ou pague com Pix.',
    '3ds_challenge_failed': 'O banco não confirmou a sua identidade. Tente de novo, use outro cartão ou pague com Pix.',
    '3ds_challenge': 'O banco não confirmou a sua identidade. Tente de novo, use outro cartão ou pague com Pix.',
    '3ds_challenge_expired': 'O tempo para confirmar com o banco terminou. Você pode tentar de novo.',
    invalid_installments: 'O cartão não aceita esse número de parcelas. Escolha outro.',
  };
  return m[String(detail ?? '').replace(/^cc_rejected_/, '')] ?? 'O pagamento com cartão não foi aprovado. Tente outro cartão ou pague com Pix.';
}

/**
 * Cliente usado pelo checkout da loja. Usa a Checkout API via Orders (POST /v1/orders), o modelo das aplicações
 * "Checkout Transparente" novas; nelas o antigo POST /v1/payments responde 401 "Unauthorized use of live credentials".
 */
export function createMercadoPagoCardClient({ accessToken, publicKey, collectorId, threeDs = false, pro = false, fetchImpl = fetch, now = () => new Date() }) {
  async function call(path, { method = 'GET', body, idempotencyKey, headers } = {}) {
    let res;
    try {
      res = await fetchImpl(API + path, {
        method, signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}), ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}), ...(headers ?? {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (cause) {
      throw Object.assign(new Error('Mercado Pago fora do ar'), { code: 'MP_NETWORK', retryable: true, cause });
    }
    const json = await res.json().catch(() => null);
    // Order recusada: 402 com a order (status failed) em "data".
    if (res.status === 402 && json?.data?.id) return json.data;
    if (!res.ok) {
      const e = json?.errors?.[0] ?? json?.cause?.[0];
      throw Object.assign(new Error('Mercado Pago recusou a requisição'), {
                // Só código e nome do campo recusado (sem valores), para o log.
        code: 'MP_HTTP_' + res.status, retryable: res.status >= 500,
        detail: [e?.code ?? json?.error ?? '', ...(e?.details ?? [])].map((d) => String(d).split(':')[0]).join(' ').slice(0, 160) });
    }
    return json;
  }
  /** Só aceita orders recebidas por esta conta. */
  const own = (snap) => {
    if (snap.collectorId && snap.collectorId !== collectorId) throw Object.assign(new Error('order de outra conta'), { code: 'MP_COLLECTOR' });
    return snap;
  };
  /** Pagador, entrega e histórico: dados reais do pedido, que ajudam o antifraude. */
  const buyerData = (buyer, identification) => {
    const [first, ...rest] = String(buyer.name ?? '').trim().split(/\s+/);
    const phone = String(buyer.phone ?? '').replace(/\D/g, '');
    const address = mpAddress(buyer.address);
    return {
      payer: {
        email: buyer.email,
        ...(first ? { first_name: first.slice(0, 60), ...(rest.length ? { last_name: rest.join(' ').slice(0, 60) } : {}) } : {}),
        ...(identification ? { identification } : {}),
        ...(phone.length >= 10 ? { phone: { area_code: phone.slice(0, 2), number: phone.slice(2) } } : {}),
        ...(address ? { address } : {}),
      },
      // Dados recomendados pelo Mercado Pago para lojas de vestuário (melhoram a análise antifraude): entrega e produtos.
      // https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/improve-payment-approval/industry-data
      ...(address ? { shipment: { address } } : {}),
      // Histórico real do cliente na loja (a API só aceita estas chaves com ponto, não objetos aninhados).
      // Cadastro desconhecido: a data não vai.
      ...(buyer.historyKnown ? { additional_info: {
        ...(buyer.since ? { 'payer.registration_date': new Date(buyer.since).toISOString() } : {}),
        'payer.is_first_purchase_online': !buyer.lastPurchase,
        ...(buyer.lastPurchase ? { 'payer.last_purchase': new Date(buyer.lastPurchase).toISOString() } : {}) } } : {}),
    };
  };
  /** Cria a order. Resposta perdida: reenvia uma vez com a MESMA chave de idempotência (o Mercado Pago devolve a mesma order). */
  const postOrder = async (body, idempotencyKey, headers) => {
    const send = () => call('/v1/orders', { method: 'POST', body, idempotencyKey, headers });
    try { return await send(); }
    catch (error) { if (!error.retryable) throw error; return send(); }
  };
  // Device ID (impressão digital do dispositivo): enviado ao antifraude do Mercado Pago para reduzir recusas de pagamentos legítimos.
  // https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-orders/payment-management/improve-payment-approval/recommendations
  const deviceHeader = (id) => (id ? { 'X-meli-session-id': id } : undefined);
  const isPlaceholder = (id) => String(id ?? '').startsWith(MP_PLACEHOLDER);
  return {
    provider: 'mercadopago', label: 'Mercado Pago', publicKey, pro,
    /**
     * Checkout Pro: cria a order e devolve o snapshot com checkoutUrl (página do Mercado Pago onde o cliente paga).
     * Só cartão de crédito: Pix continua na loja. Uma recusa pode ser refeita lá mesmo, na mesma order.
     */
    async createCheckout({ order, items = [], buyer = {}, cpf = null, returnUrl, maxInstallments = 12, expiresInMinutes = 30, deviceId = null }) {
      const produtos = orderItems({ items, shippingCents: order.shipping_cents ?? 0, totalCents: order.total_cents });
      // Sem "shipment": com ele a API responde 201 mas não devolve o checkout_url (testado em 25/12/2026). O endereço vai em payer.
      const { shipment: _entrega, ...comprador } = buyerData(buyer, null);
      const doc = String(cpf ?? '').replace(/\D/g, '');
      return own(paymentSnapshot(await postOrder({
        type: 'online', processing_mode: 'manual', capture_mode: 'automatic_async',
        total_amount: toAmount(order.total_cents), external_reference: order.id,
        description: `Pedido ${order.order_number} SportsChuteiras`, expiration_time: isoDuration(expiresInMinutes),
        ...comprador,
        // Entrega (dados de indústria, vestuário): frete pago = expresso, a mesma regra do envio (migração 014). A loja não tem retirada.
        additional_info: { ...comprador.additional_info, 'shipment.express': (order.shipping_cents ?? 0) > 0, 'shipment.local_pickup': false },
        payer: { ...comprador.payer, ...(doc.length === 11 ? { identification: { type: 'CPF', number: doc } } : {}) },
        ...(produtos.length ? { items: produtos } : {}),
        config: {
          statement_descriptor: 'SPORTSCHUTEIRAS',
          online: { success_url: returnUrl, pending_url: returnUrl, failure_url: returnUrl, auto_return: 'all', retries: { allowed: true } },
          payment_method: { not_allowed_types: ['ticket', 'bank_transfer', 'atm', 'digital_currency', 'account_money', 'debit_card'], max_installments: maxInstallments },
        },
      }, randomUUID(), deviceHeader(deviceId)), now()));
    },
    /**
     * Cria a order com o token do cartão. O valor é sempre o total do pedido (o do navegador é ignorado).
     * form: { token, payment_method_id, payment_type_id, issuer_id, installments, payer: { identification: { type, number } } }
     * Se a resposta se perder, reenvia com a MESMA chave de idempotência: o Mercado Pago devolve a mesma order.
     */
    async createPayment({ order, items = [], buyer = {}, form, idempotencyKey, deviceId = null }) {
      const amount = toAmount(order.total_cents);
      const produtos = orderItems({ items, shippingCents: order.shipping_cents ?? 0, totalCents: order.total_cents });
      const body = {
        type: 'online', processing_mode: 'automatic',
        // 3DS só quando o Mercado Pago vê risco: o banco pode pedir confirmação ao cliente (order action_required/pending_challenge).
        ...(threeDs ? { capture_mode: 'automatic_async', config: { online: { transaction_security: { validation: 'on_fraud_risk', liability_shift: 'required' } } } } : {}),
        total_amount: amount, external_reference: order.id,
        description: `Pedido ${order.order_number} SportsChuteiras`,
        ...buyerData(buyer, form.payer?.identification),
        ...(produtos.length ? { items: produtos } : {}),
        transactions: { payments: [{ amount, payment_method: {
          id: form.payment_method_id, type: form.payment_type_id || 'credit_card', token: form.token, installments: form.installments,
          statement_descriptor: 'SPORTSCHUTEIRAS' } }] },
      };
      return own(paymentSnapshot(await postOrder(body, idempotencyKey, deviceHeader(deviceId)), now()));
    },
    async findPayment(id) {
      if (!ORDER_ID.test(String(id))) return null;
      return own(paymentSnapshot(await call('/v1/orders/' + id), now()));
    },
    /** Cancela uma order ainda não paga (ex.: o cliente desistiu da confirmação do banco) e devolve a situação real, relida na API. */
    async cancelPayment(id) {
      if (!ORDER_ID.test(String(id))) return null;
      try { await call(`/v1/orders/${id}/cancel`, { method: 'POST', idempotencyKey: 'cancelar-' + id }); }
      catch (error) { if (error.code !== 'MP_HTTP_409') throw error; } // já paga, recusada ou cancelada: vale o que a API disser
      return this.findPayment(id);
    },
    /** Orders deste pedido nos últimos 3 dias (a busca do Mercado Pago pode demorar a indexar). */
    async searchByOrder(orderId) {
      const end = now(), begin = new Date(end.getTime() - 3 * 86_400_000);
      const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
      const json = await call(`/v1/orders?external_reference=${encodeURIComponent(orderId)}&begin_date=${iso(begin)}&end_date=${iso(end)}`);
      return (json?.data ?? []).map((o) => paymentSnapshot(o, now())).filter((c) => !c.collectorId || c.collectorId === collectorId);
    },
    /**
     * Pix (mesma interface dos outros gateways Pix do checkout). Valor sempre o total do pedido gravado no banco.
     * Resposta perdida: reenvia uma vez com a MESMA chave de idempotência (o Mercado Pago devolve a mesma order).
     */
    async createPix({ amountCents, reference, description, customer = {}, expiresInMinutes = 30 }) {
      if (!Number.isSafeInteger(expiresInMinutes) || expiresInMinutes < 30 || expiresInMinutes > 30 * 1440) throw Object.assign(new Error('validade inválida'), { code: 'MP_PIX_EXPIRY' });
      if (!Number.isSafeInteger(amountCents) || amountCents < 1) throw Object.assign(new Error('valor inválido'), { code: 'MP_PIX_AMOUNT' });
      const [first, ...rest] = String(customer.name ?? '').trim().split(/\s+/);
      const cpf = String(customer.document ?? '').replace(/\D/g, '');
      const amount = toAmount(amountCents);
      const body = {
        type: 'online', processing_mode: 'automatic', total_amount: amount, external_reference: reference,
        ...(description ? { description: String(description).slice(0, 150) } : {}),
        payer: { email: customer.email,
          ...(first ? { first_name: first.slice(0, 60), ...(rest.length ? { last_name: rest.join(' ').slice(0, 60) } : {}) } : {}),
          ...(cpf.length === 11 || cpf.length === 14 ? { identification: { type: cpf.length === 11 ? 'CPF' : 'CNPJ', number: cpf } } : {}) },
        transactions: { payments: [{ amount, payment_method: { id: 'pix', type: 'bank_transfer' }, expiration_time: isoDuration(expiresInMinutes) }] },
      };
      const idempotencyKey = randomUUID();
      let json;
      try {
        json = await call('/v1/orders', { method: 'POST', body, idempotencyKey });
      } catch (error) {
        if (!error.retryable) throw error;
        json = await call('/v1/orders', { method: 'POST', body, idempotencyKey });
      }
      const snap = own(paymentSnapshot(json, now()));
      const pay = json?.transactions?.payments?.[0];
      const code = pay?.payment_method?.qr_code;
      if (snap.method !== 'pix' || snap.orderId !== reference || typeof code !== 'string' || !code.startsWith('000201') || code.length > 1000) {
        throw Object.assign(new Error('resposta inesperada do Mercado Pago'), { code: 'MP_PIX_RESPONSE' });
      }
      const expires = Date.parse(pay.date_of_expiration ?? '');
      return {
        chargeId: snap.chargeId, reference, amountCents: snap.amountCents, pixCode: code,
        // QR Code gerado aqui a partir do copia e cola (não exibimos imagem vinda de fora).
        qrCodeDataUri: await QRCode.toDataURL(code, { margin: 1, width: 240, errorCorrectionLevel: 'M' }),
        expiresAt: Number.isFinite(expires) ? new Date(expires).toISOString() : null,
      };
    },
    // Mesmo nome dos clientes Pix: a página do pedido passa o pagamento atual.
    // Sem pagamento (resposta da criação do Pix perdida): procura a order Pix deste pedido.
    async findByReference(orderId, pay) {
      if (!pay) return (await this.searchByOrder(orderId)).find((c) => c.method === 'pix' && ['paid', 'pending'].includes(c.status)) ?? null;
      if (!pay.provider_charge_id) return null;
      if (!isPlaceholder(pay.provider_charge_id)) return this.findPayment(pay.provider_charge_id);
      // Ainda sem id: uma order aprovada cuja resposta se perdeu aparece na busca pelo pedido.
      return (await this.searchByOrder(orderId)).find((c) => c.method === 'card' && ['paid', 'pending'].includes(c.status)) ?? null;
    },
  };
}

/**
 * Confere a assinatura x-signature do webhook (HMAC-SHA256 do manifesto id/request-id/ts com a chave secreta).
 * https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks
 */
export function validWebhookSignature({ secret, signature, requestId, dataId, nowMs = Date.now(), toleranceMs = 24 * 3_600_000 }) {
  const parts = Object.fromEntries(String(signature ?? '').split(',').map((kv) => kv.split('=').map((s) => s.trim())));
  if (!parts.ts || !/^[0-9a-f]{64}$/i.test(parts.v1 ?? '')) return false;
  const ts = Number(parts.ts);
  const tsMs = ts > 1e12 ? ts : ts * 1000;
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > toleranceMs) return false;
  let manifest = '';
  if (dataId) manifest += `id:${String(dataId).toLowerCase()};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest();
  return timingSafeEqual(expected, Buffer.from(parts.v1, 'hex'));
}


/**
 * Resultado de cada aviso no log, sem dados do comprador: rejeitado (assinatura), ignorado (outro evento, id de simulação ou
 * order inexistente), processado (mudou o pagamento), sem_mudanca (repetido ou ainda pendente) e erro (o Mercado Pago reenvia).
 */
/** Webhook POST /webhooks/mercadopago (tópico "Order"): valida a assinatura (se configurada) e relê a order na API. */
export function createMercadoPagoWebhook({ client, secret, onVerifiedCharge, log = console.error, info = console.log, waitMs = 1500 }) {
  const router = express.Router();
  // Order que a API diz não existir: tenta de novo uma vez (pode ter acabado de nascer) antes de ignorar.
  const lerOrder = async (id) => {
    try { return await client.findPayment(id); }
    catch (error) {
      if (error?.code !== 'MP_HTTP_404') throw error;
      await new Promise((r) => setTimeout(r, waitMs));
      return client.findPayment(id);
    }
  };
  router.post('/webhooks/mercadopago', express.json({ limit: '64kb', type: '*/*' }), async (req, res) => {
    const type = req.query.type ?? req.query.topic ?? req.body?.type ?? req.body?.topic;
    const dataId = String(req.query['data.id'] ?? req.query.id ?? req.body?.data?.id ?? '');
    if (secret && !validWebhookSignature({ secret, signature: req.get('x-signature'), requestId: req.get('x-request-id'), dataId })) {
      log('mercadopago.webhook.rejeitado', req.get('x-signature') ? 'assinatura' : 'sem_assinatura');
      return res.status(401).send('assinatura inválida');
    }
    const ignorado = (motivo) => { info('mercadopago.webhook.ignorado', motivo); return res.sendStatus(200); };
    if (type !== 'order') return ignorado('outro_evento');
    if (!ORDER_ID.test(dataId.toUpperCase())) return ignorado('id_de_teste');
    try {
      const charge = await lerOrder(dataId.toUpperCase());
      if (!charge?.orderId) return ignorado('sem_pedido');
      const r = await onVerifiedCharge(charge, `mercadopago:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
      info('mercadopago.webhook.' + (['transition', 'retry'].includes(r?.action) || r?.situacao === 'paid' ? 'processado' : 'sem_mudanca'), charge.chargeId, charge.providerStatus);
      res.sendStatus(200);
    } catch (error) {
      // Aviso de simulação ou de outra conta: reenviar não resolve.
      if (error?.code === 'MP_HTTP_404') { log('mercadopago.webhook.ignorado', 'order_inexistente'); return res.sendStatus(200); }
      log('mercadopago.webhook.erro', error?.code ?? 'SEM_CODIGO');
      res.sendStatus(500); // o Mercado Pago reenvia
    }
  });
  return router;
}

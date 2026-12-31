// PagBank — cartão de crédito pela página segura do PagBank (API de Checkout, POST /checkouts).
// A loja cria o checkout com o TOTAL DO PEDIDO gravado no banco e leva o cliente ao link PAY; o cartão nunca passa pela loja.
// Confirmação: aviso (webhook) + consulta na página do pedido, sempre relendo GET /checkouts/{id} e GET /orders/{id}
// e passando pelo mesmo applyVerifiedCharge do Pix/Mercado Pago. O aviso sozinho nunca confirma nada.
// Docs: https://developer.pagbank.com.br/docs/checkout
//       https://developer.pagbank.com.br/reference/criar-checkout
//       https://developer.pagbank.com.br/reference/webhooks-checkout
//       https://developer.pagbank.com.br/reference/confirmar-autenticidade-da-notificacao
// Conferido no ambiente de teste em 28/12/2026: a consulta do checkout traz orders[].id, e a cobrança da order traz o valor com
// os juros do parcelamento em amount.value e os juros separados em amount.fees.buyer.interest.total.
import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';

const APIS = { producao: 'https://api.pagseguro.com', sandbox: 'https://sandbox.api.pagseguro.com' };
const CHECKOUT_ID = /^CHEC_[0-9A-F-]{8,60}$/i;
const ORDER_ID = /^ORDE_[0-9A-F-]{8,60}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** O PagBank parcela em até 12x na página dele. */
export const PAGBANK_MAX_PARCELAS = 12;

/**
 * Lê a configuração. CARTAO_PROVEDOR=pagbank liga; sem isso, o cartão continua como está (Mercado Pago).
 * exigirProvedor=false: só as credenciais (depois de voltar ao Mercado Pago, os pedidos abertos no PagBank continuam conferidos).
 * No ambiente de teste, cartões fictícios são "aprovados": por isso ele é recusado na loja publicada.
 */
export function pagBankSettings(env, { exigirProvedor = true } = {}) {
  const provedor = env.CARTAO_PROVEDOR?.trim().toLowerCase() || 'mercadopago';
  if (['mercadopago', 'infinitepay', 'asaas'].includes(provedor) && exigirProvedor) return { error: 'CARTAO_PROVEDOR não é pagbank', desligado: true };
  if (!['mercadopago', 'pagbank', 'infinitepay', 'asaas'].includes(provedor)) return { error: 'CARTAO_PROVEDOR inválida (use mercadopago, pagbank, infinitepay ou asaas)' };
  const ambiente = env.PAGBANK_AMBIENTE?.trim().toLowerCase() || 'producao';
  if (!APIS[ambiente]) return { error: 'PAGBANK_AMBIENTE inválida (use producao ou sandbox)' };
  let origin;
  try { origin = new URL(env.APP_ORIGIN); } catch { return { error: 'APP_ORIGIN ausente' }; }
  if (ambiente === 'sandbox' && (env.VERCEL_ENV === 'production' || /(^|\.)sportschuteiras\.com$/.test(origin.hostname))) {
    return { error: 'PAGBANK_AMBIENTE=sandbox não é aceito na loja publicada (cartões de teste seriam aprovados)' };
  }
  const nome = ambiente === 'sandbox' ? 'PAGBANK_TOKEN_SANDBOX' : 'PAGBANK_TOKEN';
  const token = env[nome]?.trim();
  if (!token) return { error: `falta ${nome}` };
  if (!/^[A-Za-z0-9-]{30,200}$/.test(token)) return { error: `${nome} inválido` };
  return { token, ambiente, origin: origin.origin };
}

/** Página https do próprio PagBank, ou null. */
function payUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && /^pagamento\.((sandbox\.)?pagbank\.com\.br|(sandbox\.)?pagseguro\.uol\.com\.br)$/.test(u.hostname) ? u.href : null;
  } catch { return null; }
}

const cents = (n) => (Number.isSafeInteger(n) ? n : NaN);
/** Valor da cobrança sem os juros que o cliente paga pelo parcelamento: é o que precisa bater com o total do pedido. */
const semJuros = (c) => cents(c?.amount?.value) - (cents(c?.amount?.fees?.buyer?.interest?.total ?? 0));

/** Mensagem ao cliente para a última recusa (payment_response do PagBank). O texto do PagBank não é exibido. */
export function pagBankRefusal(charge) {
  const texto = String(charge?.payment_response?.message ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/saldo|limite/.test(texto)) return 'insufficient_amount';
  if (/dados|vencid|validade|cvv|codigo de seguranca/.test(texto)) return 'bad_filled_card_data';
  if (/risco|fraude|seguranca/.test(texto)) return 'high_risk';
  return 'pagbank_declined';
}

/**
 * Converte o checkout e as orders dele (lidos na API) no formato verificado usado pelo pedido. O id da cobrança é o do checkout:
 * o cliente pode tentar mais de um cartão na mesma página.
 */
export function checkoutSnapshot(checkout, orders = [], observedAt = new Date()) {
  const charges = orders.filter((o) => o?.reference_id === checkout.reference_id).flatMap((o) => o.charges ?? [])
    .sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));
  const devolvido = (c) => Number(c?.amount?.summary?.refunded ?? 0);
  const paga = charges.find((c) => c.status === 'PAID');
  const estornada = charges.find((c) => c.status === 'CANCELED' && c.paid_at && devolvido(c) > 0);
  const analise = charges.find((c) => ['IN_ANALYSIS', 'WAITING', 'AUTHORIZED'].includes(c.status));
  const recusada = charges.filter((c) => c.status === 'DECLINED').at(-1);
  const total = (checkout.items ?? []).reduce((s, i) => s + i.quantity * i.unit_amount, 0) + (checkout.additional_amount ?? 0) +
    (checkout.shipping?.amount ?? 0) - (checkout.discount_amount ?? 0);
  const vencido = checkout.status === 'EXPIRED' || Date.parse(checkout.expiration_date ?? '') <= observedAt.getTime();
  const c = paga ?? estornada ?? analise ?? null;
  // Página encerrada depois de uma recusa conta como recusada: o cliente pode abrir outra no mesmo pedido.
  const status = paga ? 'paid' : estornada ? 'refunded' : analise ? 'pending' : checkout.status === 'ACTIVE' && !vencido ? 'pending'
    : recusada ? 'refused' : vencido ? 'expired' : checkout.status === 'INACTIVE' ? 'cancelled' : 'unknown';
  const amountCents = c ? semJuros(c) : total;
  const pagoEm = Date.parse(c?.paid_at ?? '');
  const paidAt = ['paid', 'refunded'].includes(status) ? new Date(Math.min(observedAt.getTime(), Number.isFinite(pagoEm) ? pagoEm : observedAt.getTime())).toISOString() : null;
  const aguardando = status === 'pending' && !c;
  return {
    provider: 'pagbank', merchantId: 'pagbank', method: 'card', pro: true, chargeId: String(checkout.id), orderId: checkout.reference_id || null,
    currency: String(c?.amount?.currency ?? 'BRL').toUpperCase(), amountCents, status, paidAt,
    providerStatus: `${checkout.status}.${c?.status ?? (recusada ? 'DECLINED' : '')}.${status}`.slice(0, 80),
    // Estorno total devolve também os juros; o parcial fica para conferência (o valor não bate com o do pedido).
    refundedAmountCents: status === 'refunded' ? (devolvido(c) >= cents(c.amount.value) ? amountCents : devolvido(c)) : 0,
    statusDetail: recusada ? pagBankRefusal(recusada) : '', recusa: aguardando && recusada ? pagBankRefusal(recusada) : null,
    aguardando, checkoutUrl: aguardando ? payUrl(checkout.links?.find((l) => l.rel === 'PAY')?.href) : null,
    pagamentos: charges.filter((x) => x.status === 'PAID').length,
  };
}

/** Cliente do cartão usado pelo checkout da loja (mesma interface do Checkout Pro do Mercado Pago). */
export function createPagBankCardClient({ token, ambiente = 'producao', origin = null, fetchImpl = fetch, now = () => new Date() }) {
  const api = APIS[ambiente];
  async function call(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetchImpl(api + path, {
        method, signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (cause) {
      throw Object.assign(new Error('PagBank fora do ar'), { code: 'PAGBANK_NETWORK', cause });
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      // Só código e nome do campo recusado (sem valores), para o log.
      const e = json?.error_messages?.[0];
      throw Object.assign(new Error('PagBank recusou a requisição'), { code: 'PAGBANK_HTTP_' + res.status,
        detail: [e?.error ?? e?.code ?? '', e?.parameter_name ?? ''].join(' ').trim().slice(0, 160) });
    }
    return json;
  }
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  const corta = (v, max) => String(v ?? '').trim().slice(0, max);

  return {
    provider: 'pagbank', label: 'PagBank', pro: true,
    async createCheckout({ order, items = [], buyer = {}, cpf = null, returnUrl, maxInstallments = PAGBANK_MAX_PARCELAS, expiresInMinutes = 35 }) {
      const frete = order.shipping_cents ?? 0;
      const produtos = items.filter((i) => i.unit_price_cents > 0);
      const desconto = produtos.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0) + frete - order.total_cents;
      // Os itens precisam fechar com o total do pedido; se não fecharem, vai uma linha só com o valor certo.
      const fecha = produtos.length > 0 && desconto >= 0;
      const doc = digits(cpf), phone = digits(buyer.phone).replace(/^55(?=\d{10,11}$)/, ''), nome = corta(buyer.name, 120);
      const cliente = {
        ...(/\S+\s+\S+/.test(nome) ? { name: nome } : {}), ...(buyer.email && buyer.email.length <= 60 ? { email: buyer.email } : {}),
        ...(doc.length === 11 ? { tax_id: doc } : {}),
        ...(/^\d{2}9\d{8}$/.test(phone) ? { phone: { country: '+55', area: phone.slice(0, 2), number: phone.slice(2) } } : {}),
      };
      const completo = Boolean(cliente.name && cliente.email && cliente.tax_id && cliente.phone);
      const a = buyer.address;
      const endereco = a && digits(a.zipcode).length === 8 && a.street && a.number && a.neighborhood && a.city && a.state
        ? { street: corta(a.street, 160), number: corta(a.number, 20), ...(corta(a.complement, 40) ? { complement: corta(a.complement, 40) } : {}),
          locality: corta(a.neighborhood, 60), city: corta(a.city, 90), region_code: a.state, country: 'BRA', postal_code: digits(a.zipcode) } : null;
      const aviso = origin?.startsWith('https:') ? [origin + '/webhooks/pagbank'] : null;
      const json = await call('/checkouts', { method: 'POST', body: {
        reference_id: order.id, expiration_date: new Date(now().getTime() + expiresInMinutes * 60_000).toISOString(),
        ...(Object.keys(cliente).length ? { customer: cliente } : {}), customer_modifiable: !completo,
        items: fecha
          ? produtos.map((i) => ({ reference_id: corta(i.sku, 100) || undefined, name: corta(`${i.name}${i.size ? ' nº ' + i.size : ''}`, 100), quantity: i.quantity, unit_amount: i.unit_price_cents }))
          : [{ name: corta(`Pedido ${order.order_number} SportsChuteiras`, 100), quantity: 1, unit_amount: order.total_cents - frete }],
        ...(fecha && desconto > 0 ? { discount_amount: desconto } : {}),
        ...(endereco || frete > 0 ? { shipping: { type: frete > 0 ? 'FIXED' : 'FREE', amount: frete, address_modifiable: !endereco, ...(endereco ? { address: endereco } : {}) } } : {}),
        payment_methods: [{ type: 'CREDIT_CARD' }],
        payment_methods_configs: [{ type: 'CREDIT_CARD', config_options: [{ option: 'INSTALLMENTS_LIMIT', value: String(Math.min(maxInstallments, PAGBANK_MAX_PARCELAS)) }] }],
        soft_descriptor: 'SPORTSCHUTEIRAS',
        // Endereço local (http) faz o PagBank recusar o pedido inteiro com 403: na loja local, o retorno é manual.
        ...(returnUrl?.startsWith('https:') ? { redirect_url: returnUrl, return_url: returnUrl, redirect_waiting_time: 5 } : {}),
        ...(aviso ? { notification_urls: aviso, payment_notification_urls: aviso } : {}),
      } });
      return checkoutSnapshot(json, [], now());
    },
    async findPayment(id) {
      if (!CHECKOUT_ID.test(String(id))) return null;
      const checkout = await call(`/checkouts/${id}?offset=0&limit=100`);
      const ids = (checkout.orders ?? []).map((o) => o.id).filter((x) => ORDER_ID.test(String(x)));
      const orders = [];
      for (const x of ids) orders.push(await call('/orders/' + x));
      return checkoutSnapshot(checkout, orders, now());
    },
    // Mesmo nome dos clientes Pix: a página do pedido passa o pagamento atual. Sem id, o checkout ainda não foi aberto.
    async findByReference(_orderId, pay) { return pay?.provider_charge_id ? this.findPayment(pay.provider_charge_id) : null; },
    /** Fecha a página de pagamento (depois de pago, para ninguém pagar duas vezes) e devolve a situação relida. */
    async cancelPayment(id) {
      if (!CHECKOUT_ID.test(String(id))) return null;
      try { await call(`/checkouts/${id}/inactivate`, { method: 'POST' }); }
      catch (error) { if (!/^PAGBANK_HTTP_4/.test(error.code)) throw error; }
      return this.findPayment(id);
    },
    /** Parcelas com os juros da conta no PagBank (mesmos valores mostrados na página de pagamento). */
    async installmentPlans(amountCents, max = PAGBANK_MAX_PARCELAS) {
      const q = new URLSearchParams({ payment_methods: 'CREDIT_CARD', value: String(amountCents), max_installments: String(Math.min(max, PAGBANK_MAX_PARCELAS)), max_installments_no_interest: '0' });
      const cartoes = (await call('/charges/fees/calculate?' + q))?.payment_methods?.credit_card ?? {};
      const planos = (cartoes.mastercard ?? cartoes.visa)?.installment_plans ?? [];
      return planos.map((p) => ({ installments: p.installments, installment_amount: p.installment_value / 100, total_amount: p.amount?.value / 100, installment_rate: p.interest_free ? 0 : 1 }));
    },
  };
}

/** x-authenticity-token = SHA-256 de "{token}-{corpo recebido}", em hexadecimal. */
export function validPagBankSignature({ token, signature, rawBody }) {
  if (!/^[0-9a-f]{64}$/i.test(signature ?? '')) return false;
  return timingSafeEqual(createHash('sha256').update(token + '-').update(rawBody).digest(), Buffer.from(signature, 'hex'));
}

/**
 * Webhook POST /webhooks/pagbank. O aviso traz só a referência do pedido: onNotice relê o checkout do pedido na API e aplica o resultado.
 * Assinatura errada é recusada; sem assinatura, o aviso serve só de gatilho para essa releitura.
 */
export function createPagBankWebhook({ token, onNotice, log = console.error, info = console.log }) {
  const router = express.Router();
  router.post('/webhooks/pagbank', express.raw({ limit: '128kb', type: () => true }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signature = req.get('x-authenticity-token');
    if (signature && !validPagBankSignature({ token, signature, rawBody: raw })) {
      log('pagbank.webhook.rejeitado', 'assinatura');
      return res.status(401).send('assinatura inválida');
    }
    if (!signature) info('pagbank.webhook.sem_assinatura');
    let reference = null;
    try { reference = String(JSON.parse(raw.toString('utf8'))?.reference_id ?? ''); } catch { /* corpo inválido */ }
    if (!UUID.test(reference ?? '')) { info('pagbank.webhook.ignorado', 'sem_pedido'); return res.sendStatus(200); }
    try {
      const r = await onNotice(reference.toLowerCase());
      info('pagbank.webhook.' + (['transition', 'retry'].includes(r?.action) ? 'processado' : 'sem_mudanca'), r?.reason ?? '');
      res.sendStatus(200);
    } catch (error) {
      log('pagbank.webhook.erro', error?.code ?? 'SEM_CODIGO');
      res.sendStatus(500); // o PagBank reenvia
    }
  });
  return router;
}

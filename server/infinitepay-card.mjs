// InfinitePay — cartão de crédito pela página segura da InfinitePay (Checkout Integrado).
// A loja cria o link com o TOTAL DO PEDIDO gravado no banco e leva o cliente até ele; o cartão nunca passa pela loja.
// Confirmação: o aviso (webhook, sem assinatura) e a volta do cliente trazem só os códigos da venda; quem confirma é
// POST /payment_check, e o resultado passa pelo mesmo applyVerifiedCharge dos outros gateways.
// Docs: https://www.infinitepay.io/checkout-documentacao
//       https://ajuda.infinitepay.io/pt-BR/articles/10766888-como-usar-o-checkout-integrado-da-infinitepay
// Limites da API (28/12/2026): não há ambiente de teste, consulta só pelo número do pedido, cancelamento de link nem estorno;
// estornos são feitos no app da InfinitePay e registrados à mão no painel.
import express from 'express';

const API = 'https://api.checkout.infinitepay.io';
// O número do pedido é o próprio UUID gravado no banco.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODIGO = /^[A-Za-z0-9_-]{1,100}$/;
const FOLGA_MS = 10 * 60_000;
/** Id local da cobrança: a API não devolve um id ao criar o link. Um pedido tem um link só. */
const chargeIdOf = (orderId) => 'ip-' + String(orderId).toLowerCase();

/** exigirProvedor=false: só as credenciais (depois de trocar de provedor, os pedidos já abertos continuam conferidos). */
export function infinitePaySettings(env, { exigirProvedor = true } = {}) {
  if (exigirProvedor && env.CARTAO_PROVEDOR?.trim().toLowerCase() !== 'infinitepay') return { error: 'CARTAO_PROVEDOR não é infinitepay', desligado: true };
  const apiKey = env.INFINITEPAY_API_KEY?.trim(), handle = env.INFINITEPAY_HANDLE?.trim().replace(/^\$/, '');
  if (!apiKey) return { error: 'falta INFINITEPAY_API_KEY' };
  if (!/^inchk_[\w-]{8,300}$/.test(apiKey)) return { error: 'INFINITEPAY_API_KEY inválida (começa com inchk_)' };
  if (!handle) return { error: 'falta INFINITEPAY_HANDLE' };
  if (!/^[\w.-]{1,60}$/.test(handle)) return { error: 'INFINITEPAY_HANDLE inválida (a InfiniteTag, sem o $)' };
  let origin;
  try { origin = new URL(env.APP_ORIGIN).origin; } catch { return { error: 'APP_ORIGIN ausente' }; }
  return { apiKey, handle, origin };
}

/** Migração 079: onde ficam o link e os códigos da venda. Sem ela o cartão continua no provedor anterior. */
export async function infinitePaySchemaReady(db) {
  const { rows: [r] } = await db.query(`SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'sports' AND table_name = 'payments' AND column_name IN ('checkout_url', 'checkout_ref')`);
  return r?.n === 2;
}

/** Página https da própria InfinitePay, ou null. */
function payUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && /(^|\.)infinitepay\.(io|com\.br)$/.test(u.hostname) && u.href.length <= 4000 ? u.href : null;
  } catch { return null; }
}

/** Códigos da venda ({ orderId, slug, nsu }) vindos do aviso ou da volta do cliente; null se o formato não bater. */
export function infinitePayRef(dados) {
  const orderId = String(dados?.order_nsu ?? '').toLowerCase(), slug = String(dados?.invoice_slug ?? dados?.slug ?? ''), nsu = String(dados?.transaction_nsu ?? '');
  return UUID.test(orderId) && CODIGO.test(slug) && CODIGO.test(nsu) ? { orderId, slug, nsu } : null;
}

/** Cliente do cartão usado pelo checkout da loja (mesma interface do Checkout Pro e do PagBank). */
export function createInfinitePayCardClient({ apiKey, handle, origin = null, fetchImpl = fetch, now = () => new Date() }) {
  async function call(path, body) {
    let res;
    try {
      res = await fetchImpl(API + path, { method: 'POST', signal: AbortSignal.timeout(10_000), body: JSON.stringify(body),
        headers: { 'X-Api-Key': apiKey, Accept: 'application/json', 'Content-Type': 'application/json' } });
    } catch (cause) {
      throw Object.assign(new Error('InfinitePay fora do ar'), { code: 'INFINITEPAY_NETWORK', cause });
    }
    const json = await res.json().catch(() => null);
    // Só o código do erro (nunca a mensagem inteira, que pode repetir dados enviados).
    if (!res.ok) throw Object.assign(new Error('InfinitePay recusou a requisição'), { code: 'INFINITEPAY_HTTP_' + res.status,
      detail: (/^[\w.-]{1,80}$/.exec(String(json?.code ?? json?.error ?? ''))?.[0] ?? '') });
    return json;
  }
  const base = (orderId) => ({ provider: 'infinitepay', merchantId: 'infinitepay', method: 'card', pro: true, chargeId: chargeIdOf(orderId), orderId, currency: 'BRL',
    refundedAmountCents: 0, statusDetail: '', paidAt: null, checkoutUrl: null, checkoutRef: null });
  const aberta = (orderId, amountCents, checkoutUrl) => ({ ...base(orderId), amountCents, status: 'pending', providerStatus: 'aguardando', aguardando: true, checkoutUrl });
  const corta = (v, max) => String(v ?? '').trim().slice(0, max);

  return {
    provider: 'infinitepay', label: 'InfinitePay', pro: true,
    async createCheckout({ order, items = [], buyer = {}, returnUrl, expiresInMinutes = 35 }) {
      const frete = order.shipping_cents ?? 0;
      const produtos = items.filter((i) => i.unit_price_cents > 0);
      const soma = produtos.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0) + frete;
      // A API não tem desconto em reais nem item negativo: com cupom, vai uma linha só com o total certo.
      const linhas = produtos.length && soma === order.total_cents
        ? [...produtos.map((i) => ({ quantity: i.quantity, price: i.unit_price_cents, description: corta(`${i.name}${i.size ? ' nº ' + i.size : ''}`, 100) })),
          ...(frete > 0 ? [{ quantity: 1, price: frete, description: 'Frete' }] : [])]
        : [{ quantity: 1, price: order.total_cents, description: corta(`Pedido ${order.order_number} SportsChuteiras`, 100) }];
      const phone = String(buyer.phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''), a = buyer.address;
      const cep = String(a?.zipcode ?? '').replace(/\D/g, '');
      const publica = origin?.startsWith('https:');
      const json = await call('/links', {
        order_nsu: order.id, items: linhas,
        ...(publica ? { redirect_url: returnUrl, webhook: { url: origin + '/webhooks/infinitepay', events: ['paid'] } } : {}),
        customer: { ...(buyer.name ? { name: corta(buyer.name, 120) } : {}), ...(buyer.email ? { email: buyer.email } : {}), ...(/^\d{10,11}$/.test(phone) ? { phone_number: '+55' + phone } : {}) },
        ...(cep.length === 8 && a.street && a.number ? { address: { cep, street: corta(a.street, 160), number: corta(a.number, 20), neighborhood: corta(a.neighborhood, 90),
          city: corta(a.city, 90), state: a.state, ...(corta(a.complement, 60) ? { complement: corta(a.complement, 60) } : {}) } } : {}),
        options: { require_delivery_address: false, single_payment: true, payment_methods_enabled: ['credit_card'],
          valid_until: new Date(now().getTime() + expiresInMinutes * 60_000).toISOString() },
      });
      const url = Object.values(json ?? {}).map(payUrl).find(Boolean) ?? null;
      return aberta(order.id, order.total_cents, url);
    },
    /** Confere uma venda na API. null = a InfinitePay não confirma essa venda como paga. */
    async checkPayment({ orderId, slug, nsu }) {
      const r = await call('/payment_check', { handle, order_nsu: orderId, transaction_nsu: nsu, slug });
      if (r?.success !== true || r.paid !== true) return null;
      // amount = valor cobrado; paid_amount = com os juros do parcelamento. Se pagou menos (desconto da conta), vale o menor.
      const pago = r.paid_amount ?? r.amount;
      return { ...base(orderId), method: r.capture_method === 'credit_card' ? 'card' : String(r.capture_method ?? 'desconhecido'),
        amountCents: Number.isSafeInteger(r.amount) && Number.isSafeInteger(pago) ? Math.min(r.amount, pago) : NaN,
        status: 'paid', paidAt: now().toISOString(), providerStatus: 'paid', aguardando: false, checkoutRef: `${slug}/${nsu}` };
    },
    /** A API não consulta pelo pedido: sem os códigos da venda, vale o link gravado, até vencer. */
    async findByReference(orderId, pay) {
      const [slug, nsu] = String(pay?.checkout_ref ?? '').split('/');
      if (slug && nsu) { const c = await this.checkPayment({ orderId, slug, nsu }); if (c) return c; }
      if (!pay || !String(pay.provider_charge_id).startsWith('ip-')) return null;
      const c = aberta(orderId, pay.amount_cents, payUrl(pay.checkout_url));
      return new Date(pay.expires_at).getTime() + FOLGA_MS <= now().getTime() ? { ...c, status: 'expired', providerStatus: 'vencido', aguardando: false, checkoutUrl: null } : c;
    },
    /** Não existe cancelamento de link na API: ele vence sozinho e aceita um pagamento só. */
    async cancelPayment() { return null; },
  };
}

/** Webhook POST /webhooks/infinitepay (sem assinatura): serve só de gatilho. onNotice confere a venda na API e devolve null se não estiver paga. */
export function createInfinitePayWebhook({ onNotice, log = console.error, info = console.log }) {
  const router = express.Router();
  router.post('/webhooks/infinitepay', express.json({ limit: '128kb', type: () => true }), async (req, res) => {
    const ref = infinitePayRef(req.body);
    if (!ref) { info('infinitepay.webhook.ignorado', 'formato'); return res.sendStatus(200); }
    try {
      const r = await onNotice(ref);
      info('infinitepay.webhook.' + (r ? 'conferido' : 'nao_confirmado'), r?.reason ?? '');
      res.sendStatus(r ? 200 : 400); // 400: a InfinitePay reenvia o aviso
    } catch (error) {
      log('infinitepay.webhook.erro', error?.code ?? 'SEM_CODIGO');
      res.sendStatus(500);
    }
  });
  return router;
}

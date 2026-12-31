// Asaas — cartão de crédito pela página segura do Asaas (Asaas Checkout, POST /v3/checkouts), à vista ou em até 6x.
// A loja cria o checkout com o TOTAL DO PEDIDO gravado no banco e leva o cliente ao link; o cartão nunca passa pela loja.
// Confirmação: aviso (webhook) + consulta na página do pedido, sempre relendo as cobranças do checkout na API e passando pelo
// mesmo applyVerifiedCharge do Pix/Mercado Pago/PagBank. O aviso sozinho nunca confirma nada.
// Docs: https://docs.asaas.com/docs/checkout-asaas
//       https://docs.asaas.com/docs/checkout-para-cart%C3%A3o-de-cr%C3%A9dito
//       https://docs.asaas.com/docs/webhook-para-cobrancas
// Diferenças para o PagBank, pela documentação (31/12/2026):
//  - não existe consulta do checkout: a situação vem de GET /payments?checkoutSession={id} (e GET /installments/{id});
//  - no parcelado, CADA PARCELA é uma cobrança: elas são somadas e o pedido continua com um pagamento só;
//  - a API não tem situação "recusada": a recusa só chega pelo aviso (server/loja-checkout.mjs, applyAsaasNotice);
//  - não há campo de moeda: o Asaas só cobra em reais.
import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';

const APIS = { producao: 'https://api.asaas.com/v3', sandbox: 'https://api-sandbox.asaas.com/v3' };
const PAGINAS = { producao: 'https://asaas.com/checkoutSession/show?id=', sandbox: 'https://sandbox.asaas.com/checkoutSession/show?id=' };
const PREFIXO = { producao: '$aact_prod_', sandbox: '$aact_hmlg_' };
const ID = /^[A-Za-z0-9_-]{8,80}$/;
/** Máximo de parcelas oferecido com o Asaas nesta loja. */
export const ASAAS_MAX_PARCELAS = 6;
/** O checkout do Asaas vale 30 min; a cobrança local espera 35 (server/loja-checkout.mjs, prazoPro). */
const MINUTOS = 30;

/**
 * Lê a configuração. CARTAO_PROVEDOR=asaas liga; sem isso, o cartão continua como está.
 * exigirProvedor=false: só as credenciais (depois de voltar ao provedor anterior, os pedidos abertos no Asaas continuam conferidos).
 * As mensagens citam só nomes de variáveis, nunca valores.
 */
export function asaasSettings(env, { exigirProvedor = true } = {}) {
  const provedor = env.CARTAO_PROVEDOR?.trim().toLowerCase() || 'mercadopago';
  if (provedor !== 'asaas' && exigirProvedor) return { error: 'CARTAO_PROVEDOR não é asaas', desligado: true };
  const faltam = ['ASAAS_API_KEY', 'ASAAS_AMBIENTE', 'ASAAS_WEBHOOK_TOKEN'].filter((n) => !env[n]?.trim());
  if (faltam.length) return { error: 'falta ' + faltam.join(', '), semDados: faltam.length === 3 };
  const ambiente = env.ASAAS_AMBIENTE.trim().toLowerCase();
  if (!Object.hasOwn(APIS, ambiente)) return { error: 'ASAAS_AMBIENTE inválida (use producao ou sandbox)' };
  let origin;
  try { origin = new URL(env.APP_ORIGIN); } catch { return { error: 'APP_ORIGIN ausente' }; }
  const apiKey = env.ASAAS_API_KEY.trim(), webhookToken = env.ASAAS_WEBHOOK_TOKEN.trim();
  // Cartões de teste são "aprovados" no Sandbox: nem o ambiente nem a chave de teste entram na loja publicada.
  const publicada = env.VERCEL_ENV === 'production' || /(^|\.)sportschuteiras\.com$/.test(origin.hostname);
  if (publicada && (ambiente === 'sandbox' || apiKey.startsWith(PREFIXO.sandbox))) {
    return { error: 'credenciais de Sandbox do Asaas não são aceitas na loja publicada (cartões de teste seriam aprovados)' };
  }
  if (env.VERCEL_ENV === 'preview' && ambiente === 'producao') return { error: 'ASAAS_AMBIENTE=producao não é aceito em Preview (use sandbox)' };
  if (!apiKey.startsWith(PREFIXO[ambiente])) return { error: `ASAAS_API_KEY não é do ambiente ${ambiente}` };
  if (!/^\S{30,500}$/.test(apiKey)) return { error: 'ASAAS_API_KEY inválida' };
  if (!/^\S{32,255}$/.test(webhookToken) || webhookToken === apiKey) return { error: 'ASAAS_WEBHOOK_TOKEN inválido (32 a 255 caracteres, sem espaços e diferente da chave)' };
  return { apiKey, ambiente, webhookToken, origin: origin.origin };
}

/** Página https de checkout do próprio Asaas, ou null. */
function payUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.port && /^(www\.|sandbox\.)?asaas\.com$/.test(u.hostname) && u.pathname.startsWith('/checkoutSession/show') ? u.href : null;
  } catch { return null; }
}

/** Reais (número) → centavos inteiros; qualquer outra coisa vira NaN e nunca bate com o pedido. */
const cents = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : NaN);
const reais = (c) => Number((c / 100).toFixed(2));
const PAGA = new Set(['CONFIRMED', 'RECEIVED']);
const CONTESTADA = new Set(['CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
const ORDEM = ['paga', 'contestada', 'estornada', 'estornando', 'analise', 'aberta', 'desconhecida'];

/** Uma compra = uma cobrança avulsa ou TODAS as parcelas do mesmo parcelamento. */
function resumirCompra(parcelas, parcelamento) {
  const tem = (f) => parcelas.some(f), todas = (f) => parcelas.every(f);
  const soma = parcelas.reduce((s, p) => s + cents(p.value), 0);
  const devolvido = parcelas.reduce((s, p) => s + (p.status === 'REFUNDED' ? cents(p.value)
    : (p.refunds ?? []).filter((r) => r?.status === 'DONE').reduce((t, r) => t + cents(r.value), 0)), 0);
  const completa = !parcelas[0].installment || parcelamento?.installmentCount === parcelas.length;
  const estado = tem((p) => CONTESTADA.has(p.status)) ? 'contestada'
    : devolvido > 0 ? 'estornada'
    : tem((p) => ['REFUND_REQUESTED', 'REFUND_IN_PROGRESS'].includes(p.status)) ? 'estornando'
    : completa && todas((p) => PAGA.has(p.status)) ? 'paga'
    : tem((p) => PAGA.has(p.status) || ['AWAITING_RISK_ANALYSIS', 'AUTHORIZED'].includes(p.status)) ? 'analise'
    : todas((p) => ['PENDING', 'OVERDUE'].includes(p.status)) ? 'aberta' : 'desconhecida';
  return {
    estado, devolvido, parcelas: parcelas.length,
    // O total do parcelamento informado pelo Asaas também precisa ser igual à soma das parcelas.
    valor: parcelas[0].installment && cents(parcelamento?.value) !== soma ? NaN : soma,
    cartao: todas((p) => p.billingType === 'CREDIT_CARD'),
    referencias: [...new Set(parcelas.map((p) => p.externalReference).filter(Boolean))],
    dia: parcelas.map((p) => p.clientPaymentDate ?? p.confirmedDate ?? p.dateCreated).find((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')) ?? null,
    contestacao: parcelas.find((p) => CONTESTADA.has(p.status))?.status ?? null,
  };
}

/** O Asaas informa só o dia do pagamento: no mesmo dia vale a hora da consulta; depois, o fim daquele dia (horário de Brasília). */
function horaDoPagamento(dia, observedAt) {
  const hoje = observedAt.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const fim = dia && dia < hoje ? Date.parse(dia + 'T23:59:59.000-03:00') : NaN;
  return new Date(Number.isFinite(fim) ? Math.min(fim, observedAt.getTime()) : observedAt.getTime()).toISOString();
}

/**
 * Converte as cobranças de um checkout (lidas na API) no formato verificado usado pelo pedido. O id da cobrança local é o do
 * checkout. aguardando=true: ninguém pagou ainda e a página continua valendo. orderId vem da referência gravada nas cobranças
 * (null quando não há referência: o vínculo é o próprio id do checkout, criado e guardado pela loja).
 */
export function asaasSnapshot(checkoutId, payments = [], installments = new Map(), { ambiente = 'producao', observedAt = new Date() } = {}) {
  const grupos = new Map();
  for (const p of payments) {
    if (p?.deleted === true || p?.checkoutSession !== checkoutId) continue;
    const chave = p.installment || p.id;
    grupos.set(chave, [...(grupos.get(chave) ?? []), p]);
  }
  const compras = [...grupos].map(([chave, lista]) => resumirCompra(lista, installments.get(chave)))
    .sort((a, b) => ORDEM.indexOf(a.estado) - ORDEM.indexOf(b.estado));
  const c = compras[0] ?? null;
  const status = !c || ['aberta', 'analise'].includes(c.estado) ? 'pending' : c.estado === 'paga' ? 'paid' : c.estado === 'estornada' ? 'refunded' : 'unknown';
  const aguardando = !c || c.estado === 'aberta';
  return {
    provider: 'asaas', merchantId: 'asaas', method: !c || c.cartao ? 'card' : 'outro', pro: true, chargeId: checkoutId,
    orderId: c?.referencias.length ? (c.referencias.length === 1 ? c.referencias[0] : 'referencias-divergentes') : null,
    currency: 'BRL', amountCents: c ? c.valor : null, status,
    paidAt: status === 'paid' ? horaDoPagamento(c.dia, observedAt) : null,
    providerStatus: c ? `${c.contestacao ?? c.estado}.${c.parcelas}x.${c.devolvido || 0}` : 'aguardando',
    refundedAmountCents: status === 'refunded' ? c.devolvido : 0,
    statusDetail: '', recusa: null, aguardando, checkoutUrl: aguardando ? PAGINAS[ambiente] + checkoutId : null,
    pagamentos: compras.filter((x) => x.estado === 'paga').length,
    contestacao: compras.find((x) => x.contestacao)?.contestacao ?? null,
  };
}

/** Cliente do cartão usado pelo checkout da loja (mesma interface do PagBank). */
export function createAsaasCardClient({ apiKey, ambiente = 'producao', fetchImpl = fetch, now = () => new Date() }) {
  const invalida = () => Object.assign(new Error('Resposta inválida do Asaas'), { code: 'ASAAS_RESPOSTA_INVALIDA' });
  async function call(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetchImpl(APIS[ambiente] + path, {
        method, signal: AbortSignal.timeout(10_000),
        headers: { access_token: apiKey, 'User-Agent': 'SportsChuteiras', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (cause) {
      throw Object.assign(new Error('Asaas fora do ar'), { code: 'ASAAS_NETWORK', cause });
    }
    const json = await res.json().catch(() => null);
    // Só o código do erro vai para o log: a descrição do Asaas pode repetir dados do cliente.
    if (!res.ok) throw Object.assign(new Error('Asaas recusou a requisição'), { code: 'ASAAS_HTTP_' + res.status, detail: String(json?.errors?.[0]?.code ?? '').slice(0, 80) });
    if (!json || typeof json !== 'object') throw invalida();
    return json;
  }
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  const corta = (v, max) => String(v ?? '').trim().slice(0, max);

  /** Todas as cobranças do checkout (uma por parcela), com paginação. */
  async function cobrancas(checkoutId) {
    const lista = [];
    for (let offset = 0; offset < 500; offset += 100) {
      const r = await call('/payments?' + new URLSearchParams({ checkoutSession: checkoutId, limit: '100', offset: String(offset) }));
      if (!Array.isArray(r.data)) throw invalida();
      // asaasSnapshot confere o checkout de cada cobrança: se o filtro for ignorado, cobranças de outros pedidos não contam.
      lista.push(...r.data.filter((p) => p?.checkoutSession === checkoutId));
      if (r.hasMore !== true) break;
    }
    return lista;
  }

  return {
    provider: 'asaas', label: 'Asaas', pro: true,
    async createCheckout({ order, items = [], buyer = {}, cpf = null, returnUrl, maxInstallments = ASAAS_MAX_PARCELAS }) {
      const frete = order.shipping_cents ?? 0;
      const produtos = items.filter((i) => i.unit_price_cents > 0);
      const nome = (i) => `${i.name}${i.size ? ' nº ' + i.size : ''}`;
      const soma = produtos.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0) + frete;
      // O Asaas não tem campo de desconto nem de frete: com cupom ou campanha, vai uma linha só com o total gravado no pedido.
      const linhas = produtos.length && soma === order.total_cents
        ? [...produtos.map((i) => ({ externalReference: corta(i.sku, 100) || undefined, name: corta(i.name, 30), description: corta(nome(i), 150), quantity: i.quantity, value: reais(i.unit_price_cents) })),
          ...(frete > 0 ? [{ name: 'Frete', description: 'Entrega do pedido ' + order.order_number, quantity: 1, value: reais(frete) }] : [])]
        : [{ name: corta('Pedido ' + order.order_number, 30), quantity: 1, value: reais(order.total_cents),
          description: corta(produtos.map((i) => `${i.quantity}x ${nome(i)}`).join(', ') || 'SportsChuteiras', 150) }];
      const doc = digits(cpf), phone = digits(buyer.phone).replace(/^55(?=\d{10,11}$)/, ''), a = buyer.address;
      const contato = {
        ...(buyer.name ? { name: corta(buyer.name, 100) } : {}), ...(doc.length === 11 ? { cpfCnpj: doc } : {}),
        ...(buyer.email ? { email: buyer.email } : {}), ...(/^\d{10,11}$/.test(phone) ? { phone } : {}),
      };
      // Endereço só completo; o Asaas pede o número como inteiro. A cidade é um código interno dele, que a loja não tem.
      const endereco = a && digits(a.zipcode).length === 8 && a.street && /^\d{1,9}$/.test(String(a.number ?? '').trim()) && a.neighborhood
        ? { address: corta(a.street, 200), addressNumber: Number(a.number), ...(corta(a.complement, 100) ? { complement: corta(a.complement, 100) } : {}),
          province: corta(a.neighborhood, 100), postalCode: digits(a.zipcode) } : {};
      const temContato = Object.keys(contato).length > 0;
      const tentativas = [...(temContato && Object.keys(endereco).length ? [{ ...contato, ...endereco }] : []), ...(temContato ? [contato] : []), null];
      const max = Math.max(1, Math.min(maxInstallments, ASAAS_MAX_PARCELAS));
      const volta = (v) => returnUrl + '?retorno=' + v;
      const corpo = {
        billingTypes: ['CREDIT_CARD'], chargeTypes: max > 1 ? ['DETACHED', 'INSTALLMENT'] : ['DETACHED'],
        ...(max > 1 ? { installment: { maxInstallmentCount: max } } : {}),
        minutesToExpire: MINUTOS, externalReference: order.id, items: linhas,
        callback: { successUrl: volta('asaas'), cancelUrl: volta('asaas-cancelado'), expiredUrl: volta('asaas-expirado') },
      };
      let json;
      for (const [i, customerData] of tentativas.entries()) {
        try { json = await call('/checkouts', { method: 'POST', body: customerData ? { ...corpo, customerData } : corpo }); break; }
        // 400: nada foi criado. Um dado do cliente que o Asaas não aceita não pode impedir a compra: ele completa na página.
        // Falha de rede não é repetida: o checkout pode ter nascido, mas o link dele nunca chega a ninguém e vence em 30 min.
        catch (error) { if (error.code !== 'ASAAS_HTTP_400' || i === tentativas.length - 1) throw error; }
      }
      if (!ID.test(String(json.id ?? ''))) throw invalida();
      const ecoados = Array.isArray(json.items) && json.items.length ? json.items : linhas;
      return {
        ...asaasSnapshot(json.id, [], new Map(), { ambiente, observedAt: now() }),
        orderId: json.externalReference ?? order.id, amountCents: ecoados.reduce((s, i) => s + cents(i.value) * i.quantity, 0),
        checkoutUrl: json.link ? payUrl(json.link) : PAGINAS[ambiente] + json.id,
      };
    },
    async findPayment(id) {
      if (!ID.test(String(id))) return null;
      const lista = await cobrancas(id), parcelamentos = new Map();
      const ids = new Set(lista.filter((p) => p.deleted !== true).map((p) => p.installment).filter((v) => ID.test(String(v ?? ''))));
      for (const x of ids) parcelamentos.set(x, await call('/installments/' + x));
      return asaasSnapshot(id, lista, parcelamentos, { ambiente, observedAt: now() });
    },
    // Mesmo nome dos clientes Pix: a página do pedido passa o pagamento atual. Sem id, o checkout ainda não foi aberto.
    async findByReference(_orderId, pay) { return pay?.provider_charge_id ? this.findPayment(pay.provider_charge_id) : null; },
    /** Fecha a página de pagamento e relê as cobranças. Sem nenhum pagamento, a situação é "cancelled" (pode abrir outra). */
    async cancelPayment(id) {
      if (!ID.test(String(id))) return null;
      try { await call(`/checkouts/${id}/cancel`, { method: 'POST' }); }
      // 400/404: já cancelado, vencido ou pago. Qualquer outra falha impede abrir um segundo link.
      catch (error) { if (!['ASAAS_HTTP_400', 'ASAAS_HTTP_404'].includes(error.code)) throw error; }
      const c = await this.findPayment(id);
      return c.aguardando ? { ...c, status: 'cancelled', aguardando: false, checkoutUrl: null, providerStatus: 'cancelado' } : c;
    },
    /** Checkout de origem de uma cobrança (quando o aviso não traz), ou null. */
    async checkoutOf(paymentId) {
      if (!ID.test(String(paymentId))) return null;
      try { return (await call('/payments/' + paymentId)).checkoutSession ?? null; }
      catch (error) { if (error.code === 'ASAAS_HTTP_404') return null; throw error; }
    },
  };
}

const resumo = (v) => createHash('sha256').update(String(v ?? '')).digest();
/** asaas-access-token: o mesmo token cadastrado no webhook, comparado em tempo constante. */
export const validAsaasToken = (recebido, esperado) => Boolean(esperado) && typeof recebido === 'string' && timingSafeEqual(resumo(recebido), resumo(esperado));

/** Avisos que mudam alguma coisa na loja (os mesmos a marcar no painel do Asaas); o valor é a dica para applyAsaasNotice. */
export const ASAAS_EVENTOS = {
  CHECKOUT_PAID: null, CHECKOUT_CANCELED: 'cancelado', CHECKOUT_EXPIRED: 'expirado',
  PAYMENT_AWAITING_RISK_ANALYSIS: null, PAYMENT_APPROVED_BY_RISK_ANALYSIS: null, PAYMENT_REPROVED_BY_RISK_ANALYSIS: 'reprovado',
  PAYMENT_CREDIT_CARD_CAPTURE_REFUSED: 'recusado', PAYMENT_CONFIRMED: null, PAYMENT_RECEIVED: null,
  PAYMENT_REFUNDED: null, PAYMENT_PARTIALLY_REFUNDED: null,
  PAYMENT_CHARGEBACK_REQUESTED: null, PAYMENT_CHARGEBACK_DISPUTE: null, PAYMENT_AWAITING_CHARGEBACK_REVERSAL: null,
};

/**
 * Webhook POST /webhooks/asaas. Do aviso só se aproveita o id do checkout e o tipo do evento: onNotice relê as cobranças na API,
 * com a chave da conta da loja (uma cobrança de outra conta não aparece nessa leitura), e aplica o resultado.
 */
export function createAsaasWebhook({ token, client, onNotice, log = console.error, info = console.log }) {
  const router = express.Router();
  router.post('/webhooks/asaas', express.raw({ limit: '256kb', type: () => true }), async (req, res) => {
    if (!validAsaasToken(req.get('asaas-access-token'), token)) {
      log('asaas.webhook.rejeitado', 'token');
      return res.status(401).send('token inválido');
    }
    let aviso = null;
    try { aviso = JSON.parse(req.body.toString('utf8')); } catch { /* corpo inválido */ }
    const evento = String(aviso?.event ?? '');
    // O Asaas só aceita 200 e pausa a fila depois de 15 falhas: o que não interessa à loja também recebe 200.
    if (!Object.hasOwn(ASAAS_EVENTOS, evento)) { info('asaas.webhook.ignorado', /^[A-Z_]{1,60}$/.test(evento) ? evento : 'sem_evento'); return res.sendStatus(200); }
    try {
      const checkoutId = aviso.checkout?.id ?? aviso.payment?.checkoutSession ?? (aviso.payment?.id ? await client.checkoutOf(aviso.payment.id) : null);
      if (!ID.test(String(checkoutId ?? ''))) { info('asaas.webhook.ignorado', 'sem_checkout'); return res.sendStatus(200); }
      const r = await onNotice(String(checkoutId), ASAAS_EVENTOS[evento]);
      info('asaas.webhook.' + (['transition', 'retry'].includes(r?.action) ? 'processado' : 'sem_mudanca'), evento, r?.reason ?? '');
      res.sendStatus(200);
    } catch (error) {
      log('asaas.webhook.erro', error?.code ?? 'SEM_CODIGO');
      res.sendStatus(500); // o Asaas reenvia
    }
  });
  return router;
}

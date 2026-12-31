/**
 * Carrinho, finalização e pagamento Pix da loja publicada.
 * Gateways, em ordem de preferência: VizzionPay (principal, qualquer valor), OmegaPay (até R$ 200,00,
 * limite dela) e Paradise. O primeiro configurado que aceita o valor do pedido gera o Pix.
 *
 * Princípios:
 * - Preço, frete e total são sempre recalculados no servidor; o navegador só envia SKU e quantidade.
 * - O pedido é montado por sports.assemble_pending_order (migração 006), que é idempotente
 *   por (escopo do navegador, tentativa) — enviar o formulário duas vezes não duplica o pedido.
 * - O pedido só vira "confirmado" com um snapshot do gateway obtido pela API (webhook ou
 *   consulta da página do pedido), decidido por decideVerifiedPixEvent. O corpo do webhook
 *   nunca é usado como prova.
 * - O CPF é enviado ao gateway e gravado no banco só criptografado (CPF_ENCRYPTION_KEY, server/cpf-cripto.mjs).
 *   Sem a chave, o CPF não é gravado e a compra segue normalmente.
 */
import express from 'express';
import { randomUUID, createHmac, createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { limitar } from './limite-banco.mjs';
import { orderAssemblyRepository, OrderAssemblyError } from './order-assembly.mjs';
import { decideVerifiedPixEvent } from './pix-state.mjs';
import { createParadiseClient } from './paradise.mjs';
import { createOmegaPayClient } from './omegapay.mjs';
import { createVizzionPayClient } from './vizzionpay.mjs';
import { encryptCpf, decryptCpf } from './cpf-cripto.mjs';
import { MP_PLACEHOLDER, rejectionMessage, mercadoPagoSettings } from './mercadopago-card.mjs';
import { installmentText } from './parcelas.mjs';
import { infinitePayRef } from './infinitepay-card.mjs';

class CheckoutPixError extends Error {
  constructor(code) { super('Pix: ' + code); this.code = code; }
}
import { esc, brl, icon, CANAL_MARCADOR } from './store-markup.mjs';
import { paymentBadges } from './pagamento-icones.mjs';
import { shippingOptions, whatsappLink, deliveryDaysText, pixRecipientName } from './store-config.mjs';
import { quoteShipping, validCep, shippingCalcBox, deliveryWindow } from './frete.mjs';
import { attributionRecorder } from './atribuicao.mjs';
import { merchRepository, noBenefits } from './catalogo-comercial.mjs';
import { faltaTexto, progresso } from '../admin-web/regra-promocao.mjs';
import { txt as cTxt, opcionalOn, temVisual as temVisualCheckout, checkoutBodyClass, compacto as etapasOn, bannerOn } from '../admin-web/checkout-textos.mjs';
import { isComboPage } from './combo-pagina.mjs';
import { previsaoEntrega } from './previsao-entrega.mjs';
import { savedCoupon, saveCoupon, forgetCoupon } from './cupom-salvo.mjs';
import { eventIdFrom } from './meta-conversoes.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_LINES = 25;
const MAX_QTY = 10;
const CART = 'sc_cart';
const SCOPE = 'sc_ck';
export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Configuração a partir do ambiente. Retorna { error } quando algo obrigatório falta.
 * Cada gateway é opcional, mas se uma variável dele existir, todas as dele são exigidas.
 */
export function checkoutSettings(env = process.env, { fetchImpl } = {}) {
  const missing = ['CHECKOUT_ENABLED', 'APP_ORIGIN'].filter((k) => !env[k]);
  if (missing.length) return { error: 'faltam ' + missing.join(', ') };
  if (env.CHECKOUT_ENABLED !== 'true') return { error: 'CHECKOUT_ENABLED não é true' };
  const origin = new URL(env.APP_ORIGIN);
  if (origin.protocol !== 'https:') return { error: 'APP_ORIGIN precisa ser HTTPS para receber o aviso do gateway' };
  const groups = {
    vizzionpay: ['VIZZIONPAY_PUBLIC_KEY', 'VIZZIONPAY_SECRET_KEY', 'VIZZIONPAY_WEBHOOK_TOKEN'],
    paradise: ['PARADISE_API_KEY', 'PARADISE_API_BASE_URL', 'PARADISE_STORE_ID', 'PARADISE_WEBHOOK_TOKEN'],
    omegapay: ['OMEGAPAY_PUBLIC_KEY', 'OMEGAPAY_SECRET_KEY', 'OMEGAPAY_WEBHOOK_TOKEN'],
  };
  const clients = {
    vizzionpay: () => createVizzionPayClient({ publicKey: env.VIZZIONPAY_PUBLIC_KEY, secretKey: env.VIZZIONPAY_SECRET_KEY, fetchImpl }),
    paradise: () => createParadiseClient({ apiKey: env.PARADISE_API_KEY, baseUrl: env.PARADISE_API_BASE_URL, storeId: env.PARADISE_STORE_ID, productHash: env.PARADISE_PRODUCT_HASH || '', fetchImpl }),
    omegapay: () => createOmegaPayClient({ publicKey: env.OMEGAPAY_PUBLIC_KEY, secretKey: env.OMEGAPAY_SECRET_KEY, fetchImpl }),
  };
  const gateways = {};
  for (const [name, keys] of Object.entries(groups)) {
    if (!keys.some((k) => env[k])) continue;
    const absent = keys.filter((k) => !env[k]);
    if (absent.length) return { error: 'faltam ' + absent.join(', ') };
    const tokenKey = keys.at(-1);
    if (env[tokenKey].length < 32) return { error: tokenKey + ' precisa de 32+ caracteres' };
    let client;
    try {
      client = clients[name]();
    } catch (error) { return { error: 'configuração de ' + name + ' inválida (' + (error.code ?? 'erro') + ')' }; }
    if (!client) return { error: 'chaves de ' + name + ' inválidas' };
    gateways[name] = { client, webhookToken: env[tokenKey] };
  }
  // Pix pelo Mercado Pago (PIX_MERCADOPAGO: principal | reserva | desligado; padrão principal quando as chaves existem).
  const pixMercadoPago = ['principal', 'reserva', 'desligado'].includes(env.PIX_MERCADOPAGO) ? env.PIX_MERCADOPAGO : 'principal';
  const mpPix = pixMercadoPago !== 'desligado' && !mercadoPagoSettings(env).error;
  if (!Object.keys(gateways).length && !mpPix) return { error: 'faltam as variáveis de um gateway (VIZZIONPAY_*, PARADISE_*, OMEGAPAY_* ou MERCADOPAGO_*)' };
  return { gateways, origin: origin.origin, pixMercadoPago };
}

/** Confere se o banco tem o que o checkout precisa (migrações 004, 006 e 013). */
export async function checkoutSchemaReady(db) {
  const { rows: [r] } = await db.query(`SELECT to_regclass('sports.checkout_catalog') IS NOT NULL AS catalogo,
    to_regprocedure('sports.assemble_pending_order(uuid,uuid,jsonb,jsonb)') IS NOT NULL AS montagem,
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='sports' AND table_name='payments' AND column_name='pix_code') AS pix`);
  return Boolean(r?.catalogo && r?.montagem && r?.pix);
}

/** Quantidade de itens no carrinho do navegador (para o contador do cabeçalho). */
export function cartItemCount(req) {
  return [...parseCart(readCookie(req, CART)).values()].reduce((a, b) => a + b, 0);
}

// ---------- cookies ----------
function readCookie(req, name) {
  const part = req.headers.cookie?.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  if (!part) return '';
  try { return decodeURIComponent(part.slice(name.length + 1)); } catch { return ''; }
}
export function parseCart(value) {
  const lines = new Map();
  for (const piece of String(value ?? '').split('~').slice(0, MAX_LINES)) {
    const [sku, qty] = piece.split('*');
    const n = Number(qty);
    if (SKU.test(sku ?? '') && Number.isInteger(n) && n >= 1 && n <= MAX_QTY) lines.set(sku, n);
  }
  return lines;
}
const serializeCart = (lines) => [...lines].slice(0, MAX_LINES).map(([s, q]) => `${s}*${q}`).join('~');

/** Soma itens [sku, quantidade] ao carrinho do navegador ("Comprar novamente", na conta). Preço e estoque são conferidos no carrinho. */
export function juntarNoCarrinho(req, res, itens, secure) {
  const lines = parseCart(readCookie(req, CART));
  for (const [sku, qty] of itens) lines.set(sku, Math.min(MAX_QTY, Math.max(lines.get(sku) ?? 0, qty)));
  res.append('Set-Cookie', `${CART}=${encodeURIComponent(serializeCart(lines))}; Path=/; Max-Age=${60 * 60 * 24 * 30}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
}

// Tamanho escolhido para a camisa de brinde (cookie sc_brinde). É só o rótulo do pedido: preço, SKU e estoque não mudam.
const BRINDE = 'sc_brinde';
const TAMANHOS_BRINDE = ['PP', 'P', 'M', 'G', 'GG'];
export function parseGiftSizes(value) {
  const sizes = new Map();
  for (const piece of String(value ?? '').split('~').slice(0, MAX_LINES)) {
    const [sku, size] = piece.split('*');
    if (SKU.test(sku ?? '') && TAMANHOS_BRINDE.includes(size)) sizes.set(sku, size);
  }
  return sizes;
}
const serializeGiftSizes = (sizes) => [...sizes].slice(0, MAX_LINES).map(([s, t]) => `${s}*${t}`).join('~');

/** Transação no pg.Pool (produção) ou no PGlite (testes). */
async function inTransaction(db, fn) {
  if (typeof db.connect === 'function') {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
  return db.transaction(fn);
}

export function validCpf(value) {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const len of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(d[len])) return false;
  }
  return true;
}

/** Valida o formulário de finalização. Retorna { buyer, errors }. */
export function parseBuyer(body = {}) {
  const b = {
    nome: text(body.nome, 120), email: text(body.email, 160).toLowerCase(), telefone: digits(body.telefone).slice(0, 13),
    cpf: digits(body.cpf).slice(0, 11), cep: digits(body.cep).slice(0, 8), rua: text(body.rua, 160), numero: text(body.numero, 20),
    complemento: text(body.complemento, 80), bairro: text(body.bairro, 80), cidade: text(body.cidade, 80), uf: text(body.uf, 2).toUpperCase(),
    aceite: body.aceite === 'on',
  };
  if (b.telefone.length === 13 && b.telefone.startsWith('55')) b.telefone = b.telefone.slice(2);
  const errors = [];
  if (b.nome.length < 5 || !b.nome.includes(' ')) errors.push('Informe nome e sobrenome.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email)) errors.push('Informe um e-mail válido.');
  if (b.telefone.length < 10 || b.telefone.length > 11) errors.push('Informe o celular com DDD.');
  if (!validCpf(b.cpf)) errors.push('Informe um CPF válido.');
  if (b.cep.length !== 8) errors.push('Informe o CEP com 8 números.');
  if (b.rua.length < 2) errors.push('Informe a rua.');
  if (!b.numero) errors.push('Informe o número (ou "S/N").');
  if (b.bairro.length < 2) errors.push('Informe o bairro.');
  if (b.cidade.length < 2) errors.push('Informe a cidade.');
  if (!UFS.includes(b.uf)) errors.push('Escolha o estado.');
  if (!b.aceite) errors.push('Confirme que leu os Termos de Uso e a Política de Trocas.');
  return { buyer: b, errors };
}

// Logo oficial dos Correios (em /assets/correios.webp): usado só no cartão do frete expresso (SEDEX), não nos demais.
const correiosMark = '<img class="carrier-logo" src="/assets/correios.webp" width="70" height="48" alt="Correios" decoding="async">';
// Frete que viaja pelos Correios como SEDEX (único que exibe o logo). Os demais (ex.: grátis) não levam a marca.
const FRETE_CORREIOS = new Set(['expresso']);

/**
 * @param {object} o
 * @param o.db           pg.Pool (ou PGlite nos testes)
 * @param o.gateways     { vizzionpay?, paradise?, omegapay?: { client, webhookToken } }
 * @param o.client       (compatibilidade) cliente Paradise sozinho — equivale a gateways.paradise
 * @param o.shipping     opções de frete [{ id, name, cents, days }] (padrão: store-config)
 * @param o.origin       origem pública HTTPS da loja (APP_ORIGIN)
 * @param o.webhookToken (compatibilidade) token do webhook da Paradise
 * @param o.render       (res, layoutOptions, status?) => envia a página com o layout da loja
 */
export function createLojaCheckout({ db, gateways, client, shipping = shippingOptions, origin, webhookToken, render, thumb = () => '', proof = async () => '', fetchImpl = fetch, now = () => new Date(), log = console.error, merch = null, card = null, mercadoPago = null, pagBank = null, infinitePay = null, asaas = null, cpfKey = null, onPaid = null, notify = null, installments = null, pixMercadoPago = 'principal', conversions = null, comprador = null, donoDoPedido = null, cfg = async () => ({}), cfgPreview = async () => null, logoImg = () => '', bannerImg = () => '' }) {
  // Aparência do checkout (painel → Configurações → Checkout): classes no body, tema servido e logo. Vazio = padrão de hoje.
  const checkoutLook = (c, previaToken = '') => {
    const o = {};
    const cls = checkoutBodyClass(c);
    if (cls) o.bodyClass = cls;
    if (temVisualCheckout(c)) o.extraCss = ['/assets/checkout-tema.css' + (previaToken ? '?previa=' + encodeURIComponent(previaToken) : '')];
    if (c?.logo) { const img = logoImg(c.logo); if (img) o.minimalBrand = `<a class="brand-lockup" href="/" aria-label="SportsChuteiras">${img}</a>`; }
    return o;
  };
  // Banner do checkout (opcional): só quando ligado e com imagem; senão string vazia (não ocupa espaço).
  const checkoutBanner = (c) => {
    if (!bannerOn(c)) return '';
    const img = bannerImg(c.banner_img, c.banner_alt || '');
    return img ? `<div class="checkout-banner">${img}</div>` : '';
  };
  // Notificações do painel (push): nunca esperadas e nunca propagam erro para a compra.
  const avisar = (ev) => { if (!notify) return; try { Promise.resolve(notify(ev)).catch(() => {}); } catch { /* aviso é opcional */ } };
  // Campanhas de brinde/desconto (migração 020). Sem ela, nenhum benefício e o fluxo é o mesmo de antes.
  const promo = merch ?? merchRepository(db, { log });
  const recordAttribution = attributionRecorder(db, { log });
  const gw = {};
  for (const [provider, g] of Object.entries(gateways ?? (client ? { paradise: { client, webhookToken } } : {}))) {
    if (g?.client) gw[provider] = { provider, client: g.client, postback: `${origin}/webhooks/${provider}/${g.webhookToken}` };
  }
  // Cartão (Stripe ou Mercado Pago): só para consultar/confirmar; gatewayFor continua só com Pix.
  const cardProvider = card ? (card.provider ?? 'stripe') : null;
  if (card) gw[cardProvider] = { provider: cardProvider, client: card };
  // Cartão por outro provedor: o cliente do Mercado Pago continua para o Pix e para pedidos abertos antes da troca.
  const mpClient = cardProvider === 'mercadopago' ? card : mercadoPago;
  if (mpClient) gw.mercadopago = { provider: 'mercadopago', client: mpClient };
  if (pagBank && !gw.pagbank) gw.pagbank = { provider: 'pagbank', client: pagBank };
  if (infinitePay && !gw.infinitepay) gw.infinitepay = { provider: 'infinitepay', client: infinitePay };
  // Link e códigos da venda da InfinitePay (migração 079): as colunas só são lidas com ela configurada.
  const COLUNAS_LINK = gw.infinitepay ? ', checkout_url, checkout_ref' : '';
  if (asaas && !gw.asaas) gw.asaas = { provider: 'asaas', client: asaas };
  const CARD_PROVIDERS = new Set(['stripe', 'mercadopago', 'pagbank', 'infinitepay', 'asaas']);
  /** Provedores em que o cliente paga na página deles (Checkout Pro, PagBank, InfinitePay e Asaas). */
  const PAGINA = { mercadopago: 'Mercado Pago', pagbank: 'PagBank', infinitepay: 'InfinitePay', asaas: 'Asaas' };
  const DO = { mercadopago: 'do', pagbank: 'do', infinitepay: 'da', asaas: 'do' }, NO = { mercadopago: 'no', pagbank: 'no', infinitepay: 'na', asaas: 'no' };
  const motivoRecusa = (detalhe, provider) => rejectionMessage(detalhe).replace('do Mercado Pago', 'do ' + (PAGINA[provider] ?? 'provedor'));
  /**
   * Forma da cobrança (pix/cartao) na coluna sports.payments.method (migração 044). Sem a migração, não grava: o painel
   * deduz a forma pelo gateway e pelo código Pix. Consulta a existência da coluna uma vez por instância.
   */
  let methodColumn = null;
  const hasMethodColumn = (q) => (methodColumn ??= q.query(
    "SELECT 1 FROM information_schema.columns WHERE table_schema = 'sports' AND table_name = 'payments' AND column_name = 'method'")
    .then((r) => r.rows.length > 0, () => { methodColumn = null; return false; }));
  const setMethod = async (tx, orderId, providerChargeId, method) => {
    if (await hasMethodColumn(tx)) await tx.query('UPDATE sports.payments SET method = $3 WHERE order_id = $1 AND provider_charge_id = $2', [orderId, providerChargeId, method]);
  };
  // Cartão já enviado ao Mercado Pago: os 30 min eram só para digitar o cartão. A análise antifraude pode demorar mais; com o prazo
  // vencido, a loja convidaria a refazer o pedido (cobrança em dobro) e a aprovação não confirmaria sozinha.
  const prazoAnalise = () => new Date(now().getTime() + 3 * 86_400_000).toISOString();
  // 3DS: o cliente tem 40 min para confirmar com o banco; a cobrança local espera um pouco mais.
  const prazoDesafio = () => new Date(now().getTime() + 45 * 60_000).toISOString();
  // Checkout Pro: a order vale 30 min no Mercado Pago; a cobrança local espera um pouco mais.
  const prazoPro = () => new Date(now().getTime() + 35 * 60_000).toISOString();
  const prazoCartao = (charge) => (charge.aguardando ? prazoPro() : charge.challenge ? prazoDesafio() : prazoAnalise());
  /** Cartão pago na página do Mercado Pago (Checkout Pro) ou do PagBank, e não no formulário da loja. */
  const cardPro = Boolean(PAGINA[cardProvider]) && card.pro === true;
  const mpWaiting = (pay) => Boolean(PAGINA[pay?.provider]) && String(pay.provider_charge_id).startsWith(MP_PLACEHOLDER);
  /**
   * Ordem de preferência do Pix: VizzionPay, OmegaPay (até o limite dela) e Paradise. Com o Mercado Pago ligado,
   * ele entra como principal (padrão) ou como reserva, conforme PIX_MERCADOPAGO; "desligado" mantém só os outros.
   */
  const mpPix = typeof mpClient?.createPix === 'function' && pixMercadoPago !== 'desligado';
  const PIX_ORDER = !mpPix ? ['vizzionpay', 'omegapay', 'paradise']
    : pixMercadoPago === 'reserva' ? ['vizzionpay', 'omegapay', 'paradise', 'mercadopago'] : ['mercadopago', 'vizzionpay', 'omegapay', 'paradise'];
  const limitOf = (g) => g.client.maxCents ?? Number.POSITIVE_INFINITY;
  /** Primeiro gateway configurado que aceita o valor. null = nenhum gateway aceita este valor. */
  const gatewayFor = (totalCents) => PIX_ORDER.map((p) => gw[p]).find((g) => g && totalCents <= limitOf(g)) ?? null;
  const pixMaxCents = () => Math.max(0, ...PIX_ORDER.map((p) => gw[p]).filter(Boolean).map(limitOf));
  const assembly = orderAssemblyRepository(db);
  const secure = origin.startsWith('https:');
  const cookie = (res, name, value, maxAge) => res.append('Set-Cookie',
    `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
  const scopeOf = (req, res) => {
    let scope = readCookie(req, SCOPE);
    if (!UUID.test(scope)) { scope = randomUUID(); cookie(res, SCOPE, scope, 60 * 60 * 24 * 90); }
    return scope.toLowerCase();
  };
  const price = (cents) => cents === 0 ? 'Grátis' : brl(cents);
  const optionByCents = (cents) => shipping.find((o) => o.cents === cents);
  // Prazo em dias de cada opção (o mesmo texto da cotação na página de produto).
  shipping = shipping.map((o) => (o.prazo ? o : { ...o, maxDays: o.maxDays ?? o.days, prazo: deliveryDaysText({ minDays: o.minDays, maxDays: o.maxDays ?? o.days }) }));

  // Cupons: só aparecem depois que a migração 015 rodou no banco (checado de novo a cada minuto enquanto faltar).
  let couponsOn = null;
  let couponsCheckedAt = 0;
  async function couponsReady() {
    if (couponsOn || Date.now() - couponsCheckedAt < 60_000) return Boolean(couponsOn);
    couponsCheckedAt = Date.now();
    const { rows: [r] } = await db.query("SELECT to_regprocedure('sports.apply_order_coupon(uuid,text)') IS NOT NULL AS ok").catch(() => ({ rows: [] }));
    couponsOn = Boolean(r?.ok);
    return couponsOn;
  }
  const couponCode = (value) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
  const couponMessages = { invalido: 'Cupom inválido ou fora da validade.', esgotado: 'Este cupom atingiu o limite de usos.',
    ja_usado: 'Você já usou este cupom. Ele tem limite de usos por cliente.' };
  // Limite por cliente (migração 056): o banco reconhece o comprador por e-mail, celular ou CPF.
  let perCustomerOn = null; let perCustomerAt = 0;
  async function perCustomerReady() {
    if (perCustomerOn || Date.now() - perCustomerAt < 60_000) return Boolean(perCustomerOn);
    perCustomerAt = Date.now();
    const { rows: [r] } = await db.query("SELECT to_regprocedure('sports.apply_order_coupon(uuid,text,text[])') IS NOT NULL AS ok").catch(() => ({ rows: [] }));
    perCustomerOn = Boolean(r?.ok);
    return perCustomerOn;
  }
  // Carrinho abandonado (migração 057): só com o "pode me lembrar" marcado pelo cliente na finalização.
  let draftsOn = null; let draftsAt = 0;
  async function draftsReady() {
    if (draftsOn || Date.now() - draftsAt < 60_000) return Boolean(draftsOn);
    draftsAt = Date.now();
    const { rows: [r] } = await db.query("SELECT to_regclass('sports.checkout_drafts') IS NOT NULL AS ok").catch(() => ({ rows: [] }));
    draftsOn = Boolean(r?.ok);
    return draftsOn;
  }
  /** O cookie de escopo autoriza ver pedidos: no banco vai só o hash dele. */
  const scopeHash = (scope) => createHash('sha256').update('carrinho:' + scope).digest('hex');
  /** Liga o pedido criado ao contato guardado deste navegador (falha aqui nunca impede a compra). */
  async function linkDraft(scope, orderId) {
    if (!(await draftsReady())) return;
    await db.query('UPDATE sports.checkout_drafts SET order_id = $2, updated_at = now() WHERE scope_hash = $1', [scopeHash(scope), orderId])
      .catch((e) => log('checkout.lembrete.erro', e?.code ?? 'SEM_CODIGO'));
  }
  /** Dados do comprador para as chaves: e-mail e celular como digitados; o CPF só como HMAC (nunca aberto no banco). */
  const buyerKeyArgs = (buyer) => {
    const cpf = String(buyer?.cpf ?? '').replace(/\D/g, '');
    return [buyer?.email ?? null, buyer?.telefone ?? null, cpfKey && cpf.length === 11 ? createHmac('sha256', cpfKey).update('cupom:' + cpf).digest('hex').slice(0, 40) : null];
  };
  /** Desconto calculado pelo banco (nunca pelo navegador). { code, discount } ou { code, error }. Com buyer, confere o limite por cliente. */
  async function quoteCoupon(code, subtotal, buyer = null) {
    if (!code) return null;
    if (code.length < 3) return { code, error: couponMessages.invalido };
    const porCliente = buyer && (buyer.email || buyer.telefone) && await perCustomerReady();
    const { rows: [e] } = porCliente
      ? await db.query('SELECT * FROM sports.coupon_evaluate($1, $2, sports.chaves_cliente($3, $4, $5))', [code, subtotal, ...buyerKeyArgs(buyer)])
      : await db.query('SELECT * FROM sports.coupon_evaluate($1, $2)', [code, subtotal]);
    if (!e || e.reason === 'invalido') return { code, error: couponMessages.invalido };
    if (e.reason === 'minimo') return { code, error: `Este cupom vale para compras a partir de ${brl(e.min_subtotal_cents)} em produtos.` };
    if (e.reason) return { code, error: couponMessages[e.reason] ?? couponMessages.invalido };
    return { code: e.code, discount: e.discount_cents };
  }
  /**
   * Cupom guardado no navegador (pop-up de WhatsApp ou aplicado antes): { coupon } quando vale para este subtotal,
   * { hint } quando falta chegar ao mínimo (fica guardado e entra sozinho depois). Inválido/esgotado: esquece o cupom.
   */
  async function savedCouponFor(req, res, base, buyer = null) {
    const code = savedCoupon(req);
    if (!code || !(await couponsReady())) return {};
    const q = await quoteCoupon(code, base, buyer);
    if (q?.discount) return { coupon: q };
    const { rows: [c] } = await db.query('SELECT kind, value, min_subtotal_cents FROM sports.coupons WHERE code = $1', [code]);
    const { rows: [e] } = await db.query('SELECT reason FROM sports.coupon_evaluate($1, $2)', [code, base]);
    if (c && e?.reason === 'minimo') {
      const what = c.kind === 'percent' ? `de ${c.value}%` : `de ${brl(c.value)}`;
      return { hint: `Seu cupom ${what} (${code}) será aplicado em compras acima de ${brl(c.min_subtotal_cents)}.` };
    }
    forgetCoupon(req, res);
    return {};
  }

  async function priced(lines) {
    if (!lines.size) return { items: [], subtotal: 0, missing: 0, benefits: noBenefits() };
    const { rows } = await db.query(
      `SELECT c.sku, c.slug, c.product_name, c.size_label, c.color_label, c.unit_price_cents, c.unlimited_stock, c.available_quantity,
         (SELECT i.storage_key FROM sports.product_images i WHERE i.product_id = p.id ORDER BY i.position LIMIT 1) AS storage_key
       FROM sports.checkout_catalog c JOIN sports.products p ON p.slug = c.slug WHERE c.sku = ANY($1::text[])`, [[...lines.keys()]]);
    const bySku = new Map(rows.map((r) => [r.sku, r]));
    const items = [...lines].filter(([sku]) => bySku.has(sku)).map(([sku, quantity]) => ({ ...bySku.get(sku), quantity }));
    // Brindes e desconto de campanha: calculados pelo banco a cada tela (somem se a condição deixar de valer).
    const benefits = items.length ? await promo.cartBenefits(new Map(items.map((i) => [i.sku, i.quantity]))) : noBenefits();
    return { items, subtotal: items.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0), missing: lines.size - items.length, benefits };
  }

  /**
   * 3DS do Mercado Pago. Desafio aberto: fica registrado. Desafio que terminou sem pagamento (não confirmado, cancelado ou
   * vencido) há menos de 1 h: a cobrança volta a esperar o cartão e o cliente tenta de novo no mesmo pedido.
   * Desafio confirmado que seguiu para análise: vale o prazo da análise, contado do desafio.
   */
  async function acompanharDesafio(tx, row, charge) {
    const chave = `desafio:${charge.chargeId}`.slice(0, 200);
    if (charge.challenge) {
      await tx.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type, received_at) VALUES ('mercadopago', $1, $2, 'card_challenge', $3) ON CONFLICT DO NOTHING",
        [chave, row.payment_id, now().toISOString()]);
      return null;
    }
    if (charge.status === 'paid' || charge.status === 'unknown') return null;
    const { rows: [d] } = await tx.query("SELECT received_at FROM sports.payment_events WHERE provider = 'mercadopago' AND event_id = $1", [chave]);
    if (!d) return null;
    const inicio = new Date(d.received_at).getTime();
    if (charge.status === 'pending') {
      await tx.query('UPDATE sports.payments SET expires_at = greatest(expires_at, $2::timestamptz) WHERE id = $1', [row.payment_id, new Date(inicio + 3 * 86_400_000).toISOString()]);
      return null;
    }
    if (!['refused', 'cancelled', 'expired'].includes(charge.status) || row.order_status !== 'awaiting_payment' || now().getTime() - inicio > 3_600_000) return null;
    const motivo = charge.status === 'refused' ? charge.statusDetail || 'refused' : charge.status === 'expired' || /expired$/.test(charge.statusDetail) ? '3ds_challenge_expired' : 'desafio_cancelado';
    await tx.query('UPDATE sports.payments SET provider_charge_id = $2, expires_at = $3 WHERE id = $1',
      [row.payment_id, MP_PLACEHOLDER + randomUUID(), new Date(now().getTime() + 30 * 60_000).toISOString()]);
    await tx.query('INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type, received_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      ['mercadopago', `recusa:${charge.chargeId}`.slice(0, 200), row.payment_id, `card_refused:${motivo}`.slice(0, 80), now().toISOString()]);
    log('checkout.cartao.desafio_encerrado', motivo, row.order_id);
    return { action: 'retry', reason: 'card-challenge-not-completed' };
  }

  /**
   * Checkout Pro. Recusa até 2 h depois do início: a cobrança volta a esperar e o cliente pode abrir um novo pagamento no mesmo
   * pedido. Pagamento feito ou em análise: a própria order já vence no Mercado Pago, então o prazo local acompanha a análise.
   */
  async function acompanharPro(tx, row, charge) {
    if (charge.status === 'paid' || (charge.status === 'pending' && !charge.aguardando)) {
      const { rows: [p] } = await tx.query("UPDATE sports.payments SET expires_at = greatest(expires_at, created_at + interval '3 days') WHERE id = $1 RETURNING expires_at", [row.payment_id]);
      row.expires_at = p.expires_at;
      return null;
    }
    if (charge.status !== 'refused' || row.order_status !== 'awaiting_payment' || now().getTime() - new Date(row.created_at).getTime() > 2 * 3_600_000) return null;
    await tx.query('UPDATE sports.payments SET provider_charge_id = $2, expires_at = $3 WHERE id = $1', [row.payment_id, MP_PLACEHOLDER + randomUUID(), prazoPro()]);
    await tx.query('INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type, received_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [charge.provider, `recusa:${charge.chargeId}`.slice(0, 200), row.payment_id, `card_refused:${charge.statusDetail || ''}`.slice(0, 80), now().toISOString()]);
    log('checkout.cartao.recusado', charge.statusDetail || charge.status, row.order_id);
    return { action: 'retry', reason: 'card-refused' };
  }

  /**
   * Asaas sem pagamento: a página continua valendo até o prazo local. Vencida (pelo prazo ou pelo aviso do Asaas, sempre depois
   * de a API mostrar que ninguém pagou), a cobrança termina como recusada, se houve recusa, ou expirada.
   */
  async function esperarAsaas(tx, row, charge) {
    if (row.payment_status !== 'pending') return { action: 'ignore', reason: 'unpaid-terminal-state' };
    if (!charge.vencido && new Date(row.expires_at) > now()) return { action: 'ignore', reason: 'waiting-card' };
    const { rows: [r] } = await tx.query("SELECT 1 FROM sports.payment_events WHERE payment_id = $1 AND event_type LIKE 'card_refused:%' LIMIT 1", [row.payment_id]);
    const paymentStatus = r ? 'refused' : 'expired';
    await tx.query('UPDATE sports.payments SET status = $2::sports.payment_status WHERE id = $1', [row.payment_id, paymentStatus]);
    await tx.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ('asaas', $1, $2, $3) ON CONFLICT DO NOTHING",
      [`encerrado:${charge.chargeId}`, row.payment_id, paymentStatus]);
    return { action: 'transition', reason: 'checkout-expired', paymentStatus };
  }

  /**
   * Aplica um snapshot verificado do gateway (webhook ou consulta).
   * aceitarRevisao (só pelo painel, por um administrador): um pagamento que o gateway confirma como pago, com o valor do
   * pedido, mas que caiu em revisão (ex.: pago depois do prazo local) confirma o pedido se ele ainda aguarda pagamento.
   */
  async function applyVerifiedCharge(charge, eventId, { aceitarRevisao = false } = {}) {
    let pago = null, revisao = null;
    const result = await inTransaction(db, async (tx) => {
      const lock = () => tx.query(
        `SELECT p.id AS payment_id, p.order_id, p.provider_charge_id, p.amount_cents, p.status AS payment_status, p.expires_at, p.created_at,
                o.status AS order_status, o.total_cents
         FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id
         WHERE p.provider = $2 AND p.provider_charge_id = $1 FOR UPDATE OF p, o`, [charge.chargeId, charge.provider]);
      let { rows: [row] } = await lock();
      // Mercado Pago (cartão): a cobrança local nasce sem id; um pagamento aprovado/em análise do próprio pedido,
      // com o mesmo valor, assume essa cobrança (ex.: a resposta da criação se perdeu e chegou pelo webhook).
      if (!row && PAGINA[charge.provider] && charge.method === 'card' && ['paid', 'pending'].includes(charge.status) && UUID.test(charge.orderId ?? '')) {
        await tx.query(
          `UPDATE sports.payments SET provider_charge_id = $1, expires_at = greatest(expires_at, $4::timestamptz) WHERE order_id = $2 AND provider = $5 AND status = 'pending'
             AND provider_charge_id LIKE 'mp-pendente:%' AND amount_cents = $3`, [charge.chargeId, charge.orderId, charge.amountCents, prazoCartao(charge), charge.provider]);
        ({ rows: [row] } = await lock());
      }
      if (!row && charge.pro && charge.status === 'paid' && UUID.test(charge.orderId ?? '')) {
        // Pago por um link antigo do mesmo pedido (o cliente já tinha aberto outro): nunca some calado, o painel é avisado uma vez.
        const { rowCount } = await tx.query(
          `INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type)
           SELECT $3, $1, id, 'review:paid-on-old-link' FROM sports.payments WHERE order_id = $2 ORDER BY created_at DESC LIMIT 1 ON CONFLICT DO NOTHING`,
          [`link-antigo:${charge.chargeId}`.slice(0, 200), charge.orderId, charge.provider]);
        if (rowCount) { revisao = charge.orderId; log('checkout.cartao.link_antigo_pago', charge.chargeId, charge.orderId); }
        return { action: 'review', reason: 'paid-on-old-link' };
      }
      if (!row) return { action: 'ignore', reason: 'payment-not-found' };
      if (charge.provider === 'asaas') {
        if (charge.aguardando) return esperarAsaas(tx, row, charge);
        // Cobrança sem referência: o vínculo com o pedido é o id do checkout, que a loja criou e gravou nesta cobrança.
        charge = { ...charge, orderId: charge.orderId ?? row.order_id };
      }
      if (PAGINA[charge.provider] && charge.method === 'card' && row.payment_status === 'pending') {
        const r = charge.pro ? await acompanharPro(tx, row, charge) : await acompanharDesafio(tx, row, charge);
        if (r) return r;
      }
      const { rows: [prev] } = await tx.query('SELECT event_id FROM sports.payment_events WHERE provider = $1 AND event_id = $2', [charge.provider, eventId]);
      let decision = decideVerifiedPixEvent({
        payment: { provider: charge.provider, providerChargeId: row.provider_charge_id, merchantId: charge.merchantId, orderId: row.order_id,
          amountCents: row.amount_cents, currency: 'BRL', status: row.payment_status, expiresAt: new Date(row.expires_at).toISOString() },
        order: { id: row.order_id, totalCents: row.total_cents, status: row.order_status, canConfirmPayment: row.order_status === 'awaiting_payment' },
        charge, eventId, now: now().toISOString(),
        previousEvent: prev ? { provider: charge.provider, eventId, chargeId: charge.chargeId } : undefined,
      });
      if (decision.action === 'reject') {
        log('checkout.pix.rejeitado', decision.reason);
        // Gateway diz "pago", mas valor, moeda ou pedido não batem: o pedido NÃO é confirmado e o painel é avisado uma vez
        // (evento próprio, separado do evento do gateway, que continua livre para uma nova tentativa).
        if (charge.status === 'paid' && ['amount-mismatch', 'currency-mismatch', 'charge-identity-mismatch'].includes(decision.reason)) {
          const { rowCount } = await tx.query(
            'INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
            [charge.provider, `divergente:${charge.chargeId}:${decision.reason}`.slice(0, 200), row.payment_id, `review:${decision.reason}`]);
          if (rowCount && row.order_status === 'awaiting_payment') revisao = row.order_id;
        }
        return decision;
      }
      if (!decision.event) return decision; // duplicado
      if (decision.action === 'review' && aceitarRevisao && charge.status === 'paid' && row.order_status === 'awaiting_payment' &&
          ['pending', 'expired'].includes(row.payment_status) && charge.amountCents === row.total_cents) {
        log('checkout.pix.revisao_aceita', decision.reason, row.order_id);
        decision = { ...decision, action: 'transition', reason: 'admin-accepted-review', paymentStatus: 'paid',
          paidAt: new Date(Math.min(Date.parse(charge.paidAt) || now().getTime(), now().getTime())).toISOString(), orderStatus: 'confirmed' };
      }
      if (decision.action === 'transition') {
        await tx.query('UPDATE sports.payments SET status = $2::sports.payment_status, paid_at = coalesce($3::timestamptz, paid_at) WHERE id = $1',
          [row.payment_id, decision.paymentStatus, decision.paidAt ?? null]);
        if (decision.orderStatus === 'confirmed') {
          await tx.query("UPDATE sports.orders SET status = 'confirmed' WHERE id = $1", [row.order_id]);
          pago = row.order_id;
          await tx.query("INSERT INTO sports.order_history (order_id, status) VALUES ($1, 'confirmed')", [row.order_id]);
          // Estoque finito (se houver): a reserva vira baixa definitiva.
          const { rows: reservations } = await tx.query(
            "UPDATE sports.stock_reservations SET state = 'consumed' WHERE order_id = $1 AND state = 'active' RETURNING variant_id, quantity", [row.order_id]);
          for (const r of reservations) {
            await tx.query('UPDATE sports.inventory SET on_hand = on_hand - $2, reserved = reserved - $2 WHERE variant_id = $1', [r.variant_id, r.quantity]);
            await tx.query("INSERT INTO sports.stock_movements (variant_id, order_id, quantity_delta, reason) VALUES ($1, $2, $3, 'sale') ON CONFLICT DO NOTHING",
              [r.variant_id, row.order_id, -r.quantity]);
          }
        }
      }
      const type = decision.action === 'transition' ? decision.paymentStatus : `${decision.action}:${decision.reason}`;
      await tx.query('INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [charge.provider, eventId, row.payment_id, type.slice(0, 80)]);
      if (decision.action === 'review') {
        log('checkout.pix.revisao', decision.reason, row.order_id);
        if (charge.status === 'paid' && row.order_status === 'awaiting_payment') revisao = row.order_id;
      }
      return decision;
    });
    if (revisao) avisar({ tipo: 'revisao', orderId: revisao });
    // PagBank: a página continuaria aceitando outro cartão depois de paga; fecha para ninguém pagar duas vezes.
    if (pago && charge.provider === 'pagbank') {
      await gw.pagbank?.client.cancelPayment(charge.chargeId).catch((e) => log('checkout.pagbank.encerrar', e?.code ?? 'SEM_CODIGO'));
    }
    // Confirmação pelo WhatsApp só depois de gravar: uma falha no envio nunca desfaz o pagamento.
    if (pago && onPaid) await Promise.resolve().then(() => onPaid(pago)).catch(() => log('checkout.aviso_pago', 'SEM_CODIGO'));
    // API de Conversões da Meta: compra paga, uma vez por pedido (só de quem aceitou medição/publicidade).
    if (pago && conversions) await Promise.resolve().then(() => conversions.purchase(pago)).catch(() => log('meta.conversoes.compra', 'SEM_CODIGO'));
    return result;
  }

  /** Aviso do PagBank: traz só o pedido. Relê o checkout dele na API e aplica o resultado (pagamento, recusa ou estorno). */
  async function applyPagBankNotice(orderId) {
    const { rows: [pay] } = await db.query("SELECT id, provider_charge_id FROM sports.payments WHERE order_id = $1 AND provider = 'pagbank' ORDER BY created_at DESC LIMIT 1", [orderId]);
    const charge = pay && gw.pagbank ? await gw.pagbank.client.findPayment(pay.provider_charge_id) : null;
    if (!charge) return { action: 'ignore', reason: 'payment-not-found' };
    const r = await applyVerifiedCharge(charge, `pagbank:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
    if (charge.pagamentos > 1) {
      // Dois pagamentos aprovados no mesmo pedido: o painel é avisado uma vez para devolver um deles.
      const { rowCount } = await db.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ('pagbank', $1, $2, 'review:paid-twice') ON CONFLICT DO NOTHING", [`duplicado:${charge.chargeId}`, pay.id]);
      if (rowCount) { log('checkout.pagbank.pago_duas_vezes', charge.chargeId, orderId); avisar({ tipo: 'revisao', orderId }); }
    }
    return r;
  }

  /** Asaas: guarda o motivo no pagamento (o cliente vê na página do pedido; o painel, no diagnóstico). O último vale. */
  const anotarAsaas = (q, paymentId, checkoutId, tipo) => q.query(
    `INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type, received_at) VALUES ('asaas', $1, $2, $3, $4)
     ON CONFLICT (provider, event_id) DO UPDATE SET event_type = excluded.event_type, received_at = excluded.received_at`,
    [`recusa:${checkoutId}`, paymentId, tipo, now().toISOString()]);

  /**
   * Aviso do Asaas (ou volta do cliente à loja): traz só o checkout e uma dica do que houve. Relê as cobranças na API e aplica o
   * resultado. Recusa e cancelamento não existem na API: valem pelo aviso autenticado, e só enquanto ela mostrar que ninguém pagou.
   */
  async function applyAsaasNotice(checkoutId, tipo = null) {
    // Checkout atual do pedido ou um anterior, já encerrado (pago por um link antigo: o painel precisa saber).
    const { rows: [pay] } = await db.query(
      `SELECT p.id, p.order_id, p.provider = 'asaas' AND p.provider_charge_id = $1 AS atual FROM sports.payments p
       WHERE (p.provider = 'asaas' AND p.provider_charge_id = $1)
          OR p.id = (SELECT payment_id FROM sports.payment_events WHERE provider = 'asaas' AND event_id = $2)
       ORDER BY 3 DESC LIMIT 1`, [checkoutId, `recusa:${checkoutId}`]);
    let charge = pay && gw.asaas ? await gw.asaas.client.findPayment(checkoutId) : null;
    if (!charge) return { action: 'ignore', reason: 'payment-not-found' };
    charge = { ...charge, orderId: charge.orderId ?? pay.order_id };
    const fechou = tipo === 'cancelado' ? charge.aguardando : tipo === 'reprovado' && charge.status !== 'paid' && (charge.aguardando || charge.status !== 'pending');
    if (fechou) {
      // A cobrança volta a esperar o cartão e o cliente abre outra página no mesmo pedido (até 2 h depois de finalizar).
      const reaberta = await inTransaction(db, async (tx) => {
        const { rows: [p] } = await tx.query(
          `SELECT p.id FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id
           WHERE p.provider = 'asaas' AND p.provider_charge_id = $1 AND p.status = 'pending' AND o.status = 'awaiting_payment' AND p.created_at > $2 FOR UPDATE OF p, o`,
          [checkoutId, new Date(now().getTime() - 2 * 3_600_000).toISOString()]);
        if (!p) return false;
        await anotarAsaas(tx, p.id, checkoutId, tipo === 'reprovado' ? 'card_refused:high_risk' : 'card_cancelled');
        await tx.query('UPDATE sports.payments SET provider_charge_id = $2, expires_at = $3 WHERE id = $1', [p.id, MP_PLACEHOLDER + randomUUID(), prazoPro()]);
        return true;
      });
      if (reaberta) return { action: 'retry', reason: 'checkout-closed' };
    }
    // Recusa com a página ainda aberta: o cliente tenta outro cartão nela mesma.
    if (tipo === 'recusado' && charge.aguardando && pay.atual) await anotarAsaas(db, pay.id, checkoutId, 'card_refused:asaas_declined');
    const r = await applyVerifiedCharge({ ...charge, vencido: tipo === 'expirado' }, `asaas:${checkoutId}:${charge.providerStatus}`.slice(0, 200));
    // Uma vez cada: pago duas vezes, contestação (chargeback) por etapa e estorno.
    const alertar = async (eventId, evento, motivo) => {
      const { rowCount } = await db.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ('asaas', $1, $2, $3) ON CONFLICT DO NOTHING", [eventId, pay.id, evento]);
      if (rowCount) { log('checkout.asaas.' + motivo, checkoutId, pay.order_id); avisar({ tipo: 'revisao', orderId: pay.order_id, motivo }); }
    };
    if (charge.pagamentos > 1) await alertar(`duplicado:${checkoutId}`, 'review:paid-twice', 'duplicado');
    if (charge.contestacao) await alertar(`contestacao:${checkoutId}:${charge.contestacao}`, `review:${charge.contestacao.toLowerCase().replaceAll('_', '-')}`, 'contestacao');
    if (r.action === 'transition' && r.paymentStatus === 'refunded') avisar({ tipo: 'revisao', orderId: pay.order_id, motivo: 'estorno' });
    if (r.action === 'review' && r.reason === 'refund-amount-needs-reconciliation') avisar({ tipo: 'revisao', orderId: pay.order_id, motivo: 'estorno_parcial' });
    return r;
  }

  /**
   * InfinitePay: o aviso e a volta do cliente trazem só os códigos da venda. Confere na API e aplica; null = não confirmada.
   * Os códigos ficam gravados, porque a API não consulta só pelo pedido (é com eles que o painel confere de novo).
   */
  async function applyInfinitePayNotice({ orderId, slug, nsu }) {
    const charge = await gw.infinitepay?.client.checkPayment({ orderId, slug, nsu });
    if (!charge) return null;
    const { rows: [pay] } = await db.query("SELECT id, status, checkout_ref FROM sports.payments WHERE order_id = $1 AND provider = 'infinitepay' ORDER BY created_at DESC LIMIT 1", [orderId]);
    if (pay?.checkout_ref && pay.checkout_ref !== charge.checkoutRef && pay.status === 'paid') {
      const { rowCount } = await db.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ('infinitepay', $1, $2, 'review:paid-twice') ON CONFLICT DO NOTHING", [`duplicado:${nsu}`, pay.id]);
      if (rowCount) { log('checkout.infinitepay.pago_duas_vezes', nsu, orderId); avisar({ tipo: 'revisao', orderId }); }
      return { action: 'review', reason: 'paid-twice' };
    }
    if (pay && pay.status !== 'paid') await db.query('UPDATE sports.payments SET checkout_ref = $2 WHERE id = $1', [pay.id, charge.checkoutRef]);
    return applyVerifiedCharge(charge, `infinitepay:${nsu}`);
  }

  /**
   * Painel: relê no gateway a cobrança mais recente do pedido e aplica o resultado (mesmas regras do webhook).
   * Serve de reserva quando o aviso do gateway não chegou e o cliente não voltou à página do pedido.
   * Resposta: { situacao: confirmado | revisao | pendente | expirado | recusado | cancelado | estornado | nao_encontrado
   *   | sem_cobranca | sem_gateway | ja_processado, pedido, pagamento, gateway, motivo }
   */
  // Migração 053: cada consulta ao gateway fica registrada (último retorno, quando e por quem). Nunca impede a consulta.
  let checksOk = null;
  async function registrarConsulta(orderId, paymentId, provider, origem, actorId, situacao, gatewayStatus) {
    try {
      if (checksOk === null) checksOk = (await db.query("SELECT to_regclass('sports.payment_checks') IS NOT NULL AS ok")).rows[0]?.ok === true;
      if (!checksOk) return;
      await db.query(`INSERT INTO sports.payment_checks (order_id, payment_id, origem, actor_id, provider, gateway_status, situacao)
        VALUES ($1, $2, $3, $4, $5, $6, $7)`, [orderId, paymentId ?? null, origem, actorId ?? null, provider ?? null,
        gatewayStatus == null ? null : String(gatewayStatus).slice(0, 60), String(situacao).slice(0, 30)]);
    } catch (error) { log('checkout.consulta.registro', error?.code ?? 'SEM_CODIGO'); }
  }

  async function recheckPayment(orderId, { aceitarRevisao = false, origem = 'painel', actorId = null } = {}) {
    const ler = async () => (await db.query(
      `SELECT o.status AS pedido, p.id, p.provider, p.provider_charge_id, p.status, p.created_at, p.amount_cents, p.expires_at${COLUNAS_LINK}
       FROM sports.orders o LEFT JOIN LATERAL (SELECT * FROM sports.payments WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1) p ON true
       WHERE o.id = $1`, [orderId])).rows[0];
    const antes = await ler();
    if (!antes) return { situacao: 'nao_encontrado' };
    if (!antes.id) return { situacao: 'sem_cobranca', pedido: antes.pedido };
    const base = { pedido: antes.pedido, pagamento: antes.status, provedor: antes.provider };
    if (antes.pedido !== 'awaiting_payment' || !['pending', 'expired'].includes(antes.status)) return { situacao: 'ja_processado', ...base };
    const g = gw[antes.provider];
    if (!g) return { situacao: 'sem_gateway', ...base };
    const charge = await g.client.findByReference(orderId, antes);
    if (!charge) { await registrarConsulta(orderId, antes.id, antes.provider, origem, actorId, 'nao_encontrado', null); return { situacao: 'nao_encontrado', ...base }; }
    const eventId = (aceitarRevisao ? `painel:${charge.chargeId}:revisao` : `${g.provider}:${charge.chargeId}:${charge.providerStatus}`).slice(0, 200);
    const r = await applyVerifiedCharge(charge, eventId, { aceitarRevisao });
    const depois = await ler();
    const NOMES = { pending: 'pendente', expired: 'expirado', refused: 'recusado', cancelled: 'cancelado', refunded: 'estornado' };
    const situacao = depois.pedido === 'confirmed' && depois.status === 'paid' ? 'confirmado'
      : charge.status === 'paid' ? 'revisao' : NOMES[charge.aguardando && depois.status !== 'pending' ? depois.status : charge.status] ?? 'pendente';
    await registrarConsulta(orderId, antes.id, antes.provider, origem, actorId, situacao, charge.providerStatus ?? charge.status);
    return { situacao, pedido: depois.pedido, pagamento: depois.status, provedor: antes.provider, gateway: charge.providerStatus ?? charge.status, motivo: r?.reason ?? null };
  }

  /**
   * Painel (lista de pedidos): confere de uma vez os pedidos dos últimos 3 dias ainda aguardando pagamento.
   * No máximo a cada 2 minutos; VizzionPay/OmegaPay ficam de fora (bloqueiam consultas repetidas).
   */
  let lastSweep = 0;
  async function recheckPending({ limit = 15 } = {}) {
    if (Date.now() - lastSweep < 2 * 60_000) return { conferidos: 0, confirmados: [] };
    lastSweep = Date.now();
    const { rows } = await db.query(
      `SELECT o.id, o.order_number::text AS numero FROM sports.orders o
       JOIN LATERAL (SELECT provider, status FROM sports.payments WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1) p ON true
       WHERE o.status = 'awaiting_payment' AND p.status = 'pending' AND p.provider NOT IN ('vizzionpay', 'omegapay')
         AND o.created_at > now() - interval '3 days'
       ORDER BY o.created_at DESC LIMIT $1`, [limit]);
    const confirmados = [];
    for (const o of rows) {
      try { if ((await recheckPayment(o.id, { origem: 'automatico' })).situacao === 'confirmado') confirmados.push(o.numero); }
      catch (error) { log('checkout.pix.conferencia', error?.code ?? 'SEM_CODIGO'); }
    }
    return { conferidos: rows.length, confirmados };
  }

  /** Garante uma cobrança Pix pendente para o pedido (no máximo uma). */
  async function ensurePix(order, buyer) {
    return inTransaction(db, async (tx) => {
      await tx.query('SELECT id FROM sports.orders WHERE id = $1 FOR UPDATE', [order.order_id]);
      const { rows: [current] } = await tx.query(
        "SELECT status FROM sports.payments WHERE order_id = $1 AND status IN ('pending', 'paid') LIMIT 1", [order.order_id]);
      if (current) return { reused: true };
      const g = gatewayFor(order.total_cents);
      if (!g) throw new CheckoutPixError('NO_GATEWAY_FOR_AMOUNT');
      const { rows: lines } = await tx.query(
        // Brindes (preço zero) não vão para o gateway: ele não aceita item sem valor e o total não muda.
        'SELECT sku_snapshot AS id, product_snapshot AS name, quantity, unit_price_cents AS "unitCents" FROM sports.order_items WHERE order_id = $1 AND unit_price_cents > 0 ORDER BY sku_snapshot', [order.order_id]);
      const { rows: [totals] } = await tx.query('SELECT shipping_cents FROM sports.orders WHERE id = $1', [order.order_id]);
      let pix;
      try {
        pix = await g.client.createPix({
          items: lines, shippingCents: totals?.shipping_cents,
          amountCents: order.total_cents, reference: order.order_id,
          description: `Pedido ${order.order_number} SportsChuteiras`,
          customer: { name: buyer.nome, email: buyer.email, document: buyer.cpf, phone: buyer.telefone },
          address: { street: buyer.rua, number: buyer.numero, complement: buyer.complemento, neighborhood: buyer.bairro, city: buyer.cidade, state: buyer.uf, zipcode: buyer.cep },
          postbackUrl: g.postback,
        });
      } catch (error) {
        if (!error?.retryable) throw error;
        // A cobrança pode ter sido criada mesmo sem resposta: nunca criar outra às cegas.
        const found = await g.client.findByReference(order.order_id).catch(() => null);
        if (!found) throw error;
        pix = { chargeId: found.chargeId, amountCents: found.amountCents, pixCode: null, qrCodeDataUri: null, expiresAt: null };
      }
      if (pix.amountCents !== order.total_cents) throw new CheckoutPixError('AMOUNT_MISMATCH');
      const expires = pix.expiresAt ?? new Date(now().getTime() + 30 * 60_000).toISOString();
      await tx.query(
        `INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, pix_code, pix_qr_data_uri)
         VALUES ($1, $8, $2, $3, $4, 'pending', $5, $6, $7)`,
        [order.order_id, pix.chargeId, randomUUID(), pix.amountCents, expires, pix.pixCode, pix.qrCodeDataUri, g.provider]);
      await setMethod(tx, order.order_id, pix.chargeId, 'pix');
      return { reused: false };
    });
  }

  /** Comprador do pedido para o Mercado Pago: contato, entrega e histórico, só com dados que a loja tem. */
  async function cardBuyer(orderId) {
    const { rows: [b] } = await db.query(
      'SELECT buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, complement, neighborhood, city, state FROM sports.order_private_details WHERE order_id = $1', [orderId]);
    const buyer = { name: b?.buyer_name, email: b?.buyer_email, phone: b?.buyer_phone,
      address: b ? { zipcode: b.postal_code, street: b.street, number: b.street_number, complement: b.complement, neighborhood: b.neighborhood, city: b.city, state: b.state } : null };
    // Data do cadastro na loja (na primeira compra, ele é criado neste mesmo checkout) e última compra paga: só dados que a loja tem. Uma falha aqui nunca impede o pagamento.
    const { rows: [h] } = await db.query(
      `SELECT (SELECT min(created_at) FROM sports.customers WHERE email = $1) AS desde,
              (SELECT max(p.paid_at) FROM sports.payments p JOIN sports.order_private_details d ON d.order_id = p.order_id
               WHERE p.status = 'paid' AND lower(btrim(d.buyer_email)) = $1 AND p.order_id <> $2) AS ultima`,
      [String(b?.buyer_email ?? '').trim().toLowerCase(), orderId]).catch((e) => { log('checkout.cartao.historico', e?.code ?? 'SEM_CODIGO'); return { rows: [] }; });
    if (h) Object.assign(buyer, { since: h.desde, lastPurchase: h.ultima, historyKnown: true });
    return buyer;
  }

  /** Device ID do navegador, se vier num formato plausível. O log guarda só se ele veio, nunca o valor. */
  const lerDevice = (valor) => {
    const id = /^[A-Za-z0-9._-]{8,512}$/.test(String(valor ?? '')) ? String(valor) : null;
    log('checkout.cartao.device_id', id ? 'presente' : 'ausente');
    return id;
  };
  // security.js (oficial) cria window.MP_DEVICE_SESSION_ID; o ui.js copia para o campo ao enviar. Bloqueado ou lento, o pagamento segue sem ele.
  const campoDevice = cardProvider !== 'mercadopago' ? '' : '<input type="hidden" name="mp_device" data-mp-device-campo>' +
    '<script data-mp-device async src="https://www.mercadopago.com/v2/security.js" view="checkout"></script>';

  /**
   * Página do provedor (Checkout Pro, PagBank ou Asaas): cria a cobrança com o total gravado e a liga à cobrança que ainda espera o cartão.
   * A trava na cobrança impede dois links de pagamento ao mesmo tempo. true = há um link para o cliente.
   */
  async function abrirPro(orderId, { cpf = null, deviceId = null } = {}) {
    // Depois de uma recusa: encerra o link anterior antes de abrir outro. Se ele tiver sido pago nesse meio-tempo, vale o pagamento.
    const { rows: [antes] } = await db.query(
      `SELECT replace(e.event_id, 'recusa:', '') AS id, e.provider FROM sports.payment_events e JOIN sports.payments p ON p.id = e.payment_id
       WHERE p.order_id = $1 AND p.status = 'pending' AND p.provider_charge_id LIKE 'mp-pendente:%' AND e.event_id LIKE 'recusa:%' ORDER BY e.received_at DESC LIMIT 1`, [orderId]);
    if (antes) {
      const c = await (gw[antes.provider]?.client ?? card).cancelPayment(antes.id);
      if (c && ['paid', 'pending'].includes(c.status)) {
        await applyVerifiedCharge({ ...c, orderId: c.orderId ?? orderId }, `${c.provider}:${c.chargeId}:${c.providerStatus}`.slice(0, 200));
        return true;
      }
    }
    // Nova tentativa: o CPF não vem do formulário; usa o que o cliente informou no pedido (gravado cifrado).
    if (!cpf && cpfKey) {
      const { rows: [d] } = await db.query('SELECT cpf_ciphertext AS c FROM sports.order_private_details WHERE order_id = $1', [orderId]);
      try { if (d?.c) cpf = decryptCpf(d.c, cpfKey); } catch { log('checkout.cartao.cpf', 'ilegivel', orderId); }
    }
    const buyer = await cardBuyer(orderId);
    return inTransaction(db, async (tx) => {
      const { rows: [o] } = await tx.query('SELECT id, order_number::text, status, total_cents, shipping_cents FROM sports.orders WHERE id = $1 FOR UPDATE', [orderId]);
      const { rows: [pay] } = await tx.query(
        "SELECT id, provider, provider_charge_id, expires_at FROM sports.payments WHERE order_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [orderId]);
      if (o?.status !== 'awaiting_payment' || !pay || new Date(pay.expires_at) <= now()) return false;
      if (!mpWaiting(pay)) return true;
      const { rows: items } = await tx.query(
        'SELECT sku_snapshot AS sku, product_snapshot AS name, size_snapshot AS size, quantity, unit_price_cents FROM sports.order_items WHERE order_id = $1 ORDER BY product_snapshot', [orderId]);
      const c = await card.createCheckout({ order: o, items, buyer, cpf, returnUrl: `${origin}/pedido/${o.id}${cardProvider === 'pagbank' ? '?retorno=pagbank' : ''}`, maxInstallments: installments?.max ?? 12, deviceId });
      if (c.orderId !== o.id || c.currency !== 'BRL' || c.amountCents !== o.total_cents) throw new CheckoutPixError('AMOUNT_MISMATCH');
      if (!c.checkoutUrl) throw new CheckoutPixError('MP_PRO_SEM_LINK');
      await tx.query('UPDATE sports.payments SET provider = $4, provider_charge_id = $2, expires_at = $3 WHERE id = $1', [pay.id, c.chargeId, prazoPro(), cardProvider]);
      if (cardProvider === 'infinitepay') await tx.query('UPDATE sports.payments SET checkout_url = $2 WHERE id = $1', [pay.id, c.checkoutUrl]);
      return true;
    });
  }

  /**
   * Garante uma sessão de cartão (Stripe) pendente para o pedido (no máximo uma cobrança atual por pedido).
   * O valor é o total gravado no pedido; a Stripe precisa devolver exatamente esse valor em BRL.
   */
  async function ensureCard(order, email) {
    if (!card) throw new CheckoutPixError('NO_CARD_GATEWAY');
    return inTransaction(db, async (tx) => {
      const { rows: [o] } = await tx.query('SELECT id, order_number::text, total_cents FROM sports.orders WHERE id = $1 FOR UPDATE', [order.order_id]);
      const { rows: [current] } = await tx.query(
        "SELECT status FROM sports.payments WHERE order_id = $1 AND status IN ('pending', 'paid') LIMIT 1", [o.id]);
      if (current) return { reused: true };
      if (PAGINA[cardProvider]) {
        const placeholder = MP_PLACEHOLDER + randomUUID();
        // Mercado Pago e PagBank: o pagamento só existe quando o cliente envia o cartão. Esta cobrança local reserva o pedido
        // por 30 min e recebe o id real do pagamento aprovado (POST /pedido/:id/cartao/pagar).
        await tx.query(
          `INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at)
           VALUES ($1, $6, $2, $3, $4, 'pending', $5)`,
          [o.id, placeholder, randomUUID(), o.total_cents, new Date(now().getTime() + 30 * 60_000).toISOString(), cardProvider]);
        await setMethod(tx, o.id, placeholder, 'cartao');
        return { reused: false };
      }
      const { rows: items } = await tx.query(
        'SELECT product_snapshot AS name, size_snapshot AS size, quantity, unit_price_cents FROM sports.order_items WHERE order_id = $1 ORDER BY product_snapshot', [o.id]);
      const s = await card.createSession({ order: o, items, email });
      if (s.amountCents !== o.total_cents || s.currency !== 'BRL') throw new CheckoutPixError('AMOUNT_MISMATCH');
      await tx.query(
        `INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at)
         VALUES ($1, 'stripe', $2, $3, $4, 'pending', $5)`, [o.id, s.chargeId, randomUUID(), s.amountCents, s.expiresAt]);
      await setMethod(tx, o.id, s.chargeId, 'cartao');
      return { reused: false };
    });
  }

  const router = express.Router();
  const form = express.urlencoded({ extended: false, limit: '8kb', parameterLimit: 30 });
  // Com nome: contagem no banco, compartilhada entre instâncias (pagamento e finalização). Sem nome: memória (navegação).
  const limiter = (limit, nome) => (nome ? (o) => limitar(nome, o) : rateLimit)({ windowMs: 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => res.status(429).type('text').send('Muitas tentativas. Aguarde um minuto.') });
  // Formulários só valem quando enviados pela própria loja.
  const sameOrigin = (req, res, next) => req.get('origin') === origin ? next() : res.status(403).type('text').send('Envie o formulário pela loja.');

  router.post('/carrinho/adicionar', limiter(60), sameOrigin, form, async (req, res, next) => {
    try {
      const slug = text(req.body.slug, 100);
      const [size, ...color] = String(req.body.variante ?? '').split('|');
      const qty = Math.min(MAX_QTY, Math.max(1, Number.parseInt(req.body.quantidade, 10) || 1));
      const offer = async (productSlug, sizeLabel, colorLabel) => {
        const { rows: [o] } = await db.query(
          'SELECT sku, unit_price_cents, unlimited_stock, available_quantity FROM sports.checkout_catalog WHERE slug = $1 AND size_label = $2 AND color_label = $3',
          [productSlug, sizeLabel, colorLabel]);
        return o && (o.unlimited_stock || Number(o.available_quantity) > 0) ? o : null;
      };
      const v = await offer(slug, size, color.join('|'));
      // Página de combo (server/combo-pagina.mjs): a chuteira escolhida entra junto; sem ela à venda, nada entra.
      const extraSlug = isComboPage(slug) ? text(req.body.combo_slug, 100) : '';
      const [extraSize, ...extraColor] = String(req.body.combo_variante ?? '').split('|');
      const extra = extraSlug ? await offer(extraSlug, extraSize, extraColor.join('|')) : null;
      // Numeração inexistente ou esgotada: volta ao produto (a reserva definitiva acontece ao criar o pedido).
      if (!v || (extraSlug && !extra)) return res.redirect(303, '/produto/' + encodeURIComponent(slug) + '?erro=numeracao');
      const lines = parseCart(readCookie(req, CART));
      lines.set(v.sku, Math.min(MAX_QTY, (lines.get(v.sku) ?? 0) + qty));
      if (extra) lines.set(extra.sku, Math.min(MAX_QTY, (lines.get(extra.sku) ?? 0) + 1));
      cookie(res, CART, serializeCart(lines), 60 * 60 * 24 * 30);
      // Meta (servidor): mesmo event_id do Pixel no navegador (campo evento_id do formulário). Em segundo plano.
      conversions?.pageEvent(req, { name: 'AddToCart', eventId: eventIdFrom(req.body.evento_id, 'cart'), url: `${origin}/produto/${encodeURIComponent(slug)}`,
        custom: { currency: 'BRL', value: (v.unit_price_cents * qty) / 100, content_type: 'product', content_ids: [slug], contents: [{ id: slug, quantity: qty, item_price: v.unit_price_cents / 100 }], num_items: qty } });
      // "Comprar agora": mesmo carrinho validado, direto para a finalização.
      res.redirect(303, req.body.destino === 'finalizar' ? '/finalizar' : '/carrinho');
    } catch (error) { next(error); }
  });

  router.post('/carrinho/atualizar', limiter(60), sameOrigin, form, (req, res) => {
    const lines = parseCart(readCookie(req, CART));
    const sku = String(req.body.sku ?? '');
    const qty = Number.parseInt(req.body.quantidade, 10);
    if (lines.has(sku)) {
      if (!qty || qty < 1) lines.delete(sku); else lines.set(sku, Math.min(MAX_QTY, qty));
    }
    cookie(res, CART, serializeCart(lines), 60 * 60 * 24 * 30);
    res.redirect(303, '/carrinho');
  });

  // Camisa de brinde: o cliente escolhe o tamanho (PP–GG). Guardado no cookie e aplicado ao rótulo do item do pedido.
  router.post('/carrinho/brinde-tamanho', limiter(60), sameOrigin, form, (req, res) => {
    const sku = String(req.body.sku ?? '');
    const tamanho = String(req.body.tamanho ?? '');
    if (SKU.test(sku) && TAMANHOS_BRINDE.includes(tamanho)) {
      const sizes = parseGiftSizes(readCookie(req, BRINDE));
      sizes.set(sku, tamanho);
      cookie(res, BRINDE, serializeGiftSizes(sizes), 60 * 60 * 24 * 30);
    }
    res.redirect(303, req.body.destino === 'finalizar' ? '/finalizar' : '/carrinho');
  });

  const steps = (current) => '<ol class="checkout-steps" aria-label="Etapas da compra">' +
    ['Carrinho', 'Dados', 'Entrega', 'Pagamento', 'Confirmação'].map((label, i) =>
      `<li data-label="${label}"${i < current ? ' class="is-done"' : ''}${i === current ? ' aria-current="step"' : ''}><span class="sr-only">${label}</span></li>`).join('') + '</ol>';
  // Tela Pix: situação "aguardando pagamento" (confirmada só pelo servidor) e tutorial curto em 3 passos.
  const pixStatus = () => '<p class="pix-status" role="status"><span class="pix-status__dot" aria-hidden="true"></span>Quase lá — aguardando o pagamento</p>';
  const pixPassos = () => '<ol class="pix-passos" aria-label="Como pagar com Pix">' +
    '<li><span class="pix-passo-n">1</span><span>Copie o código Pix acima.</span></li>' +
    '<li><span class="pix-passo-n">2</span><span>Abra o app do seu banco e escolha <b>Pix · Copia e cola</b>.</span></li>' +
    '<li><span class="pix-passo-n">3</span><span>Cole o código, confira o valor e confirme.</span></li></ol>';
  const safe = '<ul class="summary-safe">' +
    `<li>${icon('lock', 16)} ${card ? 'Pix ou cartão, com confirmação do pagamento' : 'Pagamento via Pix, confirmado pelo banco'}</li>` +
    `<li>${icon('shield', 16)} Preços e frete conferidos pela loja antes da cobrança</li>` +
    `<li>${icon('swap', 16)} <span>Troca de numeração conforme a <a href="/trocas-e-devolucoes">política de trocas</a></span></li></ul>` +
    paymentBadges({ card, className: 'pay-badges--sm' });
  /** Linhas de brinde (preço zero) e avisos de "quanto falta" para ganhar um benefício. */
  // Seletor de tamanho da camisa de brinde (só quando o tamanho é de vestuário). Troca só o rótulo; preço/SKU/estoque não mudam.
  const brindeSeletor = (g, destino) => TAMANHOS_BRINDE.includes(g.size)
    ? `<form method="post" action="/carrinho/brinde-tamanho" class="brinde-tamanho" data-brinde-form><input type="hidden" name="sku" value="${esc(g.sku)}"><input type="hidden" name="destino" value="${destino}">` +
      `<label class="brinde-tamanho__campo"><span>Tamanho da camisa</span><select class="select" name="tamanho" data-brinde-select aria-label="Tamanho da camisa do brinde">${TAMANHOS_BRINDE.map((t) => `<option value="${t}"${t === g.size ? ' selected' : ''}>${t}</option>`).join('')}</select></label>` +
      '<noscript><button class="button button--ghost">Trocar tamanho</button></noscript></form>'
    : '';
  // Tamanho escolhido pelo cliente (cookie): sobrescreve só o rótulo exibido do brinde de vestuário.
  const aplicarTamanhoBrinde = (req, benefits) => {
    const escolhas = parseGiftSizes(readCookie(req, BRINDE));
    for (const g of benefits?.gifts ?? []) {
      const t = escolhas.get(g.sku);
      if (t && TAMANHOS_BRINDE.includes(g.size)) g.size = t;
    }
    return benefits;
  };
  // Brinde: linha a R$ 0,00 (o pedido grava o item com preço zero; sports.apply_order_campaigns).
  const giftLines = (benefits, seletor = false) => (benefits?.gifts ?? []).map((g) =>
    `<li class="gift-line"><span>${icon('box', 14)} <b>Brinde:</b> ${esc(g.product_name)} <small>${g.size ? esc(g.size) + ' · ' : ''}1× · ${esc(g.campaign)}</small>${seletor ? brindeSeletor(g, 'finalizar') : ''}</span><b>R$ 0,00</b></li>`).join('');
  // "Quanto falta" das outras promoções (a principal aparece em destaque no topo do carrinho). Texto de admin-web/regra-promocao.mjs.
  const hintsBox = (benefits) => {
    // Regras cujo benefício já está aplicado (brinde ganho ou desconto ativo): não mostram "falta X".
    const aplicadas = new Set([...(benefits?.gifts ?? []).map((g) => g.campaign),
      ...(benefits?.discount?.campaign ? [benefits.discount.campaign] : [])].filter(Boolean));
    const vistos = new Set();
    const list = [];
    for (const h of (benefits?.hints ?? [])) {
      if (h.featured || aplicadas.has(h.campaign)) continue;
      const texto = faltaTexto(h, brl);
      if (!texto) continue;
      const chave = texto + '|' + (h.campaign ?? ''); // mesmo texto e nome: mostra só uma vez (sem alterar o cálculo)
      if (vistos.has(chave)) continue;
      vistos.add(chave); list.push({ h, texto });
      if (list.length === 2) break;
    }
    if (!list.length) return '';
    return '<ul class="benefit-hints">' + list.map(({ h, texto }) => `<li>${icon('tag', 16)} <span>${esc(texto)} <small>(${esc(h.campaign)})</small></span></li>`).join('') + '</ul>';
  };
  /** Promoção principal no topo do carrinho: "Falta 1 item para ganhar a Society" com barra, ou o brinde já ganho. */
  const promoProgress = (benefits) => {
    const won = (benefits?.gifts ?? []).find((g) => g.featured);
    if (won) return `<div class="promo-progress is-done" role="status" data-gift-won="${esc(won.sku)}">${icon('check', 20)}<p><b>Você ganhou ${esc(won.gift || won.product_name)}!</b> <span>Já está no seu carrinho por R$ 0,00.</span></p></div>`;
    const h = (benefits?.hints ?? []).find((x) => x.featured && faltaTexto(x, brl));
    if (!h) return '';
    return `<div class="promo-progress" role="status">${icon(h.benefit === 'gift' ? 'gift' : 'tag', 20)}<p><b>${esc(faltaTexto(h, brl))}</b> <span>${h.benefit === 'gift' ? 'O brinde entra sozinho no carrinho, por R$ 0,00.' : 'O desconto entra sozinho no carrinho.'}</span></p>` +
      `<progress max="100" value="${progresso(h)}" aria-label="Progresso até ${h.benefit === 'gift' ? 'o brinde' : 'o desconto'}">${progresso(h)}%</progress></div>`;
  };
  /** Total = produtos − desconto da campanha − cupom + frete (o mesmo cálculo que o banco faz no pedido). */
  // Linha do resumo. Com `editavel`, mostra foto, modelo, numeração e ±quantidade (o total é refeito no servidor).
  const sumLine = (i, editavel) => editavel
    ? `<li class="sum-item"><span class="sum-thumb" aria-hidden="true">${thumb({ storage_key: i.storage_key, alt_text: '' })}</span>` +
      `<span class="sum-info"><b class="sum-name">${esc(i.product_name)}</b>` +
      `<small class="sum-meta">${isComboPage(i.slug) ? '' : `nº ${esc(i.size_label)}`}</small>` +
      `<span class="qty-mini" data-qty-mini data-sku="${esc(i.sku)}">` +
        `<button type="button" class="icon-btn" data-qty-delta="-1" aria-label="Diminuir quantidade"${i.quantity <= 1 ? ' disabled' : ''}>${icon('minus', 16)}</button>` +
        `<b data-qty-val>${i.quantity}</b>` +
        `<button type="button" class="icon-btn" data-qty-delta="1" aria-label="Aumentar quantidade">${icon('plus', 16)}</button>` +
      `</span></span><b class="sum-price">${esc(brl(i.unit_price_cents * i.quantity))}</b></li>`
    : `<li><span>${esc(i.product_name)} <small>${isComboPage(i.slug) ? '' : `nº ${esc(i.size_label)} · `}${i.quantity}×</small></span><b>${esc(brl(i.unit_price_cents * i.quantity))}</b></li>`;
  const summary = (items, subtotal, option = null, coupon = null, extra = '', benefits = noBenefits(), editavel = false, brindeSeletorOn = false) => {
    const campaign = benefits?.discount_cents ?? 0;
    return `<aside class="checkout-summary${editavel ? ' checkout-summary--editavel' : ''}"><h2>Resumo do pedido</h2><ul class="summary-lines">` +
    items.map((i) => sumLine(i, editavel)).join('') +
    giftLines(benefits, brindeSeletorOn) +
    `</ul><dl class="totals"><div><dt>Subtotal</dt><dd>${esc(brl(subtotal))}</dd></div>` +
    (campaign ? `<div class="discount"><dt>${esc(benefits.discount?.campaign ?? 'Promoção')}</dt><dd>− ${esc(brl(campaign))}</dd></div>` : '') +
    (coupon?.discount ? `<div class="discount"><dt>Cupom ${esc(coupon.code)}</dt><dd>− ${esc(brl(coupon.discount))}</dd></div>` : '') +
    `${option ? `<div><dt data-shipping-name>${esc(option.name)}</dt><dd data-shipping-price>${esc(price(option.cents))}</dd></div>` : `<div><dt>Frete</dt><dd>${esc(shipping.map((o) => price(o.cents)).join(' ou '))}</dd></div>`}` +
    `<div class="total"><dt>Total${option ? '' : ' sem frete'}</dt><dd${option ? ' data-checkout-total' : ''}>${esc(brl(subtotal - campaign - (coupon?.discount ?? 0) + (option?.cents ?? 0)))}</dd></div></dl>` +
    (campaign || coupon?.discount ? `<p class="summary-saving">${icon('tag', 16)} Você economiza <b>${esc(brl(campaign + (coupon?.discount ?? 0)))}</b> nesta compra</p>` : '') +
    hintsBox(benefits) +
    (option ? '' : `<p class="muted">${shipping.map((o) => `${esc(o.name)}: entrega em ${esc(o.prazo)}${o.cents ? ' (' + esc(brl(o.cents)) + ')' : ''}`).join('. ')}. Escolha na finalização.</p>`) + extra + safe + '</aside>';
  };

  router.get('/carrinho', async (req, res, next) => {
    try {
      const { items, subtotal, missing, benefits } = await priced(parseCart(readCookie(req, CART)));
      aplicarTamanhoBrinde(req, benefits);
      const saved = items.length ? await savedCouponFor(req, res, subtotal - (benefits.discount_cents ?? 0)) : {};
      const savedNote = saved.coupon ? `<p class="coupon-saved is-ok">${icon('tag', 16)} <span>Cupom <b>${esc(saved.coupon.code)}</b> aplicado ✅</span></p>`
        : saved.hint ? `<p class="coupon-saved">${icon('tag', 16)} <span>${esc(saved.hint)}</span></p>` : '';
      const giftCards = (benefits.gifts ?? []).map((g) =>
        `<article class="cart-line cart-line--gift"><span class="cart-thumb" aria-hidden="true">${thumb({ storage_key: g.storage_key, alt_text: '' })}</span><div><p class="gift-flag">${icon('box', 14)} Brinde da promoção ${esc(g.campaign)}</p><strong>${esc(g.product_name)}</strong>` +
        `<p class="muted">${g.size ? 'Tamanho ' + esc(g.size) + ' · ' : ''}${esc(g.color ?? '')} · 1 unidade</p><p class="price"><b>R$ 0,00</b> <small class="gift-free">Brinde</small></p></div>` +
        `<div class="cart-line-actions">${brindeSeletor(g, 'carrinho')}<small class="muted">Incluído automaticamente enquanto a compra cumprir a condição.</small></div></article>`).join('');
      const social = items.length ? await proof().catch(() => '') : '';
      const body = !items.length
        ? `<section class="wrap block"><div class="empty">${icon('bag', 40)}<h1 class="page-title">Seu carrinho está vazio</h1><p>Escolha sua chuteira por tipo de campo, marca ou numeração.</p><p><a class="button button--primary button--lg" href="/catalogo">Ver chuteiras ${icon('arrow')}</a></p></div></section>`
        : '<section class="wrap block checkout-page">' + steps(0) +
          `<div class="checkout-head"><h1 class="page-title">Seu carrinho <small class="muted">(${items.reduce((n, i) => n + i.quantity, 0)})</small></h1><a class="continue" href="/catalogo">${icon('back', 18)} Continuar comprando</a></div>` +
          (missing ? '<p class="notice">Algum item saiu do catálogo e foi removido do carrinho.</p>' : '') +
          '<div class="checkout-grid"><div class="cart-lines">' + promoProgress(benefits) + items.map((i) =>
            `<article class="cart-line"><a class="cart-thumb" href="/produto/${esc(i.slug)}" tabindex="-1" aria-hidden="true">${thumb({ storage_key: i.storage_key, alt_text: '' })}</a><div><a href="/produto/${esc(i.slug)}"><strong>${esc(i.product_name)}</strong></a>` +
            `<p class="muted">${isComboPage(i.slug) ? '' : `Numeração ${esc(i.size_label)} · `}${esc(i.color_label)}</p><p class="price"><b>${esc(brl(i.unit_price_cents * i.quantity))}</b>${i.quantity > 1 ? ` <small class="muted">${i.quantity} × ${esc(brl(i.unit_price_cents))}</small>` : ''}</p></div>` +
            '<div class="cart-line-actions">' +
            `<form method="post" action="/carrinho/atualizar" class="qty-form"><input type="hidden" name="sku" value="${esc(i.sku)}">` +
            `<span class="stepper"><button type="button" class="icon-btn" data-step="-1" aria-label="Diminuir quantidade">${icon('minus', 16)}</button>` +
            `<input type="number" name="quantidade" min="0" max="${MAX_QTY}" value="${i.quantity}" inputmode="numeric" aria-label="Quantidade de ${esc(i.product_name)}">` +
            `<button type="button" class="icon-btn" data-step="1" aria-label="Aumentar quantidade">${icon('plus', 16)}</button></span>` +
            '<noscript><button class="button button--ghost">Atualizar</button></noscript></form>' +
            `<form method="post" action="/carrinho/atualizar" class="remove-form"><input type="hidden" name="sku" value="${esc(i.sku)}"><input type="hidden" name="quantidade" value="0"><button class="link-button">Remover</button></form></div></article>`).join('') +
          giftCards + '</div>' + summary(items, subtotal, null, saved.coupon ?? null,
            savedNote + shippingCalcBox({ origem: 'carrinho' }) + `<p class="checkout-actions"><a class="button button--buy button--lg" href="/finalizar">Finalizar compra ${icon('arrow')}</a></p>` +
            social, benefits) + '</div></section>' +
          // Barra fixa do celular (ui.js mostra quando o botão do resumo sai da tela; sem JS fica oculta).
          `<div class="buybar cartbar" data-cartbar hidden><div class="wrap"><span><small data-cartbar-label>Total</small><b data-cartbar-total></b></span><a class="button button--buy" href="/finalizar">Finalizar compra ${icon('arrow')}</a></div></div>`;
      render(res, { title: 'Carrinho', description: 'Seu carrinho na SportsChuteiras.', body, robots: 'noindex' });
    } catch (error) { next(error); }
  });

  // Validade da cotação: fixada quando o formulário é aberto, para que reenviar o mesmo
  // formulário (duplo clique, botão voltar) gere exatamente a mesma tentativa e o mesmo pedido.
  // Usa o relógio real (o banco confere com clock_timestamp()).
  const freshValidity = () => new Date(Math.floor(Date.now() / 1000) * 1000 + 25 * 60_000).toISOString();
  const keptValidity = (value) => {
    const ms = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(value) ? Date.parse(value) : NaN;
    return ms > Date.now() + 15_000 && ms <= Date.now() + 30 * 60_000 ? value : null;
  };
  const field = (name, label, b, extra = '') => `<label>${label}<input name="${name}" value="${esc(b?.[name] ?? '')}" ${extra}></label>`;
  function checkoutForm(res, { items, subtotal, buyer = {}, errors = [], attempt, validity = freshValidity(), coupon = null, couponsOn = false, benefits = noBenefits(), couponHint = '', social = '', eventId = '', remind = false, cfg = {}, previaToken = '' }) {
    const chosen = shipping.find((o) => o.id === buyer.frete) ?? shipping[0];
    const discount = (coupon?.discount ?? 0) + (benefits?.discount_cents ?? 0);
    const c = cfg;
    // Blocos/campos opcionais: desligados pela configuração do painel (ligados por padrão).
    const temCupom = couponsOn && opcionalOn(c, 'cupom');
    const temLembrete = remind && opcionalOn(c, 'lembrete');
    const temProva = opcionalOn(c, 'prova_social') ? social : '';
    // Blocos da finalização extraídos para poderem ser agrupados em etapas no modo compacto.
    const etapas = etapasOn(c);
    const stepN = (n) => etapas ? '' : `<span class="step-n">${n}</span>`;
    const fsDados = `<fieldset><legend>${stepN(1)}${esc(cTxt(c, 'bloco_dados'))}</legend>` +
      (buyer.daConta ? '<p class="notice wide">Preenchemos com os dados da sua <a href="' + esc(buyer.enderecosHref ?? '/minha-conta') + '">conta</a>. Confira o endereço; se mudar aqui, vale só para esta compra.</p>' : '') +
      field('nome', 'Nome completo', buyer, 'required maxlength="120" autocomplete="name"').replace('<label>', '<label class="wide">') +
      field('email', 'E-mail', buyer, 'type="email" required maxlength="160" autocomplete="email"') +
      field('telefone', 'Celular com DDD', buyer, 'type="tel" required maxlength="20" autocomplete="tel-national" inputmode="tel"') +
      field('cpf', 'CPF', buyer, 'required maxlength="14" inputmode="numeric"') + '</fieldset>';
    // CEP primeiro: o resto do endereço fica em .endereco-detalhe e o JS só o revela quando o CEP é válido
    // (sem JS, tudo aparece normalmente, como hoje).
    const fsEndereco = `<fieldset><legend>${stepN(2)}${esc(cTxt(c, 'bloco_endereco'))}</legend>` +
      field('cep', 'CEP', buyer, 'placeholder="Digite o CEP e o endereço se preenche" required maxlength="9" inputmode="numeric" autocomplete="postal-code"').replace('<label>', '<label class="wide">') +
      '<p class="field-hint" data-cep-dica>Digite seu CEP para liberar o endereço e o frete.</p>' +
      '<div class="endereco-detalhe" data-endereco-detalhe>' +
      '<div class="campo-par campo-par--rua">' +
      field('rua', 'Rua', buyer, 'required maxlength="160" autocomplete="address-line1"') +
      field('numero', 'Número', buyer, 'required maxlength="20"') +
      '</div>' +
      '<div class="campo-par">' +
      field('bairro', 'Bairro', buyer, 'required maxlength="80"') +
      (opcionalOn(c, 'complemento') ? field('complemento', 'Complemento (opcional)', buyer, 'maxlength="80" autocomplete="address-line2"') : '') +
      '</div>' +
      '<div class="campo-par campo-par--cidade">' +
      field('cidade', 'Cidade', buyer, 'required maxlength="80" autocomplete="address-level2"') +
      `<label>Estado<select name="uf" required><option value="">Escolha</option>${UFS.map((u) => `<option${buyer.uf === u ? ' selected' : ''}>${u}</option>`).join('')}</select></label>` +
      '</div>' +
      '</div></fieldset>';
    // Frete em cartões empilhados; só o SEDEX (expresso) leva o logo dos Correios. O JS esconde o bloco até o CEP ser confirmado.
    // Cartão de frete no modelo do print: selo redondo à esquerda (Correios só no expresso), nome + prazo no meio, preço à direita.
    const freteCard = (o) => {
      const correios = FRETE_CORREIOS.has(o.id);
      const checked = (buyer.frete ?? shipping[0].id) === o.id;
      const gratis = o.cents === 0;
      const selo = correios
        ? `<span class="ship-card__logo ship-card__logo--correios">${correiosMark}</span>`
        : `<span class="ship-card__logo ship-card__logo--full">${icon('truck', 22)}</span>`;
      return `<label class="check ship-card${correios ? ' ship-card--correios' : ''}">` +
        `<input type="radio" name="frete" value="${esc(o.id)}" data-cents="${o.cents}" data-name="${esc(o.name)}"${checked ? ' checked' : ''} required>` +
        selo +
        `<span class="ship-card__body"><strong>${esc(o.name)}</strong><small class="ship-card__meta">Entrega em ${esc(o.prazo)}</small></span>` +
        `<b class="ship-card__price${gratis ? ' ship-card__price--free' : ''}">${esc(price(o.cents))}</b>` +
        '</label>';
    };
    const fsEntrega = `<fieldset class="shipping-choice"><legend>${stepN(3)}${esc(cTxt(c, 'bloco_entrega'))}</legend>` +
      '<div class="ship-list" data-frete-bloco>' +
      '<p class="ship-empty" data-frete-vazio hidden>Confirme o CEP para ver as opções de frete.</p>' +
      shipping.map(freteCard).join('') + '</div></fieldset>';
    // Pagamento: Pix em primeiro, marcado como recomendado; cartão em seguida. Botão mostra o valor; "Continuar com cartão"
    // reaproveita o provedor (Stripe/Mercado Pago). Linha discreta do provedor só quando o Mercado Pago processa.
    const valorPagar = esc(brl(subtotal - discount + chosen.cents));
    const labelPix = esc(cTxt(c, 'botao_pix'));
    const labelCartao = esc(card ? cTxt(c, 'botao_cartao') : cTxt(c, 'botao_pix'));
    const metodoCartao = card && buyer.pagamento === 'cartao';
    const mpNota = PAGINA[cardProvider] && cardProvider !== 'mercadopago'
      ? `<p class="pay-processor">${icon('shield', 14)} <span>${mpPix ? `Pix processado com segurança pelo Mercado Pago e cartão pel${NO[cardProvider].slice(1)} ${PAGINA[cardProvider]}.` : `Cartão processado com segurança pel${NO[cardProvider].slice(1)} ${PAGINA[cardProvider]}.`}</span></p>`
      : (cardProvider === 'mercadopago' || mpPix)
      ? `<p class="pay-processor">${icon('shield', 14)} <span>Pagamento processado com segurança pelo Mercado Pago.</span></p>` : '';
    // Símbolo oficial do Pix (Banco Central), na cor original; o cartão usa um ícone de cartão de crédito.
    const pixMark = '<img class="pay-ic pay-ic--pix" src="/assets/pagamento/pix.svg" alt="Pix" width="34" height="34" decoding="async">';
    const blocoPagamento =
      (temCupom ? couponField(coupon, couponHint) : '') +
      (card
        ? `<fieldset class="pay-choice"><legend>${stepN(4)}${esc(cTxt(c, 'bloco_pagamento'))}</legend>` +
          `<label class="check pay-option pay-option--pix"><input type="radio" name="pagamento" value="pix"${metodoCartao ? '' : ' checked'} required>${pixMark}<span><strong>Pix <span class="pay-chip">Recomendado</span></strong><br><small class="muted">${esc(cTxt(c, 'pix_opcao_texto'))}</small></span></label>` +
          `<label class="check pay-option"><input type="radio" name="pagamento" value="cartao"${metodoCartao ? ' checked' : ''}>${icon('card')}<span><strong>${esc(cTxt(c, 'cartao_opcao_titulo'))}</strong><br><small class="muted">${cardPro ? 'Você paga na página segura' : 'Na próxima tela, em ambiente seguro'} ${PAGINA[cardProvider] ? `${DO[cardProvider]} ${PAGINA[cardProvider]}. À vista ou em até ${installments?.max ?? 12}x` : 'da Stripe. O valor é o total do pedido'}.</small></span></label>` +
          mpNota + '</fieldset>'
        : `<fieldset><legend>${stepN(4)}${esc(cTxt(c, 'bloco_pagamento'))}</legend><div class="pay-option">${pixMark}<p><strong>Pix</strong><br><small class="muted">${esc(cTxt(c, 'pix_opcao_texto'))}</small></p></div>${mpNota}</fieldset>`) +
      (temLembrete ? `<label class="check check--lembrete"><input type="checkbox" name="lembrete" data-lembrete${buyer.lembrete ? ' checked' : ''}><span>Se eu não terminar agora, pode me lembrar deste carrinho pelo WhatsApp ou e-mail. <small class="muted">Guardamos nome, contato e itens por até 30 dias; desmarque para apagar.</small></span></label>` : '') +
      `<label class="check"><input type="checkbox" name="aceite"${buyer.aceite ? ' checked' : ''} required><span>Li e aceito os <a href="/termos" target="_blank">Termos de Uso</a> e a <a href="/trocas-e-devolucoes" target="_blank">Política de Trocas</a>.</span></label>` +
      '<p class="muted">Seus dados são usados para entrega, emissão da cobrança e atendimento, conforme a <a href="/privacidade" target="_blank">Política de Privacidade</a>.</p>' +
      `<button class="button button--primary button--lg" data-pay-submit${card ? ` data-label-pix="${labelPix}" data-label-cartao="${labelCartao}"` : ''}>${icon('lock', 18)} <span data-pay-label>${metodoCartao ? labelCartao : labelPix}</span> <span class="pay-btn-value" data-pay-value>${valorPagar}</span></button>`;
    // Indicador de 3 etapas (só no modo compacto; o JS atualiza o estado ativo).
    const etapaNav = etapas ? '<ol class="checkout-etapas-nav" data-etapa-nav aria-label="Etapas da finalização">' +
      [['dados', cTxt(c, 'bloco_dados')], ['entrega', cTxt(c, 'bloco_entrega')], ['pagamento', cTxt(c, 'bloco_pagamento')]]
        .map(([g, l], i) => `<li data-go="${g}"${i === 0 ? ' aria-current="step"' : ''}><span class="etapa-dot">${i + 1}</span><span class="etapa-label">${esc(l)}</span></li>`).join('') + '</ol>' : '';
    // No modo compacto, os blocos ficam em grupos .etapa (sem "hidden": sem JS, tudo aparece como a página única de hoje).
    const grupos = etapas
      ? `<div class="etapa" data-etapa="dados">${fsDados}</div>` +
        `<div class="etapa" data-etapa="entrega">${fsEndereco}${fsEntrega}</div>` +
        `<div class="etapa" data-etapa="pagamento">${blocoPagamento}</div>`
      : fsDados + fsEndereco + fsEntrega + blocoPagamento;
    render(res, {
      title: cTxt(c, 'final_titulo'), description: card ? 'Dados para entrega e pagamento via Pix ou cartão.' : 'Dados para entrega e pagamento via Pix.',
      minimal: true, robots: 'noindex', ...checkoutLook(c, previaToken),
      // Início de checkout medido na abertura desta página (vale para o carrinho e para "Comprar agora").
      analyticsEvent: errors.length ? null : { name: 'begin_checkout', payload: { currency: 'BRL', value: Math.max(0, subtotal - discount) / 100, ...(eventId ? { event_id: eventId } : {}) } },
      body: '<section class="wrap block checkout-page checkout-page--min">' + steps(1) +
        `<div class="checkout-head"><h1 class="page-title">${esc(cTxt(c, 'final_titulo'))}</h1><a class="continue" href="/carrinho">${icon('back', 18)} Voltar ao carrinho</a></div>` +
        checkoutBanner(c) +
        (errors.length ? `<div class="notice notice--error" role="alert"><strong>Confira os dados:</strong><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '') +
        `<div class="checkout-grid checkout-grid--finalizar">` + etapaNav +
        `<form ${previaToken ? `method="get" action="/previa-checkout/${esc(previaToken)}"` : 'method="post" action="/finalizar"'} class="checkout-form${etapas ? ' checkout-form--etapas' : ''}"${etapas ? ' data-etapas' : ''} data-subtotal="${subtotal - discount}">` +
        `<input type="hidden" name="tentativa" value="${esc(attempt)}"><input type="hidden" name="validade" value="${esc(validity)}">` +
        // Enter num campo envia o pedido (primeiro botão do formulário), não o "Aplicar" do cupom.
        (temCupom ? `<button class="sr-only" tabindex="-1" aria-hidden="true">${card ? 'Finalizar pedido' : 'Gerar Pix'}</button>` : '') +
        grupos + (cardPro && !previaToken ? campoDevice : '') +
        '</form>' + summary(items, subtotal, chosen, coupon?.discount ? coupon : null, temProva, benefits, !previaToken, !previaToken) + '</div></section>',
    }, errors.length ? 422 : 200);
  }
  // "Aplicar" e "Remover" recarregam a tela sem criar pedido (formnovalidate: não exige o resto do formulário).
  const couponField = (coupon, hint = '') => '<fieldset class="coupon-field"><legend>Cupom de desconto</legend>' +
    (hint && !coupon?.discount ? `<p class="coupon-saved">${icon('tag', 16)} <span>${esc(hint)}</span></p>` : '') +
    (coupon?.discount
      ? `<p class="coupon-ok">Cupom <strong>${esc(coupon.code)}</strong> aplicado: − ${esc(brl(coupon.discount))} nos produtos.</p><input type="hidden" name="cupom" value="${esc(coupon.code)}">` +
        '<button class="link-button" name="acao" value="remover_cupom" formnovalidate>Remover cupom</button>'
      : '<div class="coupon-row"><label>Código do cupom<input name="cupom" maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + esc(coupon?.code ?? '') + '"' +
        (coupon?.error ? ' aria-invalid="true" aria-describedby="cupom-erro"' : '') + '></label>' +
        '<button class="button button--ghost" name="acao" value="cupom" formnovalidate>Aplicar</button></div>' +
        (coupon?.error ? `<p class="field-error" id="cupom-erro" role="alert">${esc(coupon.error)}</p>` : '')) +
    '</fieldset>';

  // CEP → endereço, consultado pelo servidor (o navegador não fala com terceiros). Só preenche campos vazios.
  /** Endereço do CEP (ViaCEP): { endereco } | { inexistente: true } | { falha: true }. */
  async function lookupCep(cep) {
    try {
      const r = await fetchImpl(`https://viacep.com.br/ws/${cep}/json/`, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(4000) });
      if (r.status === 400) return { inexistente: true };
      const d = r.ok ? await r.json() : null;
      if (!d) return { falha: true };
      if (d.erro) return { inexistente: true };
      const uf = String(d.uf ?? '').toUpperCase();
      return { endereco: { rua: text(d.logradouro, 160), bairro: text(d.bairro, 80), cidade: text(d.localidade, 80), uf: UFS.includes(uf) ? uf : '' } };
    } catch { return { falha: true }; }
  }
  router.get('/cep/:cep', limiter(30), async (req, res) => {
    const cep = digits(req.params.cep);
    if (cep.length !== 8) return res.status(400).json({ erro: true });
    const found = await lookupCep(cep);
    if (found.inexistente) return res.status(404).json({ erro: true });
    if (found.falha) return res.status(502).json({ erro: true });
    res.set('Cache-Control', 'public, max-age=86400').json(found.endereco);
  });

  /**
   * Cotação pública de entrega (página de produto e carrinho), sem login e sem endereço completo.
   *   GET /frete/cotacao?cep=00000-000&slug=…&variante=40|Preto&quantidade=1   (produto; variante opcional)
   *   GET /frete/cotacao?cep=00000-000&origem=carrinho                          (itens reais do carrinho)
   * Só leitura: não cria pedido, cobrança, reserva nem envio, e não grava cookie. Preço e prazo vêm da mesma
   * tabela que a finalização usa (server/frete.mjs).
   */
  router.get('/frete/cotacao', limiter(30), async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const fail = (status, erro, mensagem) => res.status(status).json({ erro, mensagem });
    try {
      const cep = validCep(typeof req.query.cep === 'string' ? req.query.cep : '');
      if (!cep) return fail(400, 'cep', 'Digite um CEP com 8 números.');
      let items;
      if (req.query.origem === 'carrinho') {
        ({ items } = await priced(parseCart(readCookie(req, CART))));
        if (!items.length) return fail(409, 'itens', 'Seu carrinho está vazio.');
      } else {
        const slug = text(req.query.slug, 100);
        const quantity = Number.parseInt(req.query.quantidade ?? '1', 10);
        if (!slug) return fail(400, 'itens', 'Produto não informado.');
        if (!(quantity >= 1 && quantity <= MAX_QTY)) return fail(400, 'itens', `Escolha de 1 a ${MAX_QTY} unidades.`);
        const variante = typeof req.query.variante === 'string' ? req.query.variante.slice(0, 200) : '';
        const [size, ...color] = variante.split('|');
        const { rows } = await db.query(
          `SELECT sku, size_label, unlimited_stock, available_quantity FROM sports.checkout_catalog
            WHERE slug = $1 AND ($2 = '' OR (size_label = $2 AND color_label = $3))`, [slug, variante ? size : '', color.join('|')]);
        const open = rows.filter((v) => v.unlimited_stock || Number(v.available_quantity) > 0);
        if (!rows.length) return fail(404, 'itens', variante ? 'Esta numeração não está mais à venda.' : 'Produto não encontrado.');
        if (!open.length) return fail(409, 'itens', variante ? 'Esta numeração está sem estoque.' : 'Este produto está sem estoque.');
        items = [{ sku: variante ? open[0].sku : null, size_label: variante ? open[0].size_label : null, quantity }];
      }
      const quote = quoteShipping({ cep, items, options: shipping, now: now() });
      if (quote.error) return fail(400, quote.error, 'Não foi possível calcular a entrega.');
      const found = await lookupCep(cep);
      if (found.inexistente) return fail(404, 'cep', 'CEP não encontrado. Confira os números.');
      res.json({
        ...quote,
        local: found.endereco?.cidade ? { cidade: found.endereco.cidade, uf: found.endereco.uf } : null,
        itens: items.map((i) => ({ sku: i.sku, numeracao: i.size_label, quantidade: i.quantity })),
      });
    } catch (error) { next(error); }
  });

  /**
   * "Pode me lembrar deste carrinho" (migração 057). O navegador manda nome, e-mail e celular quando o cliente marca
   * a opção; desmarcar apaga. Itens e preços vêm do carrinho no servidor, nunca do navegador.
   */
  router.post('/finalizar/lembrete', limiter(30, 'lembrete'), sameOrigin, express.json({ limit: '2kb' }), async (req, res, next) => {
    try {
      if (!(await draftsReady())) return res.status(204).end();
      const hash = scopeHash(scopeOf(req, res));
      if (req.body?.lembrete !== true) {
        await db.query('DELETE FROM sports.checkout_drafts WHERE scope_hash = $1 AND order_id IS NULL', [hash]);
        return res.status(204).end();
      }
      let tel = String(req.body.telefone ?? '').replace(/\D/g, '').slice(0, 13);
      if ((tel.length === 12 || tel.length === 13) && tel.startsWith('55')) tel = tel.slice(2);
      if (tel.length !== 10 && tel.length !== 11) return res.status(422).json({ ok: false, motivo: 'telefone' });
      const email = String(req.body.email ?? '').trim().toLowerCase().slice(0, 160);
      const nome = String(req.body.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const lines = parseCart(readCookie(req, CART));
      const { items, subtotal } = await priced(lines);
      if (!items.length) return res.status(204).end();
      const resumo = items.map((i) => ({ produto: i.product_name, tamanho: i.size_label, quantidade: i.quantity, preco: i.unit_price_cents }));
      await db.query("DELETE FROM sports.checkout_drafts WHERE updated_at < now() - interval '30 days'");
      await db.query(
        `INSERT INTO sports.checkout_drafts (scope_hash, buyer_name, buyer_email, buyer_phone, cart, items, subtotal_cents)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
         ON CONFLICT (scope_hash) DO UPDATE SET buyer_name = excluded.buyer_name, buyer_email = excluded.buyer_email,
           buyer_phone = excluded.buyer_phone, cart = excluded.cart, items = excluded.items, subtotal_cents = excluded.subtotal_cents,
           updated_at = now(), order_id = NULL,
           -- Carrinho novo depois de um pedido: volta a ser um contato em aberto.
           contacted_at = CASE WHEN sports.checkout_drafts.order_id IS NULL THEN sports.checkout_drafts.contacted_at END,
           created_at = CASE WHEN sports.checkout_drafts.order_id IS NULL THEN sports.checkout_drafts.created_at ELSE now() END`,
        [hash, nome, /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : '', tel, serializeCart(lines), JSON.stringify(resumo), subtotal]);
      res.status(204).end();
    } catch (error) { next(error); }
  });

  /** Link do WhatsApp/e-mail da recuperação: refaz o carrinho (e o cupom, se veio no link) e abre o carrinho. */
  router.get('/carrinho/recuperar/:id', limiter(30, 'recuperar'), async (req, res, next) => {
    try {
      if (!UUID.test(req.params.id) || !(await draftsReady())) return res.redirect(303, '/carrinho');
      const { rows: [d] } = await db.query('SELECT cart FROM sports.checkout_drafts WHERE id = $1', [req.params.id.toLowerCase()]);
      const lines = parseCart(d?.cart);
      if (lines.size) {
        // Junta com o que já estiver no carrinho deste navegador.
        const atual = parseCart(readCookie(req, CART));
        for (const [sku, q] of lines) atual.set(sku, Math.min(MAX_QTY, Math.max(q, atual.get(sku) ?? 0)));
        cookie(res, CART, serializeCart(atual), 60 * 60 * 24 * 30);
      }
      const code = couponCode(req.query.cupom);
      if (code.length >= 3 && await couponsReady()) saveCoupon(req, res, code);
      res.redirect(303, '/carrinho');
    } catch (error) { next(error); }
  });

  /** "Voltar" na página de pagamento cai aqui com o carrinho já vazio: leva ao pedido que ainda espera pagamento neste navegador. */
  async function pedidoAberto(req) {
    const scope = readCookie(req, SCOPE);
    if (!UUID.test(scope)) return null;
    const { rows: [o] } = await db.query(
      `SELECT o.id FROM sports.orders o JOIN sports.order_assembly_requests a ON a.order_id = o.id JOIN sports.payments p ON p.order_id = o.id
       WHERE a.checkout_scope = $1 AND o.status = 'awaiting_payment' AND p.status = 'pending' AND p.expires_at > $2 ORDER BY p.created_at DESC LIMIT 1`,
      [scope.toLowerCase(), now().toISOString()]);
    return o ? '/pedido/' + o.id : null;
  }

  router.get('/finalizar', async (req, res, next) => {
    try {
      scopeOf(req, res);
      const { items, subtotal, benefits } = await priced(parseCart(readCookie(req, CART)));
      if (!items.length) return res.redirect(303, await pedidoAberto(req) ?? '/carrinho');
      aplicarTamanhoBrinde(req, benefits);
      const saved = await savedCouponFor(req, res, subtotal - (benefits.discount_cents ?? 0));
      const eventId = conversions ? eventIdFrom(null, 'ini') : '';
      if (conversions) {
        const value = Math.max(0, subtotal - (benefits.discount_cents ?? 0) - (saved.coupon?.discount ?? 0)) / 100;
        conversions.pageEvent(req, { name: 'InitiateCheckout', eventId, url: origin + '/finalizar', custom: { currency: 'BRL', value, content_type: 'product',
          content_ids: [...new Set(items.map((i) => i.slug))], contents: items.map((i) => ({ id: i.slug, quantity: i.quantity, item_price: i.unit_price_cents / 100 })),
          num_items: items.reduce((n, i) => n + i.quantity, 0) } });
      }
      checkoutForm(res, { items, subtotal, benefits, buyer: (await comprador?.(req)) ?? {}, attempt: randomUUID(), couponsOn: await couponsReady(), coupon: saved.coupon ?? null, couponHint: saved.hint ?? '', social: await proof().catch(() => ''), eventId, remind: await draftsReady(), cfg: await cfg().catch(() => ({})) });
    } catch (error) { next(error); }
  });

  /**
   * Prévia do checkout para o painel (Configurações → Checkout): mostra as telas com DADOS FICTÍCIOS e a
   * configuração do RASCUNHO (por token de 2 h). Não cria pedido, Pix, e-mail nem evento de anúncio — só renderiza.
   * "Pagamento aprovado" aqui é só um exemplo; a confirmação real continua acontecendo no servidor.
   */
  router.get('/previa-checkout/:token', async (req, res, next) => {
    try {
      const c = await cfgPreview(req.params.token);
      if (!c) return render(res, { title: 'Prévia do checkout', minimal: true, robots: 'noindex,nofollow',
        body: '<section class="wrap block checkout-page checkout-page--min"><div class="pix-box"><h2>Prévia indisponível</h2><p>O link de prévia venceu (vale 2 horas). Volte ao painel, salve o rascunho de novo e abra a prévia.</p></div></section>' });
      const estado = String(req.query.estado ?? 'dados');
      const token = req.params.token;
      const aviso = '<p class="preview-flag">Prévia do checkout · dados fictícios, nada é cobrado ou enviado</p>';
      const ship = shipping[0];
      const items = [{ slug: 'exemplo-campo', product_name: 'Chuteira Campo Exemplo', size_label: '40', quantity: 1, unit_price_cents: 29990, sku: 'EX-CAMPO-40', name: 'Chuteira Campo Exemplo', size: '40' }];
      const subtotal = 29990;
      if (estado === 'sucesso' || estado === 'pendente') {
        const pago = estado === 'sucesso';
        const o = { id: '00000000-0000-0000-0000-000000000000', order_number: '000123', status: pago ? 'confirmed' : 'awaiting_payment',
          subtotal_cents: subtotal, discount_cents: 0, shipping_cents: ship.cents, total_cents: subtotal + ship.cents,
          pay: { provider: 'mercadopago', pix_code: 'EXEMPLO', status: pago ? 'paid' : 'pending', created_at: now().toISOString() }, items: [], campaigns: [] };
        let main, titulo;
        if (pago) {
          const view = afterSaleView(o, { at: { confirmed: now().toISOString() }, shipment: null, events: [],
            buyer: { buyer_name: 'Cliente Exemplo', street: 'Rua Exemplo', street_number: '100', complement: '', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', postal_code: '01001000' }, products: [] }, c);
          main = view.body; titulo = view.title;
        } else {
          titulo = 'Falta pouco';
          main = `<div class="pix-box"><h2>${esc(cTxt(c, 'pendente_titulo'))}</h2><p>O Mercado Pago está confirmando o pagamento com o seu cartão. Esta página se atualiza sozinha.</p></div>`;
        }
        return render(res, { title: 'Prévia · ' + titulo, minimal: true, robots: 'noindex,nofollow', ...checkoutLook(c, token),
          body: aviso + `<section class="wrap block checkout-page checkout-page--min">${steps(pago ? 5 : 3)}<h1 class="page-title">${esc(titulo)}</h1><div class="checkout-grid${pago ? ' checkout-grid--after' : ''}"><div>${main}</div></div></section>` });
      }
      if (estado === 'pix') {
        const main = `<div class="pix-box pix-box--pix"><h2>${esc(cTxt(c, 'pix_pagina_titulo'))}</h2>` +
          pixStatus() +
          `<p class="pix-amount"><span>Valor do Pix</span><strong>${esc(brl(subtotal + ship.cents))}</strong></p>` +
          `<button type="button" class="button button--primary button--lg pix-copy">${icon('check', 18)} <span>${esc(cTxt(c, 'pix_copiar'))}</span></button>` +
          '<label class="pix-code-field">Pix copia e cola<textarea readonly rows="4">00020126&lt;código de exemplo da prévia&gt;5204000053039865802BR</textarea></label>' +
          pixPassos() +
          `<p class="muted">Válido até 00/00, 00:00 (exemplo). ${esc(cTxt(c, 'pix_instrucao'))}</p></div>`;
        return render(res, { title: 'Prévia · Pix', minimal: true, robots: 'noindex,nofollow', ...checkoutLook(c, token),
          body: aviso + `<section class="wrap block checkout-page checkout-page--min">${steps(3)}<h1 class="page-title">Pague com Pix</h1><div class="checkout-grid"><div>${main}</div><aside class="checkout-summary"><h2>Itens</h2><ul class="summary-lines"><li><span>Chuteira Campo Exemplo <small>nº 40 · 1×</small></span><b>${esc(brl(subtotal))}</b></li></ul></aside></div></section>` });
      }
      // Padrão: tela de finalização (dados) com a configuração do rascunho.
      return checkoutForm(res, { items, subtotal, benefits: noBenefits(), attempt: '00000000-0000-0000-0000-000000000000',
        couponsOn: await couponsReady().catch(() => false), social: await proof().catch(() => ''), remind: true, cfg: c, previaToken: token,
        buyer: { nome: 'Cliente Exemplo', email: 'cliente@exemplo.com', telefone: '(11) 90000-0000' } });
    } catch (error) { next(error); }
  });

  /** Mesmos benefícios que o cliente viu? (desconto da campanha e SKUs dos brindes) */
  const sameBenefits = (quoted, applied) => (quoted?.discount_cents ?? 0) === (applied?.discount_cents ?? 0) &&
    JSON.stringify((quoted?.gifts ?? []).map((g) => g.sku).sort()) === JSON.stringify([...(applied?.gifts ?? [])].sort());

  router.post('/finalizar', limiter(10, 'finalizar'), sameOrigin, form, async (req, res, next) => {
    try {
      const scope = scopeOf(req, res);
      const { items, subtotal, benefits } = await priced(parseCart(readCookie(req, CART)));
      if (!items.length) return res.redirect(303, '/carrinho');
      aplicarTamanhoBrinde(req, benefits);
      let attempt = UUID.test(req.body.tentativa ?? '') ? req.body.tentativa.toLowerCase() : randomUUID();
      let validity = keptValidity(req.body.validade);
      if (!validity) { validity = freshValidity(); attempt = randomUUID(); }
      const { buyer, errors } = parseBuyer(req.body);
      const option = shipping.find((o) => o.id === req.body.frete);
      buyer.frete = option?.id;
      const byCard = Boolean(card) && req.body.pagamento === 'cartao';
      buyer.pagamento = byCard ? 'cartao' : 'pix';
      const couponsOn = await couponsReady();
      const action = req.body.acao;
      // O cupom vale sobre o valor dos produtos já com o desconto da campanha (mesma regra do banco).
      const campaignCents = benefits.discount_cents ?? 0;
      let coupon = couponsOn && action !== 'remover_cupom' ? await quoteCoupon(couponCode(req.body.cupom), subtotal - campaignCents, buyer) : null;
      // Cupom guardado no navegador (pop-up): entra quando o campo veio vazio e ele vale para esta compra.
      let couponHint = '';
      if (couponsOn && !coupon && action !== 'remover_cupom' && action !== 'cupom') {
        const saved = await savedCouponFor(req, res, subtotal - campaignCents, buyer);
        coupon = saved.coupon ?? null; couponHint = saved.hint ?? '';
      }
      if (action === 'remover_cupom') forgetCoupon(req, res);
      else if (action === 'cupom' && coupon?.discount) saveCoupon(req, res, coupon.code);
      const remind = await draftsReady();
      buyer.lembrete = req.body.lembrete === 'on';
      const checkoutCfg = await cfg().catch(() => ({}));
      const again = (extra) => checkoutForm(res, { items, subtotal, benefits, buyer: { ...buyer, cpf: '' }, couponsOn, couponHint, remind, cfg: checkoutCfg, ...extra });
      if (action === 'cupom' || action === 'remover_cupom') {
        // Só atualiza a tela; nova tentativa para o pedido refletir o cupom escolhido.
        return again({ attempt: randomUUID(), coupon });
      }
      if (coupon?.error) errors.push(coupon.error + ' Remova o cupom ou use outro.');
      const discount = (coupon?.discount ?? 0) + campaignCents;
      if (!option) errors.push('Escolha o tipo de entrega.');
      else if (!byCard && !gatewayFor(subtotal - discount + option.cents)) errors.push(Number.isFinite(pixMaxCents()) && pixMaxCents() > 0
        ? 'No momento o Pix está disponível para pedidos de até ' + brl(pixMaxCents()) + '. Divida a compra em pedidos menores ou fale com o atendimento.'
        : 'O Pix está indisponível no momento. Fale com o atendimento.');
      if (errors.length) return again({ errors, attempt, validity, coupon: coupon?.error ? { code: coupon.code } : coupon });
      const quote = () => ({
        items: items.map((i) => ({ sku: i.sku, quantity: i.quantity, unitPriceCents: i.unit_price_cents })),
        shipping: { offerId: option.id, costCents: option.cents, expiresAt: validity },
      });
      let order;
      for (let tries = 0; !order; tries++) {
        try {
          order = await assembly.assemble({ checkoutScope: scope, attemptId: attempt, acceptedQuote: quote() });
        } catch (error) {
          const retry = error instanceof OrderAssemblyError && ['IDEMPOTENCY_CONFLICT', 'SHIPPING_QUOTE_EXPIRED'].includes(error.code);
          if (!retry || tries) {
            log('checkout.pedido.erro', error?.code ?? 'SEM_CODIGO');
            const message = error.code === 'OUT_OF_STOCK' ? 'Uma das numerações acabou. Revise o carrinho.'
              : error.code === 'PRICE_CHANGED' ? 'O preço de um item mudou. Revise o carrinho.' : 'Não foi possível criar o pedido agora. Tente novamente.';
            return again({ errors: [message], attempt: randomUUID(), coupon });
          }
          attempt = randomUUID();
          validity = freshValidity();
        }
      }
      if (await promo.isReady()) {
        // Brindes e desconto de campanha: o banco confere tudo de novo e reserva o estoque do brinde.
        try {
          const { rows: [r] } = await db.query('SELECT sports.apply_order_campaigns($1::uuid) AS r', [order.order_id]);
          order = { ...order, discount_cents: r.r.discount_cents, total_cents: r.r.total_cents };
          if (!sameBenefits(benefits, r.r)) {
            // A promoção mudou entre a tela e o pedido (terminou, começou ou o brinde acabou). O pedido sem
            // cobrança expira sozinho; o cliente confere as novas condições antes de pagar.
            log('checkout.campanha.mudou', order.order_id);
            const fresh = await priced(parseCart(readCookie(req, CART)));
            aplicarTamanhoBrinde(req, fresh.benefits);
            return checkoutForm(res, { ...fresh, buyer: { ...buyer, cpf: '' }, couponsOn, remind, cfg: checkoutCfg, attempt: randomUUID(), coupon: coupon?.code ? { code: coupon.code } : null,
              errors: ['As condições da promoção mudaram agora há pouco. Confira o resumo atualizado e finalize de novo.'] });
          }
          // Tamanho escolhido para a camisa de brinde: ajusta só o rótulo do item (preço, SKU e estoque reservado não mudam).
          for (const [sku, size] of parseGiftSizes(readCookie(req, BRINDE))) {
            await db.query('UPDATE sports.order_items SET size_snapshot = $2 WHERE order_id = $1 AND sku_snapshot = $3 AND is_gift AND unit_price_cents = 0', [order.order_id, size, sku]);
          }
        } catch (error) {
          log('checkout.campanha.erro', error?.code ?? 'SEM_CODIGO');
          return again({ errors: ['Não foi possível aplicar a promoção agora. Tente novamente.'], attempt: randomUUID(), coupon });
        }
      }
      if (coupon?.discount) {
        // O banco confere o cupom de novo (validade, mínimo, limite de usos) antes de qualquer cobrança.
        try {
          const { rows: [r] } = await perCustomerReady()
            ? await db.query('SELECT sports.apply_order_coupon($1::uuid, $2, sports.chaves_cliente($3, $4, $5)) AS r', [order.order_id, coupon.code, ...buyerKeyArgs(buyer)])
            : await db.query('SELECT sports.apply_order_coupon($1::uuid, $2) AS r', [order.order_id, coupon.code]);
          order = { ...order, discount_cents: r.r.discount_cents, total_cents: r.r.total_cents };
        } catch (error) {
          log('checkout.cupom.erro', error?.code ?? 'SEM_CODIGO');
          if (error?.code === 'P0111' && error?.message === 'ja_usado') {
            return again({ attempt: randomUUID(), coupon: { code: coupon.code, error: couponMessages.ja_usado }, errors: ['O cupom não pôde ser aplicado. Remova-o para continuar.'] });
          }
          // O pedido sem desconto fica sem cobrança e expira sozinho; o cliente refaz com outro cupom.
          return again({ attempt: randomUUID(),
            coupon: { code: coupon.code, error: 'O cupom deixou de valer agora há pouco (limite ou validade).' }, errors: ['O cupom não pôde ser aplicado. Remova-o ou tente outro.'] });
        }
      }
      await db.query(
        `INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, complement, neighborhood, city, state, cpf_ciphertext)
         VALUES ($1,$2,$3,$4,$5,$6,$7,nullif($8,''),$9,$10,$11,$12) ON CONFLICT (order_id) DO NOTHING`,
        [order.order_id, buyer.nome, buyer.email, buyer.telefone, buyer.cep, buyer.rua, buyer.numero, buyer.complemento, buyer.bairro, buyer.cidade, buyer.uf,
          cpfKey ? encryptCpf(buyer.cpf, cpfKey) : null]);
      await saveCustomer(order.order_id);
      await linkDraft(scope, order.order_id);
      let abrir = false;
      try {
        // Cartão: a sessão da Stripe é criada aqui, com o total final do pedido (itens, promoções, cupom e frete).
        const cobranca = byCard ? await ensureCard(order, buyer.email) : await ensurePix(order, buyer);
        if (cobranca && !cobranca.reused) avisar({ tipo: 'pagamento', orderId: order.order_id, metodo: byCard ? 'cartao' : 'pix' });
        if (byCard && cardPro) abrir = await abrirPro(order.order_id, { cpf: buyer.cpf, deviceId: cardProvider === 'mercadopago' ? lerDevice(req.body.mp_device) : null });
      } catch (error) {
        log(byCard ? 'checkout.cartao.erro' : 'checkout.pix.erro', error?.code ?? error?.type ?? 'SEM_CODIGO', error?.detail || '', order.order_id);
        // O pedido existe; a página dele mostra a situação e permite refazer o pedido.
      }
      await recordAttribution(order.order_id, req);
      if (conversions) await conversions.rememberOrder(order.order_id, req);
      cookie(res, CART, '', 0);
      // Cupom usado neste pedido não volta sozinho na próxima compra.
      if (coupon?.discount) forgetCoupon(req, res);
      // Checkout Pro: a página do pedido leva direto ao Mercado Pago (e é para ela que o "voltar" retorna).
      res.redirect(303, '/pedido/' + order.order_id + (abrir ? '?abrir=1' : ''));
    } catch (error) { next(error); }
  });

  // Cliente do painel (migração 034): cria ou atualiza o cadastro pelo e-mail do pedido e liga o pedido a ele.
  // Sem a migração, não faz nada; uma falha aqui nunca impede a compra.
  let customerFn = null; let customerFnAt = 0;
  async function saveCustomer(orderId) {
    try {
      if (customerFn === null || (!customerFn && Date.now() - customerFnAt > 60_000)) {
        customerFnAt = Date.now();
        const { rows: [r] } = await db.query("SELECT to_regprocedure('sports.salvar_cliente_do_pedido(uuid)') IS NOT NULL AS ok");
        customerFn = Boolean(r?.ok);
      }
      if (customerFn) await db.query('SELECT sports.salvar_cliente_do_pedido($1)', [orderId]);
    } catch (error) {
      log('checkout.cliente', /^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO');
    }
  }

  // VizzionPay e OmegaPay (mesma plataforma) bloqueiam consultas repetidas: só como reserva,
  // se o aviso não chegou em 2 min, e no máximo a cada 2 min.
  const lastCheck = new Map();
  /**
   * Aviso da tela do Pix do Mercado Pago. O nome do recebedor só aparece quando confirmado pela loja
   * (MERCADOPAGO_PIX_RECEBEDOR); nunca é deduzido do QR Code.
   */
  const pixProcessorNotice = () => pixRecipientName
    ? `Seu Pix é processado pelo Mercado Pago. No app do banco, o recebedor pode aparecer como <b>${esc(pixRecipientName)}</b>. Confira o valor antes de pagar.`
    : 'Seu Pix é processado pelo Mercado Pago. Confira o valor antes de pagar.';

  function shouldCheck(pay) {
    if (pay.provider !== 'omegapay' && pay.provider !== 'vizzionpay') return true;
    const t = Date.now(); // relógio real: created_at vem do banco
    if (t - new Date(pay.created_at).getTime() < 2 * 60_000 || t - (lastCheck.get(pay.id) ?? 0) < 2 * 60_000) return false;
    if (lastCheck.size > 5000) lastCheck.clear();
    lastCheck.set(pay.id, t);
    return true;
  }

  async function loadOrder(req, id) {
    if (!UUID.test(id)) return null;
    const scope = readCookie(req, SCOPE);
    let { rows: [o] } = !UUID.test(scope) ? { rows: [] } : await db.query(
      `SELECT o.id, o.order_number::text, o.status, o.subtotal_cents, o.discount_cents, o.shipping_cents, o.total_cents
       FROM sports.orders o JOIN sports.order_assembly_requests a ON a.order_id = o.id
       WHERE o.id = $1 AND a.checkout_scope = $2`, [id, scope.toLowerCase()]);
    if (!o) {
      // Outro navegador: só o dono logado, com o e-mail da compra confirmado por código, retoma a MESMA cobrança.
      if (!donoDoPedido || !(await donoDoPedido(req, id))) return null;
      ({ rows: [o] } = await db.query(
        `SELECT o.id, o.order_number::text, o.status, o.subtotal_cents, o.discount_cents, o.shipping_cents, o.total_cents, true AS pela_conta
         FROM sports.orders o WHERE o.id = $1 AND EXISTS (SELECT 1 FROM sports.order_assembly_requests a WHERE a.order_id = o.id)`, [id]));
      if (!o) return null;
    }
    const merchOn = await promo.isReady();
    const { rows: items } = await db.query(
      `SELECT sku_snapshot AS sku, product_snapshot AS name, size_snapshot AS size, quantity, unit_price_cents, ${merchOn ? 'is_gift' : 'false AS is_gift'}
       FROM sports.order_items WHERE order_id = $1 ORDER BY is_gift, product_snapshot`, [id]);
    const { rows: [pay] } = await db.query(
      'SELECT id, provider, provider_charge_id, status, amount_cents, pix_code, pix_qr_data_uri, expires_at, created_at' + COLUNAS_LINK + ' FROM sports.payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1', [id]);
    // Descontos gravados no pedido: campanha (migração 020) e o restante é do cupom.
    const { rows: campaigns } = merchOn
      ? await db.query("SELECT campaign_name, discount_cents FROM sports.order_campaigns WHERE order_id = $1 AND benefit = 'discount'", [id])
      : { rows: [] };
    return { ...o, items, pay, campaigns };
  }

  /**
   * Pós-venda: dados reais do pedido pago para a página de acompanhamento (histórico, envio, rastreio, endereço e fotos).
   * Só é chamado para o navegador dono do pedido (loadOrder confere o cookie do checkout).
   */
  async function afterSale(o) {
    const [history, shipment, events, buyer, products] = await Promise.all([
      db.query('SELECT status, min(created_at) AS at FROM sports.order_history WHERE order_id = $1 GROUP BY status', [o.id]).then((r) => r.rows),
      db.query('SELECT carrier, service_label, tracking_code, shipped_at, estimated_business_days FROM sports.shipments WHERE order_id = $1', [o.id]).then((r) => r.rows[0] ?? null),
      db.query('SELECT description, occurred_at FROM sports.tracking_events WHERE order_id = $1 ORDER BY occurred_at DESC LIMIT 3', [o.id]).then((r) => r.rows),
      db.query('SELECT buyer_name, street, street_number, complement, neighborhood, city, state, postal_code FROM sports.order_private_details WHERE order_id = $1', [o.id]).then((r) => r.rows[0] ?? null),
      db.query(`SELECT DISTINCT ON (p.id) p.slug, p.name, (SELECT im.storage_key FROM sports.product_images im WHERE im.product_id = p.id ORDER BY im.position LIMIT 1) AS storage_key
         FROM sports.order_items i JOIN sports.variants v ON v.id = i.variant_id JOIN sports.products p ON p.id = v.product_id
         WHERE i.order_id = $1 AND i.unit_price_cents > 0 ORDER BY p.id`, [o.id]).then((r) => r.rows),
    ]);
    return { at: Object.fromEntries(history.map((h) => [h.status, h.at])), shipment, events, buyer, products };
  }

  const dayMonth = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

  /** Página de pós-venda (pedido pago): confirmação, etapas reais, entrega, rastreio, ajuda e próximos passos. */
  function afterSaleView(o, a, c = {}) {
    const ship = optionByCents(o.shipping_cents);
    const viaCard = CARD_PROVIDERS.has(o.pay?.provider) && !o.pay?.pix_code;
    const paidAt = a.at.confirmed ?? o.pay?.created_at ?? now();
    const sent = ['shipped', 'in_transit', 'delivered'].includes(o.status);
    const delivered = o.status === 'delivered';
    // Etapas: só as datas gravadas no histórico do pedido; nada é estimado como se já tivesse acontecido.
    const stages = [
      ['Pagamento confirmado', 'check', true, paidAt],
      ['Em separação', 'box', o.status !== 'confirmed', a.at.preparing],
      ['Enviado', 'truck', sent, a.at.shipped ?? a.shipment?.shipped_at ?? a.at.in_transit],
      ['Entregue', 'medal', delivered, a.at.delivered],
    ];
    const current = stages.findLastIndex((st) => st[2]);
    const timeline = '<ol class="after-steps" aria-label="Andamento do pedido">' + stages.map(([label, ic, done, at], i) =>
      `<li class="${done ? 'is-done' : ''}${i === current ? ' is-current' : ''}"${i === current ? ' aria-current="step"' : ''}><span class="after-dot">${icon(ic, 18)}</span>` +
      `<span class="after-label">${esc(label)}${done && at ? `<small>${esc(dayMonth(at))}</small>` : ''}</span></li>`).join('') + '</ol>';
    // Previsão: com o envio registrado, prazo da transportadora; antes disso, o prazo do frete escolhido.
    const eta = previsaoEntrega({ shipment: a.shipment, pagoEm: paidAt, frete: ship });
    const b = a.buyer;
    const address = b ? `${esc(b.street)}, ${esc(b.street_number)}${b.complement ? ' · ' + esc(b.complement) : ''}<br>${esc(b.neighborhood)} · ${esc(b.city)}/${esc(b.state)} · CEP ${esc(b.postal_code.replace(/^(\d{5})(\d{3})$/, '$1-$2'))}` : '';
    const firstName = String(b?.buyer_name ?? '').trim().split(/\s+/)[0] ?? '';
    const tracking = a.shipment?.tracking_code
      ? `<div class="after-card"><h2>${icon('truck', 20)} Rastreio</h2><p class="after-code"><span>${esc(a.shipment.carrier)}${a.shipment.service_label ? ' · ' + esc(a.shipment.service_label) : ''}</span><b>${esc(a.shipment.tracking_code)}</b></p>` +
        (a.events.length ? '<ul class="after-events">' + a.events.map((e) => `<li><time datetime="${esc(new Date(e.occurred_at).toISOString())}">${esc(new Date(e.occurred_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }))}</time> ${esc(e.description)}</li>`).join('') + '</ul>' : '') +
        '<p><a class="link-button" href="/rastrear-pedido">Ver o rastreio completo</a></p></div>'
      : `<div class="after-card"><h2>${icon('truck', 20)} Rastreio</h2><p>Assim que o pedido for postado, o código de rastreio aparece aqui nesta página e em <a href="/rastrear-pedido">Rastrear pedido</a>.</p></div>`;
    const wa = whatsappLink(`Olá! Fiz o pedido nº ${o.order_number} no site da SportsChuteiras e tenho uma dúvida.`);
    const waPhoto = whatsappLink(`Olá! Recebi meu pedido nº ${o.order_number} da SportsChuteiras. Segue a foto com a chuteira!`);
    const review = delivered && a.products.length
      ? `<div class="after-card after-card--review"><h2>${icon('star', 20)} Como foi a sua chuteira?</h2><p>Sua avaliação ajuda outros jogadores a escolher a numeração e o modelo. Com o nº do pedido e o e-mail da compra, ela recebe o selo de compra verificada.</p><ul class="after-products">` +
        a.products.map((p) => `<li><span class="cart-thumb" aria-hidden="true">${thumb({ storage_key: p.storage_key, alt_text: '' })}</span><span>${esc(p.name)}</span><a class="button button--ghost" href="/produto/${esc(p.slug)}?pedido=${esc(o.order_number)}#avaliacoes">Avaliar</a></li>`).join('') + '</ul></div>'
      : '';
    return {
      title: delivered ? 'Pedido entregue!' : sent ? 'Seu pedido está a caminho!' : (firstName ? `Obrigado pela compra, ${firstName}!` : 'Obrigado pela compra!'),
      body:
        `<div class="after-hero"><span class="after-badge">${icon('check', 28)}</span><div><h2>${delivered ? 'Entregue' : esc(cTxt(c, 'sucesso_titulo'))}</h2>` +
        `<p>${!viaCard && !delivered && !sent ? esc(cTxt(c, 'sucesso_texto')) : `${viaCard ? 'Pagamento com cartão aprovado.' : 'Recebemos seu Pix.'} ${delivered ? 'Bom jogo com a chuteira nova!' : sent ? 'Seu pedido já saiu para entrega.' : 'Já vamos preparar o seu pedido.'}`}</p>` +
        `<p class="after-meta"><span>Pedido <b>nº ${esc(o.order_number)}</b></span><span>Total <b>${esc(brl(o.total_cents))}</b></span><span>${viaCard ? icon('card', 14) + ' Cartão' : icon('pix', 14) + ' Pix'}</span></p></div></div>` +
        timeline +
        '<div class="after-grid">' +
        `<div class="after-card"><h2>${icon('clock', 20)} Entrega</h2>` +
        (delivered ? `<p>Entregue${a.at.delivered ? ' em <b>' + esc(dayMonth(a.at.delivered)) + '</b>' : ''}.</p>`
          : eta ? `<p class="after-eta">Previsão: <b>até ${esc(dayMonth(eta))}</b></p><p class="muted">${esc(a.shipment?.shipped_at ? 'Prazo da transportadora a partir da postagem.' : (ship?.name ?? 'Frete') + ': ' + ship.prazo + ' após a confirmação do pagamento.')}</p>` : '') +
        (address ? `<p class="after-address">${address}</p>` : '') + '<p><a href="/entrega">Prazos e envio</a></p></div>' +
        tracking + '</div>' +
        review +
        `<div class="after-card after-card--help"><h2>${icon('chat', 20)} Precisa de ajuda?</h2><ul class="after-links">` +
        (wa ? `<li><a class="button button--primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon('whatsapp', 18)} Falar no WhatsApp</a></li>` : '') +
        `<li><a href="/trocas-e-devolucoes">${icon('swap', 16)} Trocas de numeração e devoluções</a></li><li><a href="/rastrear-pedido">${icon('truck', 16)} Rastrear pedido</a></li></ul>` +
        (delivered && waPhoto ? `<p class="muted">Mande uma foto com a chuteira pelo <a href="${esc(waPhoto)}" target="_blank" rel="noopener">WhatsApp</a>: com a sua autorização, ela pode aparecer em <a href="/clientes">Clientes que receberam</a>.</p>` : '') + '</div>' +
        CANAL_MARCADOR.pedido +
        `<p class="after-continue"><a class="button button--ghost" href="/catalogo">Continuar comprando</a></p>`,
    };
  }

  router.get('/pedido/:id', limiter(60), async (req, res, next) => {
    try {
      // Volta da InfinitePay: os códigos da venda vêm no endereço e são conferidos na API (nunca aceitos como prova). Vale mesmo em outro navegador.
      const venda = gw.infinitepay ? infinitePayRef(req.query) : null;
      const voltouInfinite = venda?.orderId === req.params.id.toLowerCase();
      let conferida = false;
      if (voltouInfinite) {
        try { conferida = Boolean(await applyInfinitePayNotice(venda)); }
        catch (error) { log('checkout.infinitepay.retorno', error?.code ?? 'SEM_CODIGO'); }
      }
      let o = await loadOrder(req, req.params.id);
      if (o && conferida) return res.redirect(303, '/pedido/' + o.id);
      // Volta do Checkout Pro em outro navegador (ex.: pagou pelo app do Mercado Pago): sem o cookie do pedido, nada dele é mostrado.
      const retorno = String(req.query.retorno ?? '');
      const voltouDe = voltouInfinite ? 'infinitepay' : retorno === 'pagbank' ? 'pagbank' : /^asaas(-|$)/.test(retorno) ? 'asaas' : req.query.external_reference === req.params.id ? 'mercadopago' : null;
      if (!o && voltouDe && cardPro && UUID.test(req.params.id)) {
        const wa = whatsappLink(`Olá! Fiz um pagamento com cartão pel${NO[voltouDe].slice(1)} ${PAGINA[voltouDe]} e quero acompanhar o meu pedido.`);
        return render(res, { title: 'Acompanhe o seu pedido', description: 'Retorno do pagamento.', minimal: true, robots: 'noindex',
          body: `<section class="wrap block checkout-page checkout-page--min"><h1 class="page-title">Você voltou ${DO[voltouDe]} ${PAGINA[voltouDe]}</h1><div class="pix-box">` +
            '<p>Por segurança, os detalhes do pedido só aparecem no navegador em que a compra foi feita. Volte a ele para ver a situação do pagamento.</p>' +
            '<p><b>Se o pagamento foi aprovado, não pague de novo:</b> a confirmação chega à loja automaticamente.</p>' +
            (wa ? `<p><a class="button button--primary" href="${esc(wa)}" target="_blank" rel="noopener">Falar com o atendimento</a></p>` : '') + '</div></section>' });
      }
      if (!o) return res.status(404).type('text').send('Pedido não encontrado neste navegador.');
      const c = await cfg().catch(() => ({}));
      const g = gw[o.pay?.provider];
      // Cancelou na página do Asaas (ou ela venceu): fecha aquele link, sem depender do webhook. Cancelada, a cobrança volta a esperar o cartão.
      if (['asaas-cancelado', 'asaas-expirado'].includes(retorno) && gw.asaas && o.status === 'awaiting_payment' && o.pay?.status === 'pending' && o.pay.provider === 'asaas' && !mpWaiting(o.pay)) {
        try {
          await gw.asaas.client.cancelPayment(o.pay.provider_charge_id);
          await applyAsaasNotice(o.pay.provider_charge_id, retorno === 'asaas-cancelado' ? 'cancelado' : 'expirado');
          o = await loadOrder(req, req.params.id);
        } catch (error) { log('checkout.asaas.cancelar', error?.code ?? 'SEM_CODIGO'); }
      }
      // "Já paguei" recarrega esta página: a consulta ao gateway acontece aqui, no servidor, a cada abertura.
      let gatewayPaid = false, desafio = null, checkoutUrl = null, recusa = null, consultou = false;
      if (o.status === 'awaiting_payment' && o.pay?.status === 'pending' && g && shouldCheck(o.pay)) {
        // Não depende só do webhook: consulta o gateway ao abrir a página (VizzionPay/OmegaPay: com intervalo, bloqueiam polling).
        try {
          const charge = await g.client.findByReference(o.id, o.pay);
          if (charge) await applyVerifiedCharge(charge, `${g.provider}:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
          gatewayPaid = charge?.status === 'paid';
          desafio = charge?.challengeUrl ?? null;
          checkoutUrl = charge?.checkoutUrl ?? null;
          recusa = charge?.recusa ?? null;
          consultou = true;
          // Voltou da InfinitePay com uma venda que a API ainda não confirmou: espera em vez de oferecer outro pagamento.
          if (voltouInfinite) { checkoutUrl = null; consultou = false; }
          o = await loadOrder(req, req.params.id);
        } catch (error) { log('checkout.pix.consulta', error?.code ?? 'SEM_CODIGO'); }
      }
      if (checkoutUrl && o.pay?.provider === 'asaas') {
        const { rows: [r] } = await db.query("SELECT event_type FROM sports.payment_events WHERE provider = 'asaas' AND event_id = $1", [`recusa:${o.pay.provider_charge_id}`]);
        if (r?.event_type.startsWith('card_refused:')) recusa = r.event_type;
      }
      const paid = o.pay?.status === 'paid' && ['confirmed', 'preparing', 'shipped', 'in_transit', 'delivered'].includes(o.status);
      const pending = o.status === 'awaiting_payment' && o.pay?.status === 'pending' && new Date(o.pay.expires_at) > now();
      // Pedido pago aberto pela conta em outro navegador: o acompanhamento é o da conta (e a compra não é medida duas vezes).
      if (paid && o.pela_conta) return res.redirect(303, '/minha-conta/pedido/' + o.order_number);
      const campaignCents = o.campaigns.reduce((s, c) => s + c.discount_cents, 0);
      const couponCents = o.discount_cents - campaignCents;
      const lines = '<ul class="summary-lines">' + o.items.map((i) => i.is_gift
        ? `<li class="gift-line"><span>${icon('box', 14)} ${esc(i.name)} <small>${i.size ? esc(i.size) + ' · ' : ''}${i.quantity}×</small></span><b>Grátis</b></li>`
        : `<li><span>${esc(i.name)} <small>nº ${esc(i.size)} · ${i.quantity}×</small></span><b>${esc(brl(i.unit_price_cents * i.quantity))}</b></li>`).join('') + '</ul>' +
        `<dl class="totals"><div><dt>Subtotal</dt><dd>${esc(brl(o.subtotal_cents))}</dd></div>` +
        o.campaigns.map((c) => `<div class="discount"><dt>${esc(c.campaign_name)}</dt><dd>− ${esc(brl(c.discount_cents))}</dd></div>`).join('') +
        (couponCents > 0 ? `<div class="discount"><dt>Desconto do cupom</dt><dd>− ${esc(brl(couponCents))}</dd></div>` : '') +
        `<div><dt>${esc(optionByCents(o.shipping_cents)?.name ?? 'Frete')}</dt><dd>${esc(price(o.shipping_cents))}</dd></div><div class="total"><dt>Total</dt><dd>${esc(brl(o.total_cents))}</dd></div></dl>`;
      let main;
      let after = null;
      if (paid) {
        after = afterSaleView(o, await afterSale(o), c);
        main = after.body;
      } else if (gatewayPaid && o.status === 'awaiting_payment') {
        // O gateway diz "pago", mas o pedido não pôde ser confirmado sozinho (valor divergente, pago após o prazo etc.):
        // o painel já foi avisado. Nunca mandar o cliente pagar de novo nem refazer o pedido.
        main = '<div class="pix-box pix-box--review"><h2>Pagamento em conferência</h2>' +
          '<p>Recebemos a informação do seu pagamento e a loja está conferindo. <b>Não pague de novo.</b> Assim que for confirmado, esta página mostra o pedido aprovado.</p>' +
          (whatsappLink() ? `<p><a class="button button--ghost" href="${esc(whatsappLink(`Olá! Paguei o pedido nº ${o.order_number} e ele está em conferência.`))}" target="_blank" rel="noopener">Falar com o atendimento</a></p>` : '') +
          `<meta http-equiv="refresh" content="30"><p><a class="button button--ghost" href="/pedido/${esc(o.id)}">Atualizar</a></p></div>`;
      } else if (pending && o.pay.provider === 'stripe' && card) {
        // Formulário da Stripe (iframe): o cartão não passa pela loja. A sessão já tem o total deste pedido.
        main = '<div class="pix-box card-box"><h2>Pagamento</h2>' +
          `<p class="card-total"><span>Total do pedido</span><strong>${esc(brl(o.total_cents))}</strong></p>` +
          `<div id="checkout-form" data-stripe-key="${esc(card.publishableKey)}" data-endpoint="/pedido/${esc(o.id)}/cartao"></div>` +
          '<p class="notice notice--error" data-stripe-erro hidden>Não foi possível carregar o pagamento com cartão. Atualize a página ou fale com o atendimento.</p>' +
          `<p class="card-secure">${icon('lock', 14)} Pagamento criptografado e processado pela Stripe. Válido até ${esc(new Date(o.pay.expires_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }))}.</p>` +
          '<script src="https://js.stripe.com/dahlia/stripe.js"></script><script src="/assets/stripe-form.js"></script></div>';
      } else if (pending && o.pay.provider === 'asaas' && checkoutUrl && retorno === 'asaas' && !recusa) {
        // O Asaas só volta por este endereço depois do pagamento, mas a API ainda não mostra a cobrança: confere de novo antes de oferecer o botão.
        main = '<div class="pix-box"><h2>Conferindo o pagamento</h2><p>Estamos confirmando o seu pagamento com o Asaas. Se você já pagou, <b>não pague de novo</b>: esta página se atualiza sozinha.</p>' +
          `<meta http-equiv="refresh" content="10"><p><a class="link-button" href="/pedido/${esc(o.id)}">Ainda não paguei: voltar ao pagamento</a></p></div>`;
      } else if (pending && PAGINA[o.pay.provider] && !o.pay.pix_code && (checkoutUrl || (cardPro && mpWaiting(o.pay)))) {
        // PagBank: a recusa acontece na página dele e o link continua valendo para outra tentativa.
        const provedorPagina = checkoutUrl ? o.pay.provider : cardProvider, pagina = PAGINA[provedorPagina];
        // Checkout Pro: com link, o botão leva à página do Mercado Pago (?abrir=1 abre sozinho, ui.js); sem link (falha ao criar
        // ou pagamento recusado), o botão pede um novo.
        const { rows: [r] } = checkoutUrl ? { rows: recusa ? [{ event_type: recusa }] : [] } : await db.query(
          "SELECT event_type FROM sports.payment_events WHERE payment_id = $1 AND event_id LIKE 'recusa:%' ORDER BY received_at DESC LIMIT 1", [o.pay.id]);
        const aviso = r && r.event_type !== 'card_cancelled' ? motivoRecusa(r.event_type.replace('card_refused:', ''), o.pay.provider) + ' Nada foi cobrado.'
          : req.query.erro === 'cartao' ? 'Não foi possível abrir o pagamento agora. Nada foi cobrado. Tente de novo em instantes.' : '';
        const q = installments ? await installments.quote(o.total_cents, { waitMs: 1500 }) : null;
        const rotulo = `${icon('lock', 18)} Pagar com cartão ${NO[provedorPagina]} ${pagina}`;
        main = '<div class="pix-box card-box"><h2>Pagamento com cartão</h2>' +
          (aviso ? `<p class="notice notice--error" role="alert">${esc(aviso)}</p>` : '') +
          `<p class="card-total"><span>Total do pedido</span><strong>${esc(brl(o.total_cents))}</strong></p>` +
          `<p class="card-installments">${icon('card', 16)} <span>À vista ou em até <b>${esc(installmentText(q, brl) || (installments?.max ?? 12) + 'x')}</b>` +
          (q?.last && !q.last.interestFree && q.last.n > 1 ? ` (total ${esc(brl(q.last.totalCents))}, com juros do cartão)` : '') + '.</span></p>' +
          (checkoutUrl
            ? `<p><a class="button button--primary button--lg" data-mp-pro${req.query.abrir === '1' ? ' data-abrir' : ''} href="${esc(checkoutUrl)}">${rotulo}</a></p>`
            : `<form method="post" action="/pedido/${esc(o.id)}/cartao/abrir">${campoDevice}<button class="button button--primary button--lg">${rotulo}</button></form>`) +
          `<p>Você paga na página ${DO[provedorPagina]} ${pagina} e volta para cá no final. Não é preciso ter conta.</p>` +
          `<p class="card-secure">${icon('lock', 14)} Os dados do cartão são digitados ${NO[provedorPagina]} ${pagina} e não passam pela loja. Válido até ${esc(new Date(o.pay.expires_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }))}.</p>` +
          (checkoutUrl ? `<p><a class="link-button" href="/pedido/${esc(o.id)}">Já paguei: verificar pagamento</a></p>` : '') + '</div>';
      } else if (pending && cardPro && PAGINA[o.pay.provider] && !o.pay.pix_code && !consultou) {
        // O provedor não respondeu: não dá para dizer se já foi pago.
        main = `<div class="pix-box"><h2>Conferindo o pagamento</h2><p>Ainda não conseguimos consultar ${NO[o.pay.provider].slice(1)} ${PAGINA[o.pay.provider]}. Se você já pagou, <b>não pague de novo</b>: esta página se atualiza sozinha.</p>` +
          `<meta http-equiv="refresh" content="20"><p><a class="button button--ghost" href="${esc(voltouInfinite ? req.originalUrl : '/pedido/' + o.id)}">Atualizar</a></p></div>`;
      } else if (pending && mpWaiting(o.pay) && cardProvider === 'mercadopago') {
        // Card Payment Brick do Mercado Pago: os campos do cartão são iframes do Mercado Pago; a loja recebe só o token.
        const { rows: [b] } = await db.query('SELECT buyer_email FROM sports.order_private_details WHERE order_id = $1', [o.id]);
        // Voltou da confirmação do banco sem pagar: diz o motivo antes de oferecer o formulário de novo.
        const { rows: [fim] } = await db.query(
          `SELECT r.event_type FROM sports.payment_events r JOIN sports.payment_events d ON d.provider = r.provider AND d.event_id = replace(r.event_id, 'recusa:', 'desafio:')
           WHERE r.payment_id = $1 AND r.event_id LIKE 'recusa:%' AND r.received_at > $2 ORDER BY r.received_at DESC LIMIT 1`, [o.pay.id, new Date(now().getTime() - 30 * 60_000).toISOString()]);
        const motivo = fim?.event_type.replace('card_refused:', '');
        const avisoDesafio = motivo ? (motivo === 'desafio_cancelado' ? 'A confirmação com o banco foi cancelada.' : rejectionMessage(motivo)) + ' Nada foi cobrado.' : '';
        const max = installments?.max ?? 12;
        const q = installments ? await installments.quote(o.total_cents, { waitMs: 1500 }) : null;
        const parcela = installmentText(q, brl);
        main = '<div class="pix-box card-box"><h2>Pagamento com cartão</h2>' +
          `<p class="card-total"><span>Total do pedido</span><strong>${esc(brl(o.total_cents))}</strong></p>` +
          // Parcelas: o Brick só mostra a escolha depois do número do cartão e do CPF; avisamos antes.
          `<p class="card-installments">${icon('card', 16)} <span>À vista ou em até <b>${esc(parcela || max + 'x')}</b>` +
          (q?.last && !q.last.interestFree && q.last.n > 1 ? ` (total ${esc(brl(q.last.totalCents))}, com juros do cartão)` : '') +
          '. Escolha as parcelas logo abaixo, depois de digitar o número do cartão e o CPF.</span></p>' +
          `<div id="mp-card" data-max="${esc(String(max))}" data-mp-key="${esc(card.publicKey)}" data-amount="${esc((o.total_cents / 100).toFixed(2))}" data-email="${esc(b?.buyer_email ?? '')}" data-endpoint="/pedido/${esc(o.id)}/cartao/pagar"></div>` +
          `<p class="notice notice--error" data-mp-erro role="alert"${avisoDesafio ? '' : ' hidden'}>${esc(avisoDesafio)}</p>` +
          `<p class="card-secure">${icon('lock', 14)} Pagamento criptografado e processado pelo Mercado Pago; os dados do cartão não passam pela loja. Válido até ${esc(new Date(o.pay.expires_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }))}.</p>` +
          // security.js (oficial): cria window.MP_DEVICE_SESSION_ID, o Device ID enviado ao antifraude. O SDK sozinho não cria essa variável.
          '<script data-mp-device async src="https://www.mercadopago.com/v2/security.js" view="checkout"></script>' +
          '<script src="https://sdk.mercadopago.com/js/v2"></script><script src="/assets/mercadopago-card.js"></script></div>';
      } else if (pending && o.pay.provider === 'mercadopago' && !o.pay.pix_code && desafio) {
        // 3DS: o banco pediu confirmação. O endereço da tela vem da API a cada abertura e não é gravado.
        main = `<div class="pix-box card-box" data-mp-3ds data-endpoint="/pedido/${esc(o.id)}/cartao/situacao"><h2>Confirme com o seu banco</h2>` +
          `<p>O banco do cartão pediu uma confirmação para liberar a compra de <b>${esc(brl(o.total_cents))}</b>. Conclua abaixo em até 40 minutos e <b>não feche esta página</b>.</p>` +
          `<iframe class="card-3ds" src="${esc(desafio)}" title="Confirmação do pagamento com o banco"></iframe>` +
          '<p class="notice" data-3ds-aviso role="status" hidden>Recebemos a sua confirmação. Aguarde, estamos conferindo o pagamento…</p>' +
          `<p class="card-secure">${icon('lock', 14)} Tela do Mercado Pago e do seu banco. A loja não vê o que você digita nela.</p>` +
          `<form method="post" action="/pedido/${esc(o.id)}/cartao/cancelar"><button class="button button--ghost">Cancelar e usar outro cartão</button></form>` +
          `<p><a class="link-button" href="/pedido/${esc(o.id)}">Já confirmei: verificar pagamento</a></p>` +
          '<script src="/assets/mercadopago-3ds.js"></script></div>';
      } else if (pending && PAGINA[o.pay.provider] && !o.pay.pix_code) {
        main = `<div class="pix-box"><h2>${esc(cTxt(c, 'pendente_titulo'))}</h2><p>Seu pagamento com cartão está <b>em análise</b> ${NO[o.pay.provider]} ${PAGINA[o.pay.provider]}. Costuma ser rápido, mas pode demorar um pouco mais. ` +
          '<b>Não pague de novo:</b> esta página se atualiza sozinha quando sair o resultado.</p>' +
          `<meta http-equiv="refresh" content="30"><p><a class="button button--ghost" href="/pedido/${esc(o.id)}">Atualizar</a></p></div>`;
      } else if (pending && o.pay.pix_code) {
        // Celular primeiro: valor, aviso e "Copiar código Pix" antes do QR Code (quem paga no próprio celular não lê o QR).
        // No computador o QR Code fica ao lado (store.css, .pix-box--pix).
        main = `<div class="pix-box pix-box--pix"><h2>${esc(cTxt(c, 'pix_pagina_titulo'))}</h2>` +
          pixStatus() +
          `<p class="pix-amount"><span>Valor do Pix</span><strong>${esc(brl(o.pay.amount_cents ?? o.total_cents))}</strong></p>` +
          (o.pay.provider === 'mercadopago' ? `<p class="pix-processor">${icon('shield', 18)} <span>${pixProcessorNotice()}</span></p>` : '') +
          // O botão só aparece com JavaScript (ui.js); sem ele o código continua selecionável no campo.
          `<button type="button" class="button button--primary button--lg pix-copy" data-copy-pix aria-controls="pix-code" hidden>${icon('check', 18)} <span data-copy-label>${esc(cTxt(c, 'pix_copiar'))}</span></button>` +
          `<label class="pix-code-field">Pix copia e cola<textarea id="pix-code" readonly rows="4">${esc(o.pay.pix_code)}</textarea></label>` +
          (o.pay.pix_qr_data_uri?.startsWith('data:image/png;base64,') ? `<figure class="pix-qr-wrap"><img class="pix-qr" src="${esc(o.pay.pix_qr_data_uri)}" alt="QR Code Pix do pedido ${esc(o.order_number)}" width="240" height="240"><figcaption>Pagando de outro aparelho? Leia o QR Code no app do banco.</figcaption></figure>` : '') +
          pixPassos() +
          `<p class="muted">Válido até ${esc(new Date(o.pay.expires_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }))}. ${esc(cTxt(c, 'pix_instrucao'))}</p>` +
          `<meta http-equiv="refresh" content="15"><p><a class="button button--ghost" href="/pedido/${esc(o.id)}">Já paguei — verificar pagamento</a></p></div>`;
      } else if (pending) {
        main = '<div class="pix-box"><h2>Cobrança criada</h2><p>Não conseguimos exibir o QR Code agora. Atualize em alguns instantes ou fale com o atendimento informando o número do pedido.</p>' +
          `<meta http-equiv="refresh" content="20"><p><a class="button button--ghost" href="/pedido/${esc(o.id)}">Atualizar</a></p></div>`;
      } else if (o.status === 'awaiting_payment') {
        const viaCard = CARD_PROVIDERS.has(o.pay?.provider) && !o.pay?.pix_code;
        main = `<div class="pix-box"><h2>${viaCard ? 'Pagamento não disponível' : 'Pix não disponível'}</h2><p>` +
          (viaCard ? 'O prazo para pagar este pedido com cartão terminou ou o pagamento não foi aprovado.'
            : o.pay ? 'O Pix deste pedido expirou ou não foi aprovado.' : 'Não foi possível gerar a cobrança deste pedido.') +
          ' Você pode montar o carrinho de novo com os mesmos itens.</p>' +
          `<form method="post" action="/pedido/${esc(o.id)}/refazer"><button class="button button--primary">Refazer pedido</button></form></div>`;
      } else {
        main = '<div class="pix-box"><h2>Pedido encerrado</h2><p>Se tiver dúvidas, fale com o atendimento informando o número do pedido.</p></div>';
      }
      render(res, {
        title: `Pedido ${o.order_number}`, description: 'Acompanhe o pagamento do seu pedido.',
        analyticsEvent: paid ? { name: 'purchase', payload: { transaction_id: o.order_number, currency: 'BRL', value: o.total_cents / 100, event_id: 'compra-' + o.order_number } } : null,
        minimal: true, robots: 'noindex', ...checkoutLook(c),
        body: `<section class="wrap block checkout-page checkout-page--min">${steps(paid ? 5 : 3)}<p class="kicker">Pedido nº ${esc(o.order_number)}</p><h1 class="page-title">${esc(after?.title ?? 'Falta pouco')}</h1>` +
          `<div class="checkout-grid${paid ? ' checkout-grid--after' : ''}"><div>${main}</div><aside class="checkout-summary"><h2>Itens</h2>${lines}</aside></div>` +
          '<p class="muted">Guarde o número do pedido. Esta página fica disponível neste navegador.</p></section>',
      });
    } catch (error) { next(error); }
  });

  // client_secret da sessão de cartão do pedido (só para o próprio navegador do pedido, pedido aguardando pagamento).
  router.post('/pedido/:id/cartao', limiter(30, 'cartao'), sameOrigin, async (req, res) => {
    try {
      const o = cardProvider === 'stripe' ? await loadOrder(req, req.params.id) : null;
      const pay = o?.pay;
      if (!o || o.status !== 'awaiting_payment' || pay?.provider !== 'stripe' || pay.status !== 'pending' || new Date(pay.expires_at) <= now()) {
        return res.status(404).json({ erro: 'Pagamento com cartão indisponível para este pedido.' });
      }
      const secret = await card.clientSecret(pay.provider_charge_id);
      if (!secret) return res.status(409).json({ erro: 'Sessão de pagamento encerrada.' });
      res.set('Cache-Control', 'no-store').json({ client_secret: secret });
    } catch (error) {
      log('checkout.cartao.sessao', error?.code ?? error?.type ?? 'SEM_CODIGO');
      res.status(502).json({ erro: 'Não foi possível abrir o pagamento agora.' });
    }
  });

  // Checkout Pro: novo link de pagamento para o mesmo pedido (depois de uma recusa ou de uma falha ao criar o primeiro).
  router.post('/pedido/:id/cartao/abrir', limiter(12, 'cartao-abrir'), sameOrigin, async (req, res, next) => {
    try {
      const o = cardPro ? await loadOrder(req, req.params.id) : null;
      if (!o) return res.redirect(303, '/carrinho');
      let resultado = '';
      try { if (await abrirPro(o.id, { deviceId: cardProvider === 'mercadopago' ? lerDevice(req.body?.mp_device) : null })) resultado = '?abrir=1'; }
      catch (error) { log('checkout.cartao.erro', error?.code ?? 'SEM_CODIGO', error?.detail || '', o.id); resultado = '?erro=cartao'; }
      res.redirect(303, '/pedido/' + o.id + resultado);
    } catch (error) { next(error); }
  });

  /** Dados do Card Payment Brick. Valor, pedido e e-mail nunca vêm do navegador. */
  function cardForm(body) {
    const b = body && typeof body === 'object' ? body : {};
    const token = String(b.token ?? ''), method = String(b.payment_method_id ?? ''), issuer = String(b.issuer_id ?? '');
    const installments = Number(b.installments);
    const doc = b.payer?.identification;
    const type = String(doc?.type ?? '').toUpperCase(), number = String(doc?.number ?? '').replace(/\D/g, '');
    if (!/^[A-Za-z0-9]{16,64}$/.test(token) || !/^[a-z_]{2,30}$/.test(method) || (issuer && !/^\d{1,12}$/.test(issuer)) ||
        !Number.isInteger(installments) || installments < 1 || installments > 24) return null;
    if (!((type === 'CPF' && number.length === 11) || (type === 'CNPJ' && number.length === 14))) return null;
    const kind = b.payment_type_id === 'debit_card' ? 'debit_card' : 'credit_card';
    return { token, payment_method_id: method, payment_type_id: kind, issuer_id: issuer || null, installments, payer: { identification: { type, number } } };
  }

  // Erro do formulário do Mercado Pago antes do envio (ex.: cartão não validado): nada chega à loja, então só a causa vai para o log.
  router.post('/pedido/:id/cartao/erro', limiter(12, 'cartao-erro'), sameOrigin, express.json({ limit: '1kb' }), (req, res) => {
    const causa = String(req.body?.causa ?? '');
    if (UUID.test(req.params.id) && /^[a-z_]{3,60}$/.test(causa)) log('checkout.cartao.formulario', causa, req.params.id);
    res.sendStatus(204);
  });

  // Pagamento com cartão (Mercado Pago): recebe o token do Brick e cobra o total gravado do pedido.
  router.post('/pedido/:id/cartao/pagar', limiter(12, 'cartao-pagar'), sameOrigin, express.json({ limit: '4kb' }), async (req, res) => {
    const reply = (status, json) => res.status(status).set('Cache-Control', 'no-store').json(json);
    try {
      if (cardProvider !== 'mercadopago') return reply(404, { erro: 'Pagamento com cartão indisponível.' });
      const form = cardForm(req.body);
      if (!form) return reply(400, { erro: 'Confira os dados do cartão e o CPF do titular.' });
      // Device ID gerado pelo SDK do Mercado Pago no navegador (melhora a aprovação no antifraude). Opcional. Formato real: "armor.<hex>.<hex>", 231 caracteres.
      const deviceId = lerDevice(req.body.deviceId);
      const o = await loadOrder(req, req.params.id);
      if (!o || o.status !== 'awaiting_payment' || !mpWaiting(o.pay) || o.pay.status !== 'pending' || new Date(o.pay.expires_at) <= now()) {
        return reply(409, { erro: 'Este pedido não está mais aguardando pagamento com cartão. Atualize a página.' });
      }
      const buyer = await cardBuyer(o.id);
      const charge = await inTransaction(db, async (tx) => {
        // Trava o pedido: dois envios ao mesmo tempo não geram duas cobranças.
        await tx.query('SELECT id FROM sports.orders WHERE id = $1 FOR UPDATE', [o.id]);
        const { rows: [pay] } = await tx.query('SELECT id, provider_charge_id, status FROM sports.payments WHERE id = $1 FOR UPDATE', [o.pay.id]);
        if (pay?.status !== 'pending' || !String(pay.provider_charge_id).startsWith(MP_PLACEHOLDER)) return { status: 'already' };
        let c;
        try {
          c = await card.createPayment({ order: o, items: o.items, buyer, form, idempotencyKey: randomUUID(), deviceId });
        } catch (error) {
          if (!error?.retryable) throw error;
          // A cobrança pode ter sido feita mesmo sem resposta: procura pelo pedido antes de dizer que falhou.
          c = (await card.searchByOrder(o.id).catch(() => [])).find((x) => x.method === 'card' && ['paid', 'pending'].includes(x.status));
          if (!c) throw error;
        }
        if (c.orderId !== o.id || c.currency !== 'BRL' || c.amountCents !== o.total_cents) {
          log('checkout.cartao.divergente', c.chargeId, o.id);
          return { status: 'mismatch' };
        }
        // Status que a loja não conhece nunca é recusa: a cobrança pode ser aprovada depois, e tentar de novo cobraria em dobro.
        if (c.status === 'unknown') { log('checkout.cartao.status_desconhecido', c.providerStatus, o.id); c = { ...c, status: 'pending' }; }
        if (c.status === 'paid' || c.status === 'pending') {
          await tx.query('UPDATE sports.payments SET provider_charge_id = $2, expires_at = greatest(expires_at, $3::timestamptz) WHERE id = $1', [pay.id, c.chargeId, prazoCartao(c)]);
        }
        return c;
      });
      if (charge.status === 'already') return reply(200, { status: 'processado' });
      if (charge.status === 'mismatch') return reply(502, { erro: 'Não foi possível confirmar o pagamento. Fale com o atendimento informando o número do pedido.' });
      if (charge.status === 'paid' || charge.status === 'pending') {
        await applyVerifiedCharge(charge, `mercadopago:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
        return reply(200, { status: charge.status === 'paid' ? 'aprovado' : charge.challenge ? 'desafio' : 'em_analise' });
      }
      log('checkout.cartao.recusado', charge.statusDetail || charge.status, o.id);
      // Só registro para o painel (diagnóstico do funil): a cobrança local continua pendente, para o cliente tentar de novo.
      // Falha aqui nunca muda a resposta ao cliente.
      if (charge.status === 'refused') await db.query(
        'INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        ['mercadopago', `recusa:${charge.chargeId}`.slice(0, 200), o.pay.id, `card_refused:${charge.statusDetail || ''}`.slice(0, 80)])
        .catch((e) => log('checkout.cartao.registro', e?.code ?? 'SEM_CODIGO'));
      return reply(402, { status: 'recusado', erro: rejectionMessage(charge.statusDetail) });
    } catch (error) {
      log('checkout.cartao.erro', error?.code ?? 'SEM_CODIGO', error?.detail || '', req.params.id);
      // 400: dados do cartão/token; 401/403 é credencial ou conta (não é culpa do cliente).
      const invalid = error?.code === 'MP_HTTP_400';
      reply(invalid ? 400 : 502, { erro: invalid ? 'Confira os dados do cartão e tente de novo.' : 'Não foi possível processar o pagamento agora. Tente de novo em instantes.' });
    }
  });

  /** Cobrança de cartão do Mercado Pago em aberto neste pedido, só para o navegador que o fez. */
  const cobrancaAberta = async (req) => {
    const o = cardProvider === 'mercadopago' ? await loadOrder(req, req.params.id) : null;
    return o && { o, aberta: o.status === 'awaiting_payment' && o.pay?.provider === 'mercadopago' && o.pay.status === 'pending' && !o.pay.pix_code && !mpWaiting(o.pay) };
  };

  // 3DS: a página pergunta aqui se a confirmação terminou. A resposta vem sempre da order relida no Mercado Pago.
  router.get('/pedido/:id/cartao/situacao', limiter(40, 'cartao-situacao'), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const p = await cobrancaAberta(req);
      if (!p) return res.status(404).json({ erro: 'Pedido não encontrado.' });
      if (!p.aberta) return res.json({ status: 'encerrado' });
      const charge = await card.findPayment(p.o.pay.provider_charge_id);
      if (charge) await applyVerifiedCharge(charge, `mercadopago:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
      res.json({ status: !charge || charge.challenge ? 'desafio' : 'encerrado' });
    } catch (error) {
      log('checkout.cartao.situacao', error?.code ?? 'SEM_CODIGO');
      res.status(502).json({ erro: 'Não foi possível consultar agora.' });
    }
  });

  // 3DS: o cliente desiste da confirmação. Se o banco já tiver aprovado, vale o pagamento (a order é relida depois do cancelamento).
  router.post('/pedido/:id/cartao/cancelar', limiter(12, 'cartao-cancelar'), sameOrigin, async (req, res, next) => {
    try {
      const p = await cobrancaAberta(req);
      if (!p) return res.redirect(303, '/carrinho');
      if (p.aberta) {
        try {
          let charge = await card.findPayment(p.o.pay.provider_charge_id);
          if (charge?.challenge) {
            await applyVerifiedCharge(charge, `mercadopago:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
            charge = await card.cancelPayment(charge.chargeId);
          }
          if (charge) await applyVerifiedCharge(charge, `mercadopago:${charge.chargeId}:${charge.providerStatus}`.slice(0, 200));
        } catch (error) { log('checkout.cartao.cancelar', error?.code ?? 'SEM_CODIGO'); }
      }
      res.redirect(303, '/pedido/' + p.o.id);
    } catch (error) { next(error); }
  });

  router.post('/pedido/:id/refazer', limiter(20, 'refazer-pix'), sameOrigin, async (req, res, next) => {
    try {
      const o = await loadOrder(req, req.params.id);
      if (!o) return res.redirect(303, '/carrinho');
      const lines = parseCart(readCookie(req, CART));
      // Brinde não volta como item comprado: ele é recalculado pelo carrinho.
      for (const i of o.items) if (!i.is_gift) lines.set(i.sku, Math.min(MAX_QTY, i.quantity));
      cookie(res, CART, serializeCart(lines), 60 * 60 * 24 * 30);
      res.redirect(303, '/carrinho');
    } catch (error) { next(error); }
  });

  return { router, applyVerifiedCharge, applyPagBankNotice, applyInfinitePayNotice, applyAsaasNotice, recheckPayment, recheckPending, cartCount: (req) => [...parseCart(readCookie(req, CART)).values()].reduce((a, b) => a + b, 0) };
}

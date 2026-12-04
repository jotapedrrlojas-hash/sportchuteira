import express from 'express';
import { rateLimit } from 'express-rate-limit';

const MAX_LINES = 25;
const MAX_QUANTITY = 99;
const MAX_MONEY = 2_147_483_647;
const skuPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const postalPattern = /^(?:\d{8}|\d{5}-\d{3})$/;
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const onlyKeys = (obj, keys) => Object.keys(obj).every(key => keys.includes(key));
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

class CheckoutError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const bad = code => new CheckoutError(400, code);
const unavailable = code => new CheckoutError(409, code);

function parseCart(body) {
  if (!record(body) || !onlyKeys(body, ['items', 'postal_code']) ||
      !Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_LINES) {
    throw bad('CARRINHO_INVALIDO');
  }
  const quantities = new Map();
  let units = 0;
  for (const item of body.items) {
    if (!record(item) || !onlyKeys(item, ['sku', 'quantity']) || typeof item.sku !== 'string' ||
        !skuPattern.test(item.sku) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
        item.quantity > MAX_QUANTITY) throw bad('ITEM_INVALIDO');
    const quantity = (quantities.get(item.sku) ?? 0) + item.quantity;
    units += item.quantity;
    if (quantity > MAX_QUANTITY || units > MAX_QUANTITY) throw bad('LIMITE_DE_QUANTIDADE');
    quantities.set(item.sku, quantity);
  }
  const rawPostal = body.postal_code;
  if (rawPostal !== undefined && (typeof rawPostal !== 'string' || !postalPattern.test(rawPostal))) {
    throw bad('CEP_INVALIDO');
  }
  return { quantities, postalCode: rawPostal?.replace('-', '') };
}

export function checkoutRepository(db) {
  if (typeof db?.query !== 'function') throw new TypeError('Módulo de checkout requer acesso de leitura ao catálogo.');
  return {
    async publishedBySkus(skus) {
      const { rows } = await db.query(
        'SELECT sku, variant_id, slug, product_name, size_label, color_label, unit_price_cents, unlimited_stock, available_quantity FROM sports.checkout_catalog WHERE sku = ANY($1::text[])',
        [skus],
      );
      return rows;
    },
  };
}

const money = (n, minimum = 0) => Number.isSafeInteger(n) && n >= minimum && n <= MAX_MONEY;
function validateOffers(rates, subtotal) {
  if (!Array.isArray(rates) || rates.length > 12) throw new Error('Tarifas inválidas.');
  const ids = new Set();
  return rates.map(rate => {
    if (!record(rate) || typeof rate.id !== 'string' || !skuPattern.test(rate.id) || ids.has(rate.id) ||
        typeof rate.label !== 'string' || rate.label.trim().length === 0 || rate.label.length > 100 ||
        !money(rate.cost_cents) || !money(rate.cost_cents + subtotal) ||
        !Number.isSafeInteger(rate.delivery_business_days) || rate.delivery_business_days < 1 ||
        rate.delivery_business_days > 365) throw new Error('Tarifa inválida.');
    ids.add(rate.id);
    return { id: rate.id, label: rate.label, cost_cents: rate.cost_cents,
      delivery_business_days: rate.delivery_business_days, total_cents: subtotal + rate.cost_cents };
  });
}

async function priceCart(repo, quantities) {
  const rows = await repo.publishedBySkus([...quantities.keys()]);
  const bySku = new Map(rows.map(row => [row.sku, row]));
  let subtotal = 0;
  const lines = [...quantities].map(([sku, quantity]) => {
    const item = bySku.get(sku);
    if (!item) throw unavailable('ITEM_INDISPONIVEL');
    if (!money(item.unit_price_cents, 1) || typeof item.unlimited_stock !== 'boolean' ||
        (!item.unlimited_stock && (!Number.isSafeInteger(item.available_quantity) || item.available_quantity < 0)) ||
        typeof item.variant_id !== 'string') throw new Error('Registro de catálogo inválido.');
    if (!item.unlimited_stock && item.available_quantity < quantity) throw unavailable('ITEM_INDISPONIVEL');
    subtotal += item.unit_price_cents * quantity;
    if (!money(subtotal, 1)) throw bad('SUBTOTAL_FORA_DO_LIMITE');
    return {
      sku, quantity, slug: item.slug, product_name: item.product_name,
      size: item.size_label, color: item.color_label,
      unit_price_cents: item.unit_price_cents, line_total_cents: item.unit_price_cents * quantity,
      variantId: item.variant_id,
    };
  });
  return { lines, subtotal };
}

/**
 * Read-only quote. No order, stock reservation, customer record or payment is
 * created here. A future order endpoint must reprice/reserve transactionally.
 * No shipping is offered unless an explicit provider has been configured.
 */
export function createCheckoutRouter({ repo, shipping, preview = false, environment = process.env.NODE_ENV,
  quoteRequestsPerMinute = 40 } = {}) {
  if (typeof repo?.publishedBySkus !== 'function' || (shipping && typeof shipping.quote !== 'function') ||
      !Number.isInteger(quoteRequestsPerMinute) || quoteRequestsPerMinute < 1 || quoteRequestsPerMinute > 300) {
    throw new TypeError('Configuração de cotação inválida.');
  }
  if ((preview && (environment === 'production' || process.env.NODE_ENV === 'production')) || (shipping?.simulated === true && !preview)) {
    throw new Error('Frete simulado só pode operar na prévia local.');
  }
  const router = express.Router();
  router.use('/checkout/quote', (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (preview && (!loopback.has(req.socket.remoteAddress) ||
        !['localhost', '127.0.0.1', '[::1]', '::1'].includes(req.hostname))) {
      return res.status(404).json({ error: 'NAO_ENCONTRADO' });
    }
    return next();
  });
  const quoteLimit = rateLimit({
    windowMs: 60_000, limit: quoteRequestsPerMinute, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: 'MUITAS_COTACOES' }),
  });
  router.post('/checkout/quote', quoteLimit,
    (req, res, next) => req.is('application/json') ? next() : res.status(415).json({ error: 'TIPO_NAO_SUPORTADO' }),
    express.json({ limit: '8kb' }),
    async (req, res) => {
      const { quantities, postalCode } = parseCart(req.body);
      const { subtotal, lines } = await priceCart(repo, quantities);
      let offers = [];
      if (shipping && postalCode) {
        const request = { postalCode, items: lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
          signal: AbortSignal.timeout(5000) };
        offers = validateOffers(await shipping.quote(request), subtotal);
      }
      res.json({
        currency: 'BRL', items: lines.map(({ variantId, ...item }) => item),
        subtotal_cents: subtotal, shipping_options: offers,
        shipping_status: !shipping ? 'nao_configurado' : !postalCode ? 'cep_necessario' : offers.length ? 'cotado' : 'sem_ofertas',
        simulation: preview, order_created: false, payment_started: false,
      });
    },
    (error, _req, res, next) => {
      if (res.headersSent) return next(error);
      if (error instanceof CheckoutError) return res.status(error.status).json({ error: error.code });
      if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON_INVALIDO' });
      if (error.type === 'entity.too.large') return res.status(413).json({ error: 'REQUISICAO_GRANDE' });
      return res.status(503).json({ error: 'COTACAO_TEMPORARIAMENTE_INDISPONIVEL' });
    });
  return router;
}

/**
 * Startup integration: never enabled implicitly, and failure to verify the
 * schema and restricted reader grants prevents startup when explicitly on.
 * This factory intentionally has no shipping/payment simulator or provider.
 */
export async function configureCheckoutQuote({ db, enabled } = {}) {
  if (enabled === undefined || enabled === '' || enabled === 'false') return null;
  if (enabled !== 'true') throw new Error('CHECKOUT_QUOTE_ENABLED deve ser true ou false.');
  try {
    const repo = checkoutRepository(db);
    await repo.publishedBySkus([]);
    return createCheckoutRouter({ repo });
  } catch {
    throw new Error('Cotação do carrinho indisponível. Verifique a migração 004 e o acesso de leitura ao catálogo de checkout.');
  }
}

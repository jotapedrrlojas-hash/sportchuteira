const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const OFFER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_PRICE = 2_147_483_647;
const map = new Map([
  ['P0101','INVALID_QUOTE'], ['P0102','IDEMPOTENCY_CONFLICT'],
  ['P0103','SHIPPING_QUOTE_EXPIRED'], ['P0104','PRICE_CHANGED'],
  ['P0105','OUT_OF_STOCK'], ['P0106','RESERVATION_INCONSISTENT'],
]);
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const validToken = (s, pattern) => typeof s === 'string' && pattern.test(s);
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const invalid = () => new OrderAssemblyError('INVALID_QUOTE');
const validIso = s => validToken(s, ISO) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;

export class OrderAssemblyError extends Error {
  constructor(code) {
    super('Não foi possível montar o pedido.');
    this.name = 'OrderAssemblyError';
    this.code = code;
  }
}

const translate = err => new OrderAssemblyError(map.get(err?.code) ?? 'ORDER_ASSEMBLY_UNAVAILABLE');

function validatedQuote(quote) {
  if (!record(quote) || !Array.isArray(quote.items) || quote.items.length < 1 || quote.items.length > 25 ||
      !record(quote.shipping) || !validToken(quote.shipping.offerId, OFFER_ID) ||
      !integer(quote.shipping.costCents, 0, MAX_PRICE) || !validIso(quote.shipping.expiresAt)) throw invalid();
  const quantities = new Map();
  let sum = 0;
  for (const line of quote.items) {
    if (!record(line) || !validToken(line.sku, SKU) || !integer(line.quantity, 1, 99) ||
        !integer(line.unitPriceCents, 1, MAX_PRICE)) throw invalid();
    const previous = quantities.get(line.sku);
    if (previous && previous.unit_price_cents !== line.unitPriceCents) throw invalid();
    quantities.set(line.sku, {sku:line.sku, quantity:line.quantity+(previous?.quantity??0), unit_price_cents:line.unitPriceCents});
    sum += line.quantity;
    if (sum > 99) throw invalid();
  }
  // Explicit field pick: no buyer/PII, address, provider credentials or arbitrary
  // client fields reach SQL or the persisted idempotency specification.
  return {
    items:[...quantities.values()],
    shipping:{id:quote.shipping.offerId,cost_cents:quote.shipping.costCents,expires_at:quote.shipping.expiresAt},
  };
}

/** Trusted service-side only. Caller verifies scope identity, quote integrity
 * and actual provider-backed shipping before using this method. Do not
 * pass request.body as acceptedQuote. Keep unmounted until grant review,
 * identity, payment orchestration and periodic expiry are in place.
 */
export function orderAssemblyRepository(db) {
  if (typeof db?.query !== 'function') throw new TypeError('Conexão de montagem de pedido inválida.');
  return {
    async assemble({checkoutScope, attemptId, acceptedQuote} = {}) {
      if (!validToken(checkoutScope, UUID) || !validToken(attemptId, UUID)) throw invalid();
      const {items,shipping} = validatedQuote(acceptedQuote);
      try {
        const {rows:[row]} = await db.query(
          'SELECT sports.assemble_pending_order($1::uuid,$2::uuid,$3::jsonb,$4::jsonb) AS pending_order',
          [checkoutScope, attemptId, JSON.stringify(items), JSON.stringify(shipping)]);
        if (!record(row?.pending_order) || !validToken(row.pending_order.order_id, UUID)) throw new Error();
        return row.pending_order;
      } catch (error) { throw translate(error); }
    },
    async expireUnpaid(orderId) {
      if (!validToken(orderId, UUID)) throw invalid();
      try {
        const {rows:[row]} = await db.query('SELECT sports.expire_unpaid_assembled_order($1::uuid) AS expired',[orderId]);
        if (typeof row?.expired !== 'boolean') throw new Error();
        return row.expired;
      } catch (error) { throw translate(error); }
    },
  };
}

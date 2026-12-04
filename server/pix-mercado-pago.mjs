import { pixIdempotencyKey } from './pix-state.mjs';

// Contract exercise only: no HTTP transport, tokens, redirects, webhook handling,
// payable QR codes, or claims that a fixture proves receipt of money. API test
// tokens can share the APP_USR prefix with production tokens per the provider docs.
// https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/integration-test/pix
// https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/websites/pix
// https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/status/transaction-status
const origin = 'https://api.mercadopago.com';
const path = '/v1/orders';
const orderIdPattern = /^ORD[A-Z0-9]{8,40}$/;
const paymentIdPattern = /^PAY[A-Z0-9]{8,40}$/;
const simpleId = /^MOCK-[A-Za-z0-9_-]{1,59}$/;
const fixtureMarker = 'TEST-MOCK-ONLY';
const fixturePayer = Object.freeze({ email:'pix-fixture@example.com', first_name:'APRO' });

function expectedCents(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) throw new Error('Invalid fixture amount');
  return value;
}
function toDecimal(cents) {
  return Math.floor(expectedCents(cents)/100) + '.' + String(cents%100).padStart(2,'0');
}
function fromDecimal(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,7})\.\d{2}$/.test(value)) throw new Error('Invalid fixture response amount');
  const [reais,cents]=value.split('.');
  return expectedCents(Number(reais)*100 + Number(cents));
}
function requireId(value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid fixture identifier');
  return value;
}
const optionKeys = new Set(['mode','mockCredential','mockMerchantId','mockApplicationId']);

export function createMercadoPagoPixFixture(options = {}) {
  if (!options || typeof options !== 'object' || Object.keys(options).some(key=>!optionKeys.has(key)) ||
      options.mode !== 'sandbox-mock' || options.mockCredential !== fixtureMarker) {
    throw new Error('Only the isolated PIX mock is available');
  }
  const merchant = requireId(options.mockMerchantId, /^MOCK-[A-Za-z0-9-]{1,40}$/);
  const application = requireId(options.mockApplicationId, /^MOCK-[A-Za-z0-9-]{1,40}$/);

  function buildCreate({attemptId, orderReference, cents, currency} = {}) {
    const idempotency = pixIdempotencyKey(attemptId);
    const reference = requireId(orderReference,simpleId);
    if (currency !== 'BRL') throw new Error('Fixture currency must be BRL');
    const amount = toDecimal(cents);
    return {
      origin, path, method:'POST', fixture:true,
      headers: { Accept:'application/json', 'Content-Type':'application/json', 'X-Idempotency-Key':idempotency },
      json: {
        type:'online', processing_mode:'automatic', total_amount:amount, external_reference:reference,
        payer:{...fixturePayer},
        transactions:{ payments:[{ amount, payment_method:{id:'pix',type:'bank_transfer'} }] },
      },
    };
  }

  function buildLookup(providerOrderId) {
    return {
      origin, path:path+'/'+requireId(providerOrderId,orderIdPattern), method:'GET',
      fixture:true, headers:{Accept:'application/json'},
    };
  }

  function parseFixtureResponse(body, expected = {}) {
    const cents = expectedCents(expected.cents);
    const reference = requireId(expected.orderReference,simpleId);
    if (expected.currency !== 'BRL') throw new Error('Fixture currency must be BRL');
    const providerOrderId = requireId(body?.id,orderIdPattern);
    if (expected.providerOrderId !== undefined && providerOrderId !== requireId(expected.providerOrderId,orderIdPattern)) {
      throw new Error('Fixture order identifier mismatch');
    }
    if (body.type !== 'online' || (body.live_mode !== undefined && body.live_mode !== false) || body.country_code !== 'BRA' ||
        (body.currency_id !== undefined && body.currency_id !== 'BRL') ||
        body.user_id !== merchant || body.integration_data?.application_id !== application ||
        body.external_reference !== reference) {
      throw new Error('Fixture order context mismatch');
    }
    const payments = body.transactions?.payments;
    if (!Array.isArray(payments) || payments.length !== 1) throw new Error('Expected one fixture Pix transaction');
    const [payment] = payments;
    const providerPaymentId = requireId(payment?.id,paymentIdPattern);
    if (expected.providerPaymentId !== undefined && providerPaymentId !== requireId(expected.providerPaymentId,paymentIdPattern)) {
      throw new Error('Fixture payment identifier mismatch');
    }
    if (payment?.payment_method?.id !== 'pix' || payment.payment_method.type !== 'bank_transfer' ||
        (payment.live_mode !== undefined && payment.live_mode !== false) ||
        (payment.currency_id !== undefined && payment.currency_id !== 'BRL') ||
        fromDecimal(body.total_amount) !== cents || fromDecimal(payment.amount) !== cents) {
      throw new Error('Fixture Pix transaction mismatch');
    }
    const status = payment.status===body.status && payment.status_detail===body.status_detail
      ? payment.status + ':' + payment.status_detail : '';
    const fixtureStatus = new Map([
      ['action_required:waiting_transfer','pending'],
      ['processed:accredited','credited-fixture-only'],
    ]).get(status);
    if (!fixtureStatus) throw new Error('Unsupported or inconsistent fixture status');
    // Intentionally return neither a reusable QR/payment URL nor a provider-verified
    // payment event suitable for decideVerifiedPixEvent. No input is logged.
    return { fixture:true, providerOrderId, providerPaymentId, orderReference:reference, cents, currency:'BRL', fixtureStatus };
  }

  return Object.freeze({buildCreate,buildLookup,parseFixtureResponse});
}

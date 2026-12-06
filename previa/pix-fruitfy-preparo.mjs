// Fruitfy Pix contract, deliberately not mounted on the public checkout.
// No network requests are made here. Keep the payment gateway disabled until homologated.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents=n=>Number.isSafeInteger(n)&&n>0;
const validId=v=>typeof v==='string'&&uuid.test(v);
const sameId=(a,b)=>validId(a)&&validId(b)&&a.toLowerCase()===b.toLowerCase();

export function checkoutTotal(lines,freightCents){
  if(!Array.isArray(lines)||!lines.length||!Number.isSafeInteger(freightCents)||freightCents<0)throw Error('invalid_quote');
  let total=freightCents;
  for(const line of lines){
    if(!line||!cents(line.unitPriceCents)||!cents(line.quantity)||line.quantity>99)throw Error('invalid_line');
    total+=line.unitPriceCents*line.quantity;
    if(!cents(total))throw Error('invalid_total');
  }
  return total;
}

export function parsePaidNotice(body){
  // The webhook is an untrusted notification, not proof of payment.
  if(body?.event!=='order_paid'||!validId(body?.webhook_id)||!validId(body?.order?.id))return null;
  return {notificationId:body.webhook_id,providerOrderId:body.order.id};
}

export function verifiedPayment(expected,remote){
  // remote must be independently retrieved from Fruitfy using authenticated server credentials.
  if(!expected||!cents(expected.amountCents)||!sameId(expected.providerOrderId,remote?.id)||!sameId(expected.storeId,remote?.storeId))return null;
  if(remote.status!=='paid'||remote.paymentMethod!=='pix'||remote.currency!=='BRL'||remote.amountPaidCents!==expected.amountCents)return null;
  return {provider:'fruitfy',providerOrderId:expected.providerOrderId,amountCents:expected.amountCents};
}

export async function reconcilePaidNotice(body,{findLocalOrder,fetchAuthenticatedOrder,recordPaidOnce}){
  const hint=parsePaidNotice(body);
  if(!hint)return 'ignored';
  const expected=await findLocalOrder(hint.providerOrderId);
  if(!expected||!sameId(expected.providerOrderId,hint.providerOrderId))return 'unknown_order';
  const remote=await fetchAuthenticatedOrder(hint.providerOrderId);
  const payment=verifiedPayment(expected,remote);
  if(!payment)return 'not_verified';
  // The caller must atomically deduplicate by provider + providerOrderId in durable storage.
  return await recordPaidOnce(payment)?'recorded':'duplicate';
}


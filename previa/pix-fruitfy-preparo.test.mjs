import test from 'node:test';
import assert from 'node:assert/strict';
import {checkoutTotal,reconcilePaidNotice,verifiedPayment} from './pix-fruitfy-preparo.mjs';
const id='11111111-1111-4111-8111-111111111111', store='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const notice={event:'order_paid',webhook_id:other,order:{id,status:'paid',total_paid_amount:16890}};
const expected={providerOrderId:id,storeId:store,amountCents:16890};
const paid={id,storeId:store,status:'paid',paymentMethod:'pix',currency:'BRL',amountPaidCents:16890};
test('total is calculated from the validated quote in cents',()=>assert.equal(checkoutTotal([{unitPriceCents:14900,quantity:1}],1990),16890));
test('reject invalid quantities and amounts',()=>{assert.throws(()=>checkoutTotal([{unitPriceCents:149.10,quantity:1}],0));assert.throws(()=>checkoutTotal([{unitPriceCents:14900,quantity:0}],0));assert.throws(()=>checkoutTotal([],0));});
test('same order, store, currency, amount and paid Pix are required',()=>{
  for(const change of [{id:other},{storeId:other},{currency:'USD'},{amountPaidCents:16889},{paymentMethod:'card'},{status:'pending'}])assert.equal(verifiedPayment(expected,{...paid,...change}),null);
  assert.equal(verifiedPayment(expected,paid).amountCents,16890);
});
test('untrusted notification cannot confirm a pending payment',async()=>{
  assert.equal(await reconcilePaidNotice(notice,{findLocalOrder:async()=>expected,fetchAuthenticatedOrder:async()=>({...paid,status:'pending'}),recordPaidOnce:()=>assert.fail('must not record')}),'not_verified');
});
test('invalid notifications or unknown local orders do not query Fruitfy',async()=>{
  const d={findLocalOrder:async()=>null,fetchAuthenticatedOrder:()=>assert.fail('must not query')};
  assert.equal(await reconcilePaidNotice({...notice,webhook_id:'invalid'},d),'ignored');
  assert.equal(await reconcilePaidNotice(notice,d),'unknown_order');
});
test('a repeated notification cannot record the payment twice',async()=>{
  const seen=new Set();
  const d={findLocalOrder:async()=>expected,fetchAuthenticatedOrder:async()=>paid,recordPaidOnce:async({providerOrderId})=>{if(seen.has(providerOrderId))return false;seen.add(providerOrderId);return true;}};
  assert.equal(await reconcilePaidNotice(notice,d),'recorded');
  assert.equal(await reconcilePaidNotice(notice,d),'duplicate');
});


import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMercadoPagoPixFixture } from '../server/pix-mercado-pago.mjs';

const options={mode:'sandbox-mock',mockCredential:'TEST-MOCK-ONLY',mockMerchantId:'MOCK-shop',mockApplicationId:'MOCK-app'};
const expected={orderReference:'MOCK-order-7',cents:14990,currency:'BRL'};
const request={...expected,attemptId:'B8EF2913-CB5F-45D9-ABBE-670A0948073E'};
const orderId='ORD01JP84C939T20S0P1DN382FQ6K';
const paymentId='PAY01JP84C939T20S0P1DN6FCMWQC';
const adapter=createMercadoPagoPixFixture(options);
function sample() {
  return {
    id:orderId,type:'online',external_reference:'MOCK-order-7',user_id:'MOCK-shop',
    integration_data:{application_id:'MOCK-app'},country_code:'BRA',total_amount:'149.90',
    status:'action_required',status_detail:'waiting_transfer',payer:{email:'do-not-return@example.invalid'},
    transactions:{payments:[{
      id:paymentId,amount:'149.90',status:'action_required',status_detail:'waiting_transfer',
      payment_method:{id:'pix',type:'bank_transfer',qr_code:'do-not-return',ticket_url:'https://example.invalid/'},
    }]},
  };
}

test('fixture config is explicitly opt-in and actual/ambiguous credentials are rejected', () => {
  for (const override of [
    {mode:undefined},{mode:'production'},{mode:'sandbox'},
    {mockCredential:undefined},{mockCredential:'APP_USR-secret'},{mockCredential:'TEST-still-not-valid'},
    {mockMerchantId:'123456'},{mockApplicationId:'123456'},
    {origin:'https://example.invalid'},{fetch:globalThis.fetch},{accessToken:'secret'},
  ]) assert.throws(()=>createMercadoPagoPixFixture({...options,...override}), /fixture|isolated/i);
  assert.throws(()=>createMercadoPagoPixFixture(null));
});

test('build real-shaped create and lookup descriptors only; use stable attempt key and fixed URL', () => {
  const a=adapter.buildCreate({...request,payer:{email:'not-forwarded@example.org'}});
  const b=adapter.buildCreate(request);
  assert.deepEqual(a,b);
  assert.equal(a.origin,'https://api.mercadopago.com');
  assert.equal(a.path,'/v1/orders');
  assert.equal(a.method,'POST');
  assert.equal(a.headers['X-Idempotency-Key'],request.attemptId.toLowerCase());
  assert.equal(a.headers.Authorization,undefined);
  assert.equal(a.json.total_amount,'149.90');
  assert.equal(a.json.transactions.payments[0].amount,'149.90');
  assert.deepEqual(a.json.transactions.payments[0].payment_method,{id:'pix',type:'bank_transfer'});
  assert.deepEqual(a.json.payer,{email:'pix-fixture@example.com',first_name:'APRO'});
  assert.equal(adapter.buildCreate({...request,cents:3}).json.total_amount,'0.03');
  assert.deepEqual(adapter.buildLookup(orderId),{origin:a.origin,path:'/v1/orders/'+orderId,method:'GET',fixture:true,headers:{Accept:'application/json'}});
  for (const bad of ['other', orderId+'?query=1','//example.org/'+orderId,orderId+'/']) assert.throws(()=>adapter.buildLookup(bad));
  for (const bad of [0, -1, 1.2, '100', 2_147_483_648, NaN, Infinity]) assert.throws(()=>adapter.buildCreate({...request,cents:bad}));
  assert.throws(()=>adapter.buildCreate({...request,currency:'USD'}));
  assert.throws(()=>adapter.buildCreate({...request,orderReference:'real-reference'}));
});

test('parse matching pending fixture and never return payer, QR or payable ticket', () => {
  assert.deepEqual(adapter.parseFixtureResponse(sample(),expected), {
    fixture:true,providerOrderId:orderId,providerPaymentId:paymentId,
    orderReference:expected.orderReference,cents:14990,currency:'BRL',fixtureStatus:'pending',
  });
  const body=sample(); body.status='processed'; body.status_detail='accredited';
  Object.assign(body.transactions.payments[0],{status:'processed',status_detail:'accredited'});
  const result=adapter.parseFixtureResponse(body,expected);
  assert.equal(result.fixtureStatus,'credited-fixture-only');
  assert.equal(result.status,undefined); assert.equal(result.paidAt,undefined);
});

test('fail closed on malformed, inconsistent, or live-mode payment fixture data', () => {
  for (const fn of [
    b=>{b.live_mode=true}, b=>{b.live_mode='true'}, b=>{b.transactions.payments[0].live_mode=true},
    b=>{b.country_code='USA'}, b=>{b.currency_id='USD'}, b=>{b.transactions.payments[0].currency_id='USD'},
    b=>{b.user_id='MOCK-other'}, b=>{b.integration_data.application_id='MOCK-other'},
    b=>{b.external_reference='MOCK-other'}, b=>{b.total_amount='149.91'},
    b=>{b.transactions.payments[0].amount='1.00e2'}, b=>{b.transactions.payments[0].amount=149.90},
    b=>{b.transactions.payments[0].payment_method.id='credit_card'},
    b=>{b.transactions.payments.push(b.transactions.payments[0])},
    b=>{b.status='processed'}, b=>{b.status_detail='unknown'},
  ]) {
    const body=sample(); fn(body);
    assert.throws(()=>adapter.parseFixtureResponse(body,expected),/fixture|Fixture/);
  }
  assert.throws(()=>adapter.parseFixtureResponse(sample(),{...expected,providerOrderId:'ORDNOTEXPECTED'}));
  assert.throws(()=>adapter.parseFixtureResponse(sample(),{...expected,providerPaymentId:'PAYNOTEXPECTED'}));
});

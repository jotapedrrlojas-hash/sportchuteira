import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createCustomerTrackingRouter, customerTrackingRepository } from '../server/order-tracking.mjs';

const owner='10101010-1010-4010-8010-101010101010';
const other='20202020-2020-4020-8020-202020202020';
const shipment={
  carrier:'Transportadora Exemplo',tracking_code:'AB123456789BR',shipped_at:'2026-03-01T11:00:00.000Z',
  events:[{status:'in_transit',occurred_at:'2026-03-02T11:00:00.000Z',description:'not a public field',event_key:'not a public field'}],
  customer_name:'not a public field', postal_code:'not a public field',
};
function makeApp(router) {
  const app=express();app.use(router);
  return app.listen(0,'127.0.0.1');
}
function post(base, body, token='valid.jwt.token', type='application/json') {
  return fetch(base+'/rastreio/consultar',{
    method:'POST',headers:{'Content-Type':type,...(token?{Authorization:'Bearer '+token}:{})},body:typeof body==='string'?body:JSON.stringify(body),
  });
}

test('tracking route requires verified owner and returns only the carrier timeline',async t=>{
  assert.throws(()=>createCustomerTrackingRouter(),/disabled/);
  const calls=[];
  const server=makeApp(createCustomerTrackingRouter({
    verifyAccessToken:async x=>x==='valid.jwt.token'?owner:x==='other.jwt.token'?other:null,
    repository:{async findOwnedShipment(subject,n){calls.push([subject,n]);return subject===owner&&n==='1'?shipment:null}},
  }));
  await once(server,'listening');t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await post(base,{orderNumber:'1'},null)).status,401);
  assert.equal((await post(base,{orderNumber:'1'},'expired.jwt.token')).status,401);
  assert.equal((await post(base,{orderNumber:1})).status,400);
  assert.equal((await post(base,{orderNumber:'9223372036854775808'})).status,400);
  assert.equal((await post(base,{orderNumber:'1',subject:owner})).status,400);
  assert.equal((await post(base,{orderNumber:'1'},'valid.jwt.token','text/plain')).status,415);
  assert.equal((await post(base,'{')).status,400);
  assert.equal((await post(base,'{'+ ' '.repeat(600))).status,413);
  assert.equal(calls.length,0);
  const unauthorized=await post(base,{orderNumber:'1'},'other.jwt.token');
  const absent=await post(base,{orderNumber:'2'});
  assert.equal(unauthorized.status,404);
  assert.equal(absent.status,404);
  assert.deepEqual(await unauthorized.json(),await absent.json());
  const ok=await post(base,{orderNumber:'1'});
  assert.equal(ok.status,200); assert.equal(ok.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await ok.json(), {
    orderNumber:'1',carrier:'Transportadora Exemplo',trackingCode:'AB123456789BR',
    shippedAt:'2026-03-01T11:00:00.000Z',
    events:[{status:'in_transit',label:'Em trânsito',occurredAt:'2026-03-02T11:00:00.000Z'}],
  });
  assert.deepEqual(calls,[[other,'1'],[owner,'2'],[owner,'1']]);
});

test('lookup failures and unmapped statuses fail closed without leaking details',async t=>{
  const server=makeApp(createCustomerTrackingRouter({
    verifyAccessToken:async token=>{if(token==='fail.jwt.token')throw Error('private service details');return owner},
    repository:{async findOwnedShipment(_,n){if(n==='1')throw Error('private DB details');return {...shipment,events:[{status:'fabricated',occurred_at:'2026-01-01Z'}]};}},
  }));
  await once(server,'listening');t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  for(const [number,token] of [['1'],['2'],['1','fail.jwt.token']]){
    const r=await post(base,{orderNumber:number},token);
    assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'Consulta de rastreio indisponível.'});
  }
});

test('private database function has no public EXECUTE and returns only owner-confirmed typed events',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  for(const f of ['001_base.sql','005_customer_tracking.sql']){
    await db.exec(await readFile(new URL('../db/migrations/'+f,import.meta.url),'utf8'));
  }
  await db.query(`INSERT INTO sports.customers (subject_id,full_name,email,phone)
    VALUES ($1,'Fixture private name','alice@example.invalid','000'),
           ($2,'Other fixture private name','bob@example.invalid','001')`,[owner,other]);
  await db.query(`INSERT INTO sports.orders (customer_id,subtotal_cents,shipping_cents)
    SELECT id,14900,1000 FROM sports.customers ORDER BY subject_id`);
  await db.exec(`INSERT INTO sports.shipments (order_id,service_label,carrier,estimated_business_days,tracking_code,shipped_at)
    SELECT id,'Teste','Transportadora Exemplo',5,'AB123456789BR',CASE WHEN order_number=1 THEN now()-interval '5 days' END FROM sports.orders;
    INSERT INTO sports.tracking_events (order_id,event_key,description,occurred_at,carrier_public_status)
    SELECT id, v.key, 'Not public: 77 Example Street',now()+v.offset_days*interval '1 day',v.status::sports.carrier_public_status
    FROM sports.orders CROSS JOIN (VALUES ('a',-3,'posted'),('b',-1,'in_transit'),('c',-2,NULL),('d',3,'delivered')) v(key,offset_days,status)
    WHERE order_number=1;
    CREATE ROLE tracking_runtime;
    GRANT USAGE ON SCHEMA sports TO tracking_runtime;
    SET ROLE tracking_runtime;`);
  const repo=customerTrackingRepository(db);
  await assert.rejects(repo.findOwnedShipment(owner,'1'),/permission denied/);
  await db.exec(`RESET ROLE; GRANT EXECUTE ON FUNCTION sports.lookup_customer_shipment(uuid,bigint) TO tracking_runtime; SET ROLE tracking_runtime;`);
  await assert.rejects(db.query('SELECT * FROM sports.customers'),/permission denied/);
  assert.equal(await repo.findOwnedShipment(other,'1'),null);
  assert.equal(await repo.findOwnedShipment(other,'2'),null);
  const result=await repo.findOwnedShipment(owner,'1');
  assert.equal(result.tracking_code,'AB123456789BR');
  assert.deepEqual(result.events.map(x=>x.status),['in_transit','posted']);
  assert.deepEqual(Object.keys(result.events[0]).sort(),['occurred_at','status']);
  assert.doesNotMatch(JSON.stringify(result),/Name|Street|example\.invalid/i);
});

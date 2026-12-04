import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { checkoutRepository, configureCheckoutQuote, createCheckoutRouter } from '../server/checkout.mjs';

const db = new PGlite();
before(async () => {
  await db.exec('CREATE ROLE sports_panel_local; CREATE ROLE anonymous_checkout_test;');
  for (const migration of ['001_base.sql','002_catalogo.sql','003_estoque_ilimitado.sql','004_checkout_catalog.sql']) {
    await db.exec(await readFile(new URL('../db/migrations/' + migration, import.meta.url), 'utf8'));
  }
  await db.exec(`
    INSERT INTO sports.categories (slug,name) VALUES ('campo','Campo');
    INSERT INTO sports.products (category_id, slug, name, published_at)
    SELECT c.id, a.slug, a.name, a.published_at
    FROM sports.categories c CROSS JOIN (VALUES
      ('f50','Adidas F50', now() - interval '1 day'),
      ('mercurial','Nike Mercurial', now()),
      ('rascunho','Rascunho', NULL),
      ('futuro','Futuro', now() + interval '1 day')
    ) a(slug,name,published_at);
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, sale_price_cents, active, unlimited_stock)
    SELECT p.id, a.sku, a.size_label, 'Verde', a.price_cents, a.sale_price_cents, a.active, a.unlimited_stock
    FROM sports.products p JOIN (VALUES
      ('f50','SC-f50-36','36',14900,13900,true,false),
      ('f50','SC-f50-33','33',14900,NULL,true,false),
      ('f50','SC-f50-32','32',14900,NULL,false,true),
      ('mercurial','SC-mercurial-36','36',18990,NULL,true,true),
      ('rascunho','SC-rascunho-36','36',14900,NULL,true,true),
      ('futuro','SC-futuro-36','36',14900,NULL,true,true)
    ) a(slug,sku,size_label,price_cents,sale_price_cents,active,unlimited_stock) ON p.slug = a.slug;
    INSERT INTO sports.inventory (variant_id,on_hand,reserved)
    SELECT id, 4, 2 FROM sports.variants WHERE sku='SC-f50-36';
  `);
});
after(() => db.close());

const repo = checkoutRepository(db);
async function start(t, options = {}) {
  const app = express();
  app.use(createCheckoutRouter({ repo, ...options }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  return (body, contentType = 'application/json', path = '/checkout/quote') => fetch(url + path, {
    method: 'POST', headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const line = (sku, quantity = 1) => ({sku, quantity});

test('reads only published active SKUs and exposes neither anonymous nor customer-data access', async () => {
  const want = ['SC-f50-36','SC-mercurial-36','SC-rascunho-36','SC-futuro-36','SC-f50-32'];
  const {rows:[p]} = await db.query(`
    SELECT has_table_privilege('sports_panel_local','sports.checkout_catalog','SELECT') as readable,
           has_table_privilege('sports_panel_local','sports.checkout_catalog','INSERT') as writable,
           has_table_privilege('sports_panel_local','sports.order_private_details','SELECT') as private_data,
           has_table_privilege('anonymous_checkout_test','sports.checkout_catalog','SELECT') as public_read
  `);
  assert.deepEqual(p,{readable:true,writable:false,private_data:false,public_read:false});
  await db.exec('SET ROLE sports_panel_local');
  try {
    const rows = await repo.publishedBySkus(want);
    assert.deepEqual(rows.map(r=>r.sku).sort(),want.slice(0,2).sort());
    assert.equal(rows.find(r=>r.sku==='SC-f50-36').available_quantity,2);
    assert.equal(rows.find(r=>r.sku==='SC-mercurial-36').available_quantity,null);
  } finally { await db.exec('RESET ROLE'); }
});

test('calculates integer cents using sale price and combines repeated SKUs without exposing internal quantities', async t => {
  const request = await start(t);
  const r = await request({items:[line('SC-f50-36'),line('SC-mercurial-36'),line('SC-f50-36')]});
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  const q = await r.json();
  assert.equal(q.subtotal_cents,46790);
  assert.deepEqual(q.items.map(({sku,quantity,unit_price_cents,line_total_cents})=>({sku,quantity,unit_price_cents,line_total_cents})),[
    {sku:'SC-f50-36',quantity:2,unit_price_cents:13900,line_total_cents:27800},
    {sku:'SC-mercurial-36',quantity:1,unit_price_cents:18990,line_total_cents:18990},
  ]);
  assert.ok(q.items.every(x => !('available_quantity' in x) && !('variantId' in x)));
  assert.equal(q.shipping_status,'nao_configurado');
  assert.equal(q.order_created,false);
  assert.equal(q.payment_started,false);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM sports.orders')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM sports.payments')).rows[0].n,0);
});

test('rejects excess stock, unavailable variants and client-controlled prices', async t => {
  const request = await start(t);
  for (const items of [
    [line('SC-f50-36',2),line('SC-f50-36')],
    [line('SC-f50-33')],
    [line('SC-f50-32')],
    [line('SC-rascunho-36')],
    [line('SC-futuro-36')],
  ]) assert.equal((await request({items})).status,409);
  for (const payload of [
    {items:[]}, {items:[line('SC-f50-36',-1)]}, {items:[line('SC-f50-36','1')]},
    {items:[{...line('SC-f50-36'),price_cents:1}]}, {items:[line('SC-f50-36')],price_cents:1},
    {items:[line('SC-f50-36')],postal_code:'sp'}, {items:[line("foo'); drop table sports.orders; --")]},
  ]) assert.equal((await request(payload)).status,400);
  assert.equal((await request('not json')).status,400);
  assert.equal((await request('x'.repeat(9000))).status,413);
  assert.equal((await request('', 'text/plain')).status,415);
  assert.equal((await request({},'application/json','/checkout/pay')).status,404);
  assert.equal((await request({items:[line('SC-mercurial-36',90)]})).status,200);
  assert.equal((await request({items:[line('SC-mercurial-36',90),line('SC-mercurial-36',10)]})).status,400);
});

test('simulated shipping requires an explicit local preview and provider data gets validated', async t => {
  const shipping = { simulated:true, async quote({postalCode, items, signal}) {
    assert.equal(postalCode,'01001000');
    assert.equal(items[0].quantity,1);
    assert.ok(signal instanceof AbortSignal);
    return [{id:'economico',label:'Frete fictício',cost_cents:1990,delivery_business_days:5}];
  }};
  assert.throws(()=>createCheckoutRouter({repo,shipping}),/prévia local/);
  assert.throws(()=>createCheckoutRouter({repo,shipping,preview:true,environment:'production'}),/prévia local/);
  const request = await start(t,{preview:true,shipping});
  const payload = {items:[line('SC-f50-36')]};
  const missing = await (await request(payload)).json();
  assert.equal(missing.shipping_status,'cep_necessario');
  const q = await (await request({...payload,postal_code:'01001-000'})).json();
  assert.equal(q.simulation,true);
  assert.equal(q.shipping_options[0].total_cents,15890);

  const broken = await start(t,{shipping:{quote:async()=>[{id:'x',label:'X',cost_cents:-5,delivery_business_days:4}]}});
  assert.equal((await broken({...payload,postal_code:'01001-000'})).status,503);
});

test('limits repeated quote requests before querying the database', async t => {
  let calls = 0;
  const request = await start(t,{quoteRequestsPerMinute:2,repo:{async publishedBySkus(skus) {
    calls++;
    return repo.publishedBySkus(skus);
  }}});
  const payload = {items:[line('SC-f50-36')]};
  assert.equal((await request(payload)).status,200);
  assert.equal((await request(payload)).status,200);
  const last = await request(payload);
  assert.equal(last.status,429);
  assert.equal((await last.json()).error,'MUITAS_COTACOES');
  assert.equal(calls,2);
});

test('feature flag is off by default; enabled startup checks migrated view and fails safely', async t => {
  const unreachable = {async query(){ throw new Error('internal-secret-value'); }};
  assert.equal(await configureCheckoutQuote({db:unreachable}),null);
  assert.equal(await configureCheckoutQuote({db:unreachable,enabled:'false'}),null);
  await assert.rejects(()=>configureCheckoutQuote({db:unreachable,enabled:'1'}),/true ou false/);
  await assert.rejects(()=>configureCheckoutQuote({db:unreachable,enabled:'true'}),error=>{
    assert.match(error.message,/migração 004/);
    assert.doesNotMatch(error.message,/internal-secret-value/);
    return true;
  });
  const app=express();
  const router = await configureCheckoutQuote({db,enabled:'true'});
  app.use(router);
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening'); t.after(()=>server.close());
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/checkout/quote',{
    method:'POST',headers:{'Content-Type':'application/json'}, body:JSON.stringify({items:[line('SC-mercurial-36')],postal_code:'01001-000'}),
  });
  assert.equal(r.status,200);
  const q=await r.json();
  assert.equal(q.simulation,false);
  assert.equal(q.shipping_status,'nao_configurado');
  assert.deepEqual(q.shipping_options,[]);
});

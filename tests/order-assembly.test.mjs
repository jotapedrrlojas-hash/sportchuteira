import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { orderAssemblyRepository } from '../server/order-assembly.mjs';

const db = new PGlite();
const orders = orderAssemblyRepository(db);
const shipping = (overrides={}) => ({offerId:'carrier-rate-001',costCents:1990,
  expiresAt:new Date(Date.now()+60_000).toISOString(),...overrides});
const item = (sku,quantity=1,unitPriceCents=14900) => ({sku,quantity,unitPriceCents});
const attempt=(items, offer=shipping())=>({checkoutScope:randomUUID(),attemptId:randomUUID(),acceptedQuote:{items,shipping:offer}});
const n=async (t)=> (await db.query('SELECT count(*)::int AS n FROM sports.' + t)).rows[0].n;
const held=async(sku)=> (await db.query('SELECT i.reserved FROM sports.inventory i JOIN sports.variants v ON v.id=i.variant_id WHERE v.sku=$1',[sku])).rows[0]?.reserved;
before(async ()=>{
  await db.exec('CREATE ROLE anonymous_assembly; CREATE ROLE sports_panel_local;');
  for (const name of ['001_base','002_catalogo','003_estoque_ilimitado','004_checkout_catalog','005_customer_tracking','006_order_assembly']) {
    await db.exec(await readFile(new URL('../db/migrations/'+name+'.sql',import.meta.url),'utf8'));
  }
  await db.exec(`
    INSERT INTO sports.categories (slug,name) VALUES ('campo','Campo');
    INSERT INTO sports.products (category_id,slug,name,published_at)
    SELECT c.id, x.slug, x.name, x.published FROM sports.categories c CROSS JOIN (VALUES
      ('loja','Chuteira teste', now() - interval '1 minute'), ('futuro','Futuro',now()+interval '1 day'), ('rascunho','Rascunho',NULL)
    ) x(slug,name,published);
    INSERT INTO sports.variants (product_id,sku,size_label,color_label,price_cents,sale_price_cents,active,unlimited_stock)
    SELECT p.id,v.sku,'36',v.sku,v.price,v.sale,v.active,v.unlimited
    FROM sports.products p JOIN (VALUES
      ('loja','FINITE',14900,13900,true,false),
      ('loja','UNLIMITED',18990,NULL,true,true),
      ('loja','FINITE-ROLLBACK',14900,NULL,true,false),
      ('loja','FINITE-SCARCE',14900,NULL,true,false),
      ('loja','FINITE-RELEASE',14900,NULL,true,false),
      ('loja','FINITE-PAID',14900,NULL,true,false),
      ('loja','INACTIVE',14900,NULL,false,true),
      ('futuro','FUTURE',14900,NULL,true,true),
      ('rascunho','DRAFT',14900,NULL,true,true)
    ) v(slug,sku,price,sale,active,unlimited) ON v.slug=p.slug;
    INSERT INTO sports.inventory (variant_id,on_hand,reserved)
    SELECT id, CASE WHEN sku='FINITE-SCARCE' THEN 1 ELSE 4 END, 0
    FROM sports.variants WHERE NOT unlimited_stock;
  `);
});
after(()=>db.close());

test('leaves order functions ungranted and writes no tables to catalog role',async()=>{
  const {rows:[p]} = await db.query(`
    SELECT has_function_privilege('anonymous_assembly','sports.assemble_pending_order(uuid,uuid,jsonb,jsonb)','EXECUTE') AS anon,
           has_function_privilege('sports_panel_local','sports.assemble_pending_order(uuid,uuid,jsonb,jsonb)','EXECUTE') AS catalog,
           has_function_privilege('sports_panel_local','sports.expire_unpaid_assembled_order(uuid)','EXECUTE') AS expires,
           has_table_privilege('sports_panel_local','sports.order_assembly_requests','SELECT') AS reqs
  `);
  assert.deepEqual(p,{anon:false,catalog:false,expires:false,reqs:false});
});

test('writes snapshots atomically, reuses idempotency without touching payments, and keeps old prices on retry',async()=>{
  const a=attempt([item('UNLIMITED',1,18990),item('FINITE',1,13900),item('FINITE',1,13900)]);
  const first=await orders.assemble(a);
  assert.equal(first.reused,false);
  assert.equal(first.status,'awaiting_payment');
  assert.match(first.order_number,/^\d+$/);
  assert.equal(first.subtotal_cents,46790);
  assert.equal(first.shipping_cents,1990);
  assert.equal(first.total_cents,48780);
  assert.deepEqual(first.items.map(x=>[x.sku,x.quantity,x.unit_price_cents]),[['FINITE',2,13900],['UNLIMITED',1,18990]]);
  assert.equal(await held('FINITE'),2);
  assert.equal(await n('order_history'),1);
  assert.equal(await n('stock_reservations'),1);
  assert.equal(await n('payments'),0);
  assert.equal(await n('order_private_details'),0);
  await db.exec("UPDATE sports.variants SET sale_price_cents=13800 WHERE sku='FINITE'; UPDATE sports.products SET name='Nome alterado' WHERE slug='loja'");
  const retry=await orders.assemble({...a,acceptedQuote:{...a.acceptedQuote,items:[item('FINITE',2,13900),item('UNLIMITED',1,18990)]}});
  assert.equal(retry.reused,true);
  assert.deepEqual(retry.items,first.items);
  assert.equal(retry.total_cents,first.total_cents);
  assert.equal(retry.order_id,first.order_id);
  assert.equal(await held('FINITE'),2);
  await assert.rejects(orders.assemble({...a,acceptedQuote:{...a.acceptedQuote,items:[item('UNLIMITED',2,18990)]}}),{code:'IDEMPOTENCY_CONFLICT'});
});

test('rechecks published status, price, shipping freshness, available quantity, and rolls back all writes',async()=>{
  const prior=await n('orders');
  await assert.rejects(orders.assemble(attempt([item('FINITE',1,13900)])),{code:'PRICE_CHANGED'});
  for(const sku of ['INACTIVE','FUTURE','DRAFT','MISSING']){
    await assert.rejects(orders.assemble(attempt([item('FINITE-ROLLBACK',1),item(sku)])),{code:'OUT_OF_STOCK'});
  }
  await assert.rejects(orders.assemble(attempt([item('FINITE-ROLLBACK',1),item('FINITE-SCARCE',2)])),{code:'OUT_OF_STOCK'});
  await assert.rejects(orders.assemble(attempt([item('UNLIMITED',1,18990)],shipping({expiresAt:new Date(Date.now()-10_000).toISOString()}))),{code:'SHIPPING_QUOTE_EXPIRED'});
  assert.equal(await n('orders'),prior);
  assert.equal(await n('order_assembly_requests'),prior);
  assert.equal(await held('FINITE-ROLLBACK'),0);
  assert.equal(await held('FINITE-SCARCE'),0);
});

test('retry scope does not confer access to another checkout; last unit is not double reserved',async()=>{
  const a=attempt([item('FINITE-SCARCE')]), b={...a,checkoutScope:randomUUID()};
  const results=await Promise.allSettled([orders.assemble(a),orders.assemble(b)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.code,'OUT_OF_STOCK');
  assert.equal(await held('FINITE-SCARCE'),1);
});

test('expiry releases once and blocks release while there is a pending or paid attempt',async()=>{
  const a=attempt([item('FINITE-RELEASE',2)]), b=attempt([item('FINITE-PAID',2)]);
  const x=await orders.assemble(a), y=await orders.assemble(b);
  assert.equal(await orders.expireUnpaid(x.order_id),false);
  await db.query("UPDATE sports.order_assembly_requests SET reservation_expires_at=now()-interval '1 minute' WHERE order_id=ANY($1::uuid[])",[[x.order_id,y.order_id]]);
  await db.query("UPDATE sports.stock_reservations SET expires_at=now()-interval '1 minute' WHERE order_id=ANY($1::uuid[])",[[x.order_id,y.order_id]]);
  await db.query(`
    INSERT INTO sports.payments(order_id,provider,provider_charge_id,idempotency_key,amount_cents,status,expires_at)
    VALUES ($1,'fixture','test-charge',$2,31790,'pending',now()+interval '1 minute')
  `,[y.order_id,randomUUID()]);
  assert.equal(await orders.expireUnpaid(y.order_id),false);
  await db.exec("UPDATE sports.payments SET status='paid',paid_at=now() WHERE provider_charge_id='test-charge'");
  assert.equal(await orders.expireUnpaid(y.order_id),false);
  assert.equal(await held('FINITE-PAID'),2);
  assert.equal(await orders.expireUnpaid(x.order_id),true);
  assert.equal(await orders.expireUnpaid(x.order_id),false);
  assert.equal(await held('FINITE-RELEASE'),0);
  const retry=await orders.assemble(a);
  assert.equal(retry.order_id,x.order_id);
  assert.equal(retry.status,'cancelled');
  assert.equal(retry.reused,true);
  const {rows}=await db.query('SELECT status FROM sports.order_history WHERE order_id=$1 ORDER BY id',[x.order_id]);
  assert.deepEqual(rows.map(r=>r.status),['awaiting_payment','cancelled']);
});

test('does not forward arbitrary properties or leak a storage error',async()=>{
  let received;
  const mock=orderAssemblyRepository({async query(_sql,args){received=args;throw Error('sensitive upstream response');}});
  const a=attempt([item('UNLIMITED',1,18990)]);
  a.acceptedQuote.items[0].email='do-not-send@example.test';
  a.acceptedQuote.shipping.phone='sensitive';
  await assert.rejects(mock.assemble(a),err=>err.code==='ORDER_ASSEMBLY_UNAVAILABLE'&&!err.message.includes('sensitive'));
  assert.doesNotMatch(JSON.stringify(received),/sensitive|example.test/);
  await assert.rejects(mock.assemble(attempt([item('UNLIMITED',100,18990)])),{code:'INVALID_QUOTE'});
  await assert.rejects(mock.assemble(attempt([item('UNLIMITED',1,18990),item('UNLIMITED',1,14900)])),{code:'INVALID_QUOTE'});
});

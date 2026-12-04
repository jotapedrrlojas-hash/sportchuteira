import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {readFile} from 'node:fs/promises';
import express from 'express';
import {PGlite} from '@electric-sql/pglite';
import {createAdminCatalogHandler} from '../server/admin-catalog.mjs';
import {makeAdminGuard} from '../server/admin-access.mjs';

const staff='3a3e9000-0000-4000-8000-000000000001';
const inactive='3a3e9000-0000-4000-8000-000000000002';
async function run(t,handler){
  const app=express();
  app.get('/admin/catalogo',handler);
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return (query='',session)=>fetch('http://127.0.0.1:'+server.address().port+'/admin/catalogo'+query,
    {headers:session?{'x-test-verified-session':session}:{}});
}
test('optional admin catalog verifies the session, excludes secrets, and paginates without widening DB roles',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const f of ['001_base.sql','002_catalogo.sql','003_estoque_ilimitado.sql','007_admin_catalog.sql'])
    await db.exec(await readFile(new URL('../db/migrations/'+f,import.meta.url),'utf8'));
  await db.query('insert into sports.admins (subject_id,role,active) values ($1,\'store_admin\',true),($2,\'superadmin\',false)',[staff,inactive]);
  await db.exec(`
    INSERT INTO sports.categories (name,slug) VALUES ('Campo <privado>','campo');
    INSERT INTO sports.products (category_id,name,slug,description,created_at,published_at)
      SELECT id,'<script>alert(1)</script>','draft-first','PRIVATE-DESCRIPTION',now(),NULL FROM sports.categories;
    INSERT INTO sports.products (category_id,name,slug,created_at,published_at)
      SELECT id,'Draft '||g,'draft-'||g,now()-g*interval '1 day',NULL FROM sports.categories CROSS JOIN generate_series(1,28) g;
    INSERT INTO sports.products (category_id,name,slug,published_at)
      SELECT id,'Já está publicado','publicado',now()-interval '1 day' FROM sports.categories;
    INSERT INTO sports.products (category_id,name,slug,published_at)
      SELECT id,'Só amanhã','agendado',now()+interval '1 day' FROM sports.categories;
    INSERT INTO sports.variants (product_id,sku,size_label,color_label,price_cents,active,unlimited_stock)
      SELECT id,'PRIVATE-SKU-'||v.size,v.size,'Preta',14900,v.active,v.unlimited 
      FROM sports.products CROSS JOIN (VALUES ('36',true,true),('37',true,false),('38',false,true)) v(size,active,unlimited)
      WHERE slug='draft-first';`);
  // Test the SQL migration has not granted the view even to a role with schema usage.
  await db.exec('CREATE ROLE admin_catalog_external; GRANT USAGE ON SCHEMA sports TO admin_catalog_external');
  const perms=await db.query("SELECT has_table_privilege('admin_catalog_external','sports.admin_catalog_products','SELECT') AS allowed");
  assert.equal(perms.rows[0].allowed,false);
  const listCalls=[];
  const get=await run(t,createAdminCatalogHandler({
    requireAdmin:makeAdminGuard({db,getVerifiedSession:async req=>{
      const header=req.get('x-test-verified-session');
      return header==='valid'?{subjectId:staff}:header==='inactive'?{subjectId:inactive}:null;
    }}),
    db:{query:async(...args)=>{listCalls.push(args[1]);return db.query(...args);}}
  }));
  let response=await get('?estado=draft');
  assert.equal(response.status,401);
  assert.match(response.headers.get('cache-control'),/no-store/);
  response=await get('', 'inactive');
  assert.equal(response.status,403);
  assert.equal(listCalls.length,0);
  assert.equal((await get('?pagina=1001','valid')).status,400);
  assert.equal((await get('?estado=draft&estado=published','valid')).status,400);
  assert.equal(listCalls.length,0);
  response=await get('?estado=draft','valid');
  const html=await response.text();
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html,/Campo &lt;privado&gt;/);
  assert.match(html,/Misto/);
  assert.match(html,/Variantes: 3 · Ativas: 2/);
  assert.match(html,/estado=draft&amp;pagina=2/);
  assert.doesNotMatch(html,/<script|PRIVATE-(?:SKU|DESCRIPTION)|Já está publicado|Só amanhã|Draft 25\b/);
  assert.deepEqual(listCalls[0],['draft',26,0]);
  assert.match(await (await get('?estado=draft&pagina=2','valid')).text(),/Draft 25\b/);
  assert.match(await (await get('?estado=published','valid')).text(),/Já está publicado/);
  assert.match(await (await get('?estado=scheduled','valid')).text(),/Só amanhã/);
});
test('catalog fails closed when the guard or database returns invalid input',async t=>{
  const badGuard=await run(t,createAdminCatalogHandler({requireAdmin:async()=>undefined,db:{query:()=>{assert.fail('DB not permitted')}}}));
  assert.equal((await badGuard()).status,403);
  const unmounted=await run(t,createAdminCatalogHandler({requireAdmin:async()=>({subjectId:staff,role:'superadmin'}),db:{query:()=>{throw new Error('private connection data')}}}));
  const r=await unmounted();
  assert.equal(r.status,503);
  assert.doesNotMatch(await r.text(),/private connection data/);
});

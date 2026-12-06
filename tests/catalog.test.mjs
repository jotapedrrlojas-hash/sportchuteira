import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { catalogRepository, parseCatalogQuery } from '../server/catalog-data.mjs';
import { createStorefront } from '../server/storefront.mjs';

const db = new PGlite();
const repo = catalogRepository(db);
let server, base;
before(async () => {
  await db.exec(await readFile(new URL('../db/migrations/001_base.sql',import.meta.url),'utf8'));
  await db.exec('CREATE ROLE sports_panel_local; GRANT USAGE ON SCHEMA sports TO sports_panel_local');
  await db.exec(await readFile(new URL('../db/migrations/002_catalogo.sql',import.meta.url),'utf8'));
  await db.exec(`
    INSERT INTO sports.categories (slug,name) VALUES ('campo','Campo'),('futsal','Futsal');
    INSERT INTO sports.brands (slug,name) VALUES ('marca-teste','Marca Teste');
    INSERT INTO sports.products (category_id,brand_id,slug,name,description,pitch,published_at)
    SELECT c.id, b.id, x.slug, x.name, x.details, x.pitch, x.publication
    FROM (VALUES ('campo','campo-verde','Campo <verde>','Descrição visível','Grama',now()),
                 ('futsal','futsal-preto','Futsal Preto','Descrição visível','Quadra',now()-interval '1 day'),
                 ('campo','rascunho','Produto privado','Descrição invisível','Grama',NULL),
                 ('campo','agendado','Agendado','Descrição invisível','Grama',now()+interval '1 day'),
                 ('campo','inativo','Variação inativa','Descrição invisível','Grama',now()))
         x(category,slug,name,details,pitch,publication)
    JOIN sports.categories c ON c.slug=x.category CROSS JOIN sports.brands b;
    INSERT INTO sports.variants (product_id,sku,size_label,color_label,price_cents,sale_price_cents,active)
    SELECT p.id, x.sku,x.size,x.color,x.price,x.sale,x.active
    FROM (VALUES ('campo-verde','TESTE-1','40','Verde & Lima',14900,NULL,true),
                 ('campo-verde','TESTE-2','41','Verde & Lima',14900,13900,true),
                 ('futsal-preto','TESTE-3','40','Preto',18990,NULL,true),
                 ('futsal-preto','TESTE-7','42','Laranja',18990,NULL,true),
                 ('futsal-preto','TESTE-8','40','Amarelo',18990,NULL,false),
                 ('rascunho','TESTE-4','40','Preto',14900,NULL,true),
                 ('agendado','TESTE-5','40','Preto',14900,NULL,true),
                 ('inativo','TESTE-6','40','Preto',14900,NULL,false))
        x(slug,sku,size,color,price,sale,active) JOIN sports.products p ON p.slug=x.slug;
    INSERT INTO sports.inventory (variant_id,on_hand,reserved)
    SELECT id,2,CASE WHEN sku='TESTE-2' THEN 2 ELSE 0 END FROM sports.variants;
    INSERT INTO sports.product_images (product_id,storage_key,alt_text,position)
    SELECT id,'chuteiras/verde.webp','Chuteira teste',0 FROM sports.products WHERE slug='campo-verde';
  `);
  await db.exec('SET ROLE sports_panel_local');
  server = express().use(createStorefront({db,productMediaBaseUrl:'https://cdn.example.test/photos/'})).listen(0,'127.0.0.1');
  await once(server,'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  server?.closeAllConnections();
  if(server) await new Promise(resolve=>server.close(resolve));
  await db.close();
});
test('catalog views do not publish drafts, future products or inactive variants', async () => {
  const data = await repo.list(parseCatalogQuery());
  assert.equal(data.total,2);
  assert.deepEqual(data.products.map(p=>p.slug),['campo-verde','futsal-preto']);
  for (const slug of ['rascunho','agendado','inativo']) assert.equal(await repo.product(slug), null);
});
test('filters use real variants and combine availability with size and promotions', async () => {
  const search = async query => (await repo.list(parseCatalogQuery(query))).products.map(p=>p.slug);
  assert.deepEqual(await search({q:'futsal',numero:'40',campo:'Quadra',min:'180',max:'189,90'}),['futsal-preto']);
  assert.deepEqual(await search({promocao:'1',numero:'41'}),['campo-verde']);
  assert.deepEqual(await search({promocao:'1',numero:'41',disponivel:'1'}),[]);
  assert.deepEqual(await search({ordem:'maior-preco'}),['futsal-preto','campo-verde']);
});
test('catalog cards distinguish a single colorway and do not imply one color for a mixed product', async () => {
  const data = await repo.list(parseCatalogQuery({numero:'40'}));
  assert.deepEqual(data.products.map(p=>[p.slug,p.color_count,p.color_label]),[
    ['campo-verde',1,'Verde & Lima'],['futsal-preto',2,null],
  ]);
  const result = await fetch(base + '/catalogo?numero=40');
  assert.equal(result.status,200);
  const html = await result.text();
  assert.match(html,/class="card-color">Cor: Verde &amp; Lima</);
  assert.match(html,/class="card-color">2 cores</);
  assert.doesNotMatch(html,/class="card-color">Cor: Preto</);
  assert.match(await (await fetch(base + '/')).text(),/class="card-color">Cor: Verde &amp; Lima</);
});
test('service reads only catalog views, not underlying commercial data', async () => {
  await assert.rejects(db.query('SELECT * FROM sports.orders'),{code:'42501'});
  await assert.rejects(db.query('SELECT * FROM sports.inventory'),{code:'42501'});
  const p=await repo.product('campo-verde');
  assert.deepEqual(p.variants.map(v=>[v.size,v.price,v.sale,v.available]),[['40',14900,null,true],['41',14900,13900,false]]);
  assert.equal(p.images[0].storage_key,'chuteiras/verde.webp');
});
test('real HTTP pages render catalog, escaped product details and useful empty search', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status,200);
  assert.match(await home.text(),/ESCOLHA <span>SEU CAMPO./);
  const p = await fetch(base + '/produto/campo-verde');
  assert.equal(p.status,200);
  const html=await p.text();
  assert.match(html,/Campo &lt;verde&gt;/);
  assert.match(html,/https:\/\/cdn.example.test\/photos\/chuteiras\/verde.webp/);
  assert.match(html,/Sem estoque/);
  assert.equal((await fetch(base + '/produto/rascunho')).status,404);
  const empty = await fetch(base + '/catalogo?q=inexistente');
  assert.match(await empty.text(),/Nenhum produto encontrado/);
  assert.equal((await fetch(base + '/assets/store.css')).status,200);
});
test('query validation limits page and ignores unsupported sort values', () => {
  assert.equal(parseCatalogQuery({pagina:'999'}).page,100);
  assert.equal(parseCatalogQuery({ordem:'constructor'}).order,'relevancia');
  assert.equal(parseCatalogQuery({min:'1e4'}).min,null);
});
test('compare page shows up to 3 real products side by side and ignores invalid slugs', async () => {
  const html = await (await fetch(base + '/comparar?p=campo-verde,futsal-preto,rascunho,../x')).text();
  assert.match(html, /<h1 class="page-title">Comparar chuteiras<\/h1>/);
  assert.equal((html.match(/class="cmp-name"/g) ?? []).length, 2, 'draft and invalid slugs are not shown');
  assert.match(html, /Numerações disponíveis/);
  assert.match(html, /name="robots" content="noindex,follow"/);
  assert.match(await (await fetch(base + '/comparar')).text(), /Nenhum modelo para comparar/);
});
test('search suggestions return published products only, as JSON', async () => {
  const r = await (await fetch(base + '/catalogo/sugestoes?q=futsal')).json();
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].href, '/produto/futsal-preto');
  assert.deepEqual((await (await fetch(base + '/catalogo/sugestoes?q=privado')).json()).items, []);
  assert.deepEqual((await (await fetch(base + '/catalogo/sugestoes?q=a')).json()).items, []);
});
test('catalog search page declares a search event with the term and result count', async () => {
  const html = await (await fetch(base + '/catalogo?q=futsal')).text();
  assert.match(html, /data-analytics-event="search"/);
  assert.match(html, /&quot;search_term&quot;:&quot;futsal&quot;,&quot;results&quot;:1/);
});

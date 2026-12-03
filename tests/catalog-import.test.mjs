import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { catalogSizes, importCatalogDrafts, planCatalogDrafts } from '../server/catalog-import.mjs';

const basic = {revisado:true, slug:'campo-teste-padrao', categoria:'campo', modelo:'Mercurial de teste não especial', cor:'Preto', faixaPreco:'padrao'};
const premium = {...basic,slug:'campo-teste-especial',modelo:'Versão de teste especial',cor:'Roxo',faixaPreco:'especial-confirmado'};
test('full size range includes 36 and premium price is explicitly assigned per version',()=>{
  const [ordinary,special]=planCatalogDrafts([basic,premium]);
  assert.deepEqual(catalogSizes,Array.from({length:15},(_,i)=>String(32+i)));
  assert.equal(ordinary.variants.find(row=>row.size==='36').price,14900);
  assert.ok(special.variants.every(row=>row.price===18990));
  assert.throws(()=>planCatalogDrafts([{...basic,revisado:false}]),/confirme/);
  assert.throws(()=>planCatalogDrafts([basic,basic]),/duplicado/);
});
test('import stays private, preserves unlimited availability without creating stock numbers and rolls back conflicts', async ()=>{
  const db=new PGlite();
  try {
    for(const name of ['001_base.sql','002_catalogo.sql','003_estoque_ilimitado.sql']){
      await db.exec(await readFile(new URL('../db/migrations/'+name,import.meta.url),'utf8'));
    }
    assert.deepEqual(await importCatalogDrafts(db,[basic,premium]),{drafts:2,variants:30});
    assert.equal((await db.query('SELECT count(*)::int AS n FROM sports.catalog_items')).rows[0].n,0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM sports.inventory')).rows[0].n,0);
    await db.query('UPDATE sports.products SET published_at = now() WHERE slug = $1',[basic.slug]);
    const {rows}=await db.query('SELECT size_label, available, current_price_cents FROM sports.catalog_items WHERE slug = $1 AND size_label = $2',[basic.slug,'36']);
    assert.deepEqual(rows,[{size_label:'36',available:true,current_price_cents:14900}]);
    await assert.rejects(importCatalogDrafts(db,[{...basic,slug:'deve-reverter'},basic]), {code:'23505'});
    assert.equal((await db.query("SELECT count(*)::int AS n FROM sports.products WHERE slug = 'deve-reverter'")).rows[0].n,0);
  } finally { await db.close(); }
});

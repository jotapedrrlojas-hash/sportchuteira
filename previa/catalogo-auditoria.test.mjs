import test from 'node:test';
import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:3017';
const expectedSizes = Array.from({length:15}, (_, i) => String(32+i));
const categoryCounts = {campo:213, futsal:46, society:72, 'trava-mista':40};
async function get(path) {
  const response = await fetch(base+path);
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
  return response.text();
}
function paths(html) {
  return [...html.matchAll(/class="card"><a href="(\/produto\/[^"]+)"/g)].map(m => m[1]);
}
test('All 371 product pages offer sizes 32 to 46 and show the listed price', async () => {
  const catalog = await Promise.all(Array.from({length:31}, (_, i) => get('/catalogo?pagina='+(i+1))));
  const cards = catalog.flatMap(html => [...html.matchAll(/class="card"><a href="(\/produto\/[^"]+)">[\s\S]*?<p class="price">R\$\s*(149,00|189,90)<\/p>/g)].map(([,path,price]) => ({path,price})));
  assert.equal(cards.length, 371);
  assert.equal(new Set(cards.map(c => c.path)).size, 371);
  assert.equal(cards.filter(c => c.price === '189,90').length, 11);
  for(let i=0; i<cards.length; i+=12) await Promise.all(cards.slice(i,i+12).map(async ({path,price}) => {
    const html = await get(path);
    assert.deepEqual([...html.matchAll(/name="size" required value="(\d+)"/g)].map(m=>m[1]), expectedSizes, path);
    assert.match(html, new RegExp('R\\$\\s*'+price), path);
  }));
});
test('The four surfaces partition the full catalog without overlap', async () => {
  const groups = await Promise.all(Object.entries(categoryCounts).map(async ([category,count]) => {
    const pages = await Promise.all(Array.from({length:Math.ceil(count/12)}, (_,i)=>get('/catalogo?categoria='+category+'&pagina='+(i+1))));
    const links = pages.flatMap(paths);
    assert.equal(links.length, count, category);
    return links;
  }));
  assert.equal(new Set(groups.flat()).size, 371);
});


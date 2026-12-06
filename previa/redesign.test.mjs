import test from 'node:test';
import assert from 'node:assert/strict';
const root='http://127.0.0.1:3017';
const get=async(path,cookie)=>{
 const r=await fetch(root+path,{headers:cookie?{cookie}:{}});
 assert.equal(r.status,200,path);return r.text();
};
const post=(path,params,cookie)=>fetch(root+path,{method:'POST',redirect:'manual',headers:{origin:root,...(cookie?{cookie}:{})},body:new URLSearchParams(params)});
test('The home uses a local product, links to each surface, and includes a buying guide',async()=>{
 const home=await get('/');
 // O título pode ter sido personalizado no painel (vitrine.json): aceita o padrão ou o título salvo.
 assert.match(home,/O FUTEBOL<br>COMEÇA <span>NOS SEUS PÉS\.|<h1 class="hero-custom">/);assert.match(home,/assets\/hero-cutout\.webp/);
 for (const cat of ['campo','society','futsal','trava-mista']) assert.ok(home.includes('categoria='+cat));
 assert.match(await get('/guia'),/Como medir o pé/);
});
test('All 371 product cards are unique and have local, working photos',async()=>{
 const first=await get('/catalogo');assert.match(first,/371 produtos encontrados/);
 const pages=await Promise.all(Array.from({length:31},(_,i)=>get('/catalogo?pagina='+(i+1))));
 const links=pages.flatMap(html=>[...html.matchAll(/class="card"><a href="(\/produto\/[^"]+)"><div class="card-media"><img src="(\/preview-media\/[^"]+)"/g)].map(([,link,photo])=>[link,photo]));
 assert.equal(links.length,371);assert.equal(new Set(links.map(([link])=>link)).size,371);
 for(let i=0;i<links.length;i+=12) await Promise.all(links.slice(i,i+12).map(async ([,photo])=>{
  const r=await fetch(root+photo);assert.equal(r.status,200,photo);assert.equal(r.headers.get('content-type'),'image/webp');
  assert.equal(Buffer.from(await r.arrayBuffer()).toString('ascii',8,12),'WEBP',photo);
 }));
});
test('Combined filters and accent-independent search preserve accurate counts',async()=>{
 for(const [cat,expected] of [['campo',213],['society',72],['futsal',46],['trava-mista',40]]) assert.ok((await get('/catalogo?categoria='+cat+'&numero=36')).includes(expected+' produtos encontrados'));
 assert.match(await get('/catalogo?q=mercurial+deja+vu'),/1 produto encontrado/);
 assert.match(await get('/catalogo?min=200'),/Nenhum produto encontrado/);
});
test('Product and size carry through to checkout; rejects an invalid size and foreign-origin writes',async()=>{
 const p=await get('/produto/campo-adidas-f50');assert.match(p,/R\$\s*149,00/);
 assert.deepEqual([...p.matchAll(/name="size" required value="(\d+)"/g)].map(m=>Number(m[1])),Array.from({length:15},(_,i)=>32+i));
 assert.equal((await post('/carrinho/adicionar',{slug:'campo-adidas-f50',size:31,qty:1})).status,400);
 assert.equal((await fetch(root+'/carrinho/adicionar',{method:'POST',headers:{origin:'https://example.com'},body:new URLSearchParams({slug:'campo-adidas-f50',size:36,qty:1})})).status,403);
 let response=await post('/carrinho/adicionar',{slug:'campo-adidas-f50',size:36,qty:1});assert.equal(response.status,303);
 const cookie=response.headers.get('set-cookie').split(';')[0];
 const cart=await get('/carrinho',cookie);assert.match(cart,/Tamanho 36/);assert.match(cart,/Resumo do pedido/);assert.match(cart,/R\$\s*149,00/);
 const other=await get('/carrinho');assert.doesNotMatch(other,/Tamanho 36/);
 assert.match(await get('/carrinho/finalizar',cookie),/Finalizar compra de teste/);
});

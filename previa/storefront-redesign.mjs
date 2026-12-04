import {colorsOf} from './cores-local.mjs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
const express=createRequire(import.meta.url)('express');
import { readFileSync } from 'node:fs';
import { catalogRepository, maxPage, pageSize, parseCatalogQuery, slugPattern } from './catalog-data.mjs';

const drawerScript = readFileSync(new URL('./cart-drawer.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('./store-redesign.css', import.meta.url), 'utf8');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (cents) => money.format(Number(cents) / 100);
const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
})[c]);
const boot = '<svg viewBox="0 0 320 160" aria-hidden="true" fill="none"><path d="M38 123c22-6 42-18 54-37l26-45 47 14 27 38c18 16 48 23 76 22 16-1 25 6 26 18v6H31v-5c0-4 3-9 7-11Z" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><path d="M36 139l8 9m29-9 4 9m148-9-4 9m34-9-4 9m27-9-5 9M100 81l73 8m-62-26 54 10" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>';
const categories = [['campo','Campo','01'],['futsal','Futsal','02'],['society','Society','03'],['trava-mista','Trava mista','04']];
const siteName = 'Sports Chuteiras';
const route = (slug) => '/produto/' + encodeURIComponent(slug);
const featured = ['campo-mercurial-scary-good','campo-adidas-f50','campo-mercurial-vini-jr','mista-mercurial-united-001'];
const categoryGuide = [
 ['campo','Campo','Gramado natural'],
 ['society','Society','Grama sintética'],
 ['futsal','Futsal','Quadra lisa'],
 ['trava-mista','Trava mista','Gramado natural macio'],
];
const icon = (name) => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ({
 search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
 bag:'<path d="M4 7h16l1 14H3L4 7Z"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/>',
 arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
 box:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10"/>',
 ruler:'<path d="m3 15 12-12 6 6L9 21l-6-6Zm5-4 2 2m1-5 2 2m1-5 2 2"/>',
 field:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M12 5v14M2 9h4v6H2m20-6h-4v6h4"/><circle cx="12" cy="12" r="3"/>',
}[name]??'')+'</svg>';
const nameplate=()=>'<a class="logo" href="/" aria-label="Sports Chuteiras: início"><span class="mark" aria-hidden="true">S<span>.</span></span><span>SPORTS<small>CHUTEIRAS</small></span></a>';
const catLink=(slug)=>'/catalogo?categoria='+encodeURIComponent(slug);
const header=()=>'<header class="top"><div class="topnote">PRÉVIA DA LOJA <span>·</span> SEM COBRANÇA</div><div class="wrap head">'+nameplate()+'<nav aria-label="Tipos de chuteira">'+categoryGuide.map(([s,n])=>'<a href="'+catLink(s)+'">'+n+'</a>').join('')+'</nav><a class="bag" href="/carrinho">'+icon('bag')+'<span>Carrinho</span> <span data-cart-count></span></a><form class="header-search" action="/catalogo" role="search"><input name="q" type="search" maxlength="100" aria-label="Buscar no catálogo" placeholder="Buscar chuteiras" list="sugestoes-busca"><datalist id="sugestoes-busca"></datalist><button aria-label="Buscar">'+icon('search')+'</button></form></div></header>';
const footer=()=>'<footer class="foot"><div class="wrap footer-cols"><div>'+nameplate()+'<p>Chuteiras para campo, society, futsal e trava mista.</p></div><nav aria-label="Comprar por tipo"><strong>ENCONTRE SUA CHUTEIRA</strong>'+categoryGuide.map(([s,n])=>'<a href="'+catLink(s)+'">'+n+'</a>').join('')+'</nav><nav aria-label="Compra e ajuda"><strong>COMPRA E AJUDA</strong><a href="/catalogo/publicado">Catálogo publicado no Supabase</a><a href="/guia">Guia de chuteiras e tamanhos</a><a href="/carrinho">Meu carrinho</a><a href="/carrinho/finalizar/acompanhar">Acompanhar pedido de teste</a></nav><details class="local-stats"><summary>Preferências de medição</summary><label><input type="checkbox" data-local-stats> Permitir contagem de navegação neste navegador</label><p>Guarda somente totais por ação neste dispositivo. Desmarque para apagar.</p></details><div class="footnote">© SPORTS CHUTEIRAS <span>PRÉVIA LOCAL · NÃO REALIZA VENDAS</span></div></div></footer>';
function layout(title,body,description='Chuteiras de campo, futsal, society e trava mista.') {
 return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta property="og:title" content="'+esc(title)+' | Sports Chuteiras"><meta property="og:description" content="'+esc(description)+'"><meta name="description" content="'+esc(description)+'"><title>'+esc(title)+' | Sports Chuteiras</title><link rel="stylesheet" href="/assets/store.css"></head><body><a class="skip" href="#conteudo">Ir para o conteúdo</a>'+header()+'<main id="conteudo" tabindex="-1">'+body+'</main>'+footer()+'<dialog id="cart-drawer" class="cart-drawer" aria-labelledby="drawer-title"><div class="drawer-head"><h2 id="drawer-title">Seu carrinho</h2><form method="dialog"><button class="button">Fechar</button></form></div><p role="status"></p><div data-drawer-content></div><p><a href="/carrinho">Abrir página do carrinho</a></p></dialog><script defer src="/assets/cart-drawer.js"></script></body></html>';
}
function card(p,base){
 return '<article class="card"><a href="'+route(p.slug)+'"><div class="card-media">'+imageFor(p,base)+'</div><div class="card-body"><p class="eyebrow">'+esc(p.category_name)+' · '+esc(p.brand_name)+'</p><h3>'+esc(p.product_name)+'</h3>'+(p.color?'<p class="card-color">'+esc(p.color)+'</p>':'')+'<p class="price">'+esc(brl(p.price))+'</p><span class="card-link">Ver chuteira '+icon('arrow')+'</span></div></a></article>';
}
function home(data,base,settings){
 const inventory=data.products;
 const select = (id) => inventory.find(p=>p.slug===id);
 const hero=select(settings?.hero ?? featured[0]) || inventory[0];
 const picks=settings ? settings.featured.map(select).filter(Boolean) : [...new Set(featured.map(select).filter(Boolean).concat(inventory))].slice(0,4);
 return layout('Seu jogo começa pelo chão', '<section class="wrap hero-wrap"><div class="hero"><div class="hero-copy"><p class="kicker">PERFORMANCE / FUTEBOL</p><h1 class="'+(settings?.title && settings.title!=="O JOGO COMEÇA AQUI."?"hero-custom":"")+'">'+(settings?.title && settings.title!=="O JOGO COMEÇA AQUI."?esc(settings.title):"O JOGO<br>COMEÇA <span>AQUI.</span>")+'</h1><p class="hero-lede">'+esc(settings?.subtitle ?? "Do gramado à quadra. Encontre a chuteira certa pro seu jogo, do 32 ao 46.")+'</p><a class="button lime" href="/catalogo">'+esc(settings?.cta ?? "Ver todas as chuteiras")+' '+icon('arrow')+'</a></div>'+(hero?'<a class="hero-photo" href="'+route(hero.slug)+'" aria-label="Ver '+esc(hero.product_name)+'">'+(hero.slug==='campo-adidas-f50-laranja-azul'?'<img src="/assets/hero-cutout.webp" width="1005" height="663" fetchpriority="high" alt="Adidas F50 laranja com listras azuis">':imageFor(hero,base,true))+'<span><small>EM DESTAQUE · '+esc(hero.category_name)+'</small><b>'+esc(hero.product_name.replace('Nike Air Zoom ',''))+'</b></span></a>':'')+'</div></section>'+
 '<section class="wrap block"><div class="section-head"><div><h2>Onde você joga?</h2></div><a href="/guia">Qual é a diferença? '+icon('arrow')+'</a></div><div class="categories">'+categoryGuide.map(([s,n,detail],i)=>{const p=inventory.find(x=>x.category_name.toLowerCase()===n.toLowerCase());return '<a class="category" href="'+catLink(s)+'"><span class="cat-visual">'+(p?imageFor(p,base):icon('field'))+'</span><span class="cat-text"><b>'+n+'</b><span>'+detail+'</span>'+icon('arrow')+'</span></a>';}).join('')+'</div></section>'+
 '<section class="wrap block"><div class="section-head"><div><h2>Chuteiras em destaque</h2></div><a href="/catalogo">Ver catálogo '+icon('arrow')+'</a></div><div class="grid">'+picks.map(p=>card(p,base)).join('')+'</div></section>'+
 '<section class="wrap block"><div class="utility">'+[['field','Escolha pelo piso','Conheça os quatro tipos de chuteira.','/guia'],['ruler','Encontre seu tamanho','Veja como medir o pé antes de escolher.','/guia#tamanhos'],['box','Acompanhe seu pedido','Consulte seu pedido de teste.','/carrinho/finalizar/acompanhar']].map(([i,n,d,u])=>'<a href="'+u+'">'+icon(i)+'<div><b>'+n+'</b><span>'+d+'</span></div>'+icon('arrow')+'</a>').join('')+'</div></section>');
}
import {previewEstimate} from './finalizacao-ceps.mjs';
function product(p,base,related=[],cep){
 const variants=p.variants.filter(v=>v.available);
 const prices=variants.map(x=>x.sale??x.price);
 const photos=p.images.filter(x=>x.storage_key);
 const gallery=photos.length>1 ? '<div class="gallery-track">'+photos.map((photo,i)=>'<div class="primary-photo" id="foto-'+(i+1)+'">'+imageFor(photo,base,i===0)+'</div>').join('')+'</div><nav class="gallery-nav" aria-label="Fotos do produto">'+photos.map((photo,i)=>'<a href="#foto-'+(i+1)+'" aria-label="Ver foto '+(i+1)+'">'+imageFor(photo,base)+'</a>').join('')+'</nav>' : '<div class="primary-photo">'+imageFor(photos[0],base,true)+'</div>';
 const zoom=photos[0]?.storage_key && base && /^[a-zA-Z0-9_.-]+$/.test(photos[0].storage_key) ? '<a class="size-help" target="_blank" rel="noopener" href="'+esc(new URL(encodeURIComponent(photos[0].storage_key),base).pathname)+'">Abrir foto em tamanho original</a>' : '';
 const category=categoryGuide.find(c=>c[1].toLowerCase()===p.category_name?.toLowerCase());
 const back=category?catLink(category[0]):'/catalogo';
 const color=p.color??variants[0]?.color;
 const form=variants.length?'<form class="buy-form" method="post" action="/carrinho/adicionar"><input type="hidden" name="slug" value="'+esc(p.slug)+'"><input type="hidden" name="qty" value="1"><fieldset><legend>Selecione o tamanho <span>BR</span></legend><div class="size-grid">'+p.variants.map(v=>'<label><input type="radio" name="size" required value="'+esc(v.size)+'"'+(v.available?'':' disabled')+'><span>'+esc(v.size)+'</span></label>').join('')+'</div></fieldset><a class="size-help" href="/guia#tamanhos">'+icon('ruler')+' Como escolher meu tamanho?</a><button type="submit" class="button lime buy">Adicionar ao carrinho '+icon('bag')+'</button></form>':'<p class="notice">Sem estoque.</p>';
 return layout(p.product_name,'<section class="wrap block pdp"><nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span><a href="'+back+'">'+esc(p.category_name||'Catálogo')+'</a><span>/</span><span>Produto</span></nav><div class="product"><div class="gallery">'+gallery+zoom+'</div><div class="product-info"><p class="kicker">'+esc(p.category_name)+' · '+esc(p.brand_name)+'</p><h1 class="page-title">'+esc(p.product_name)+'</h1><p class="big-price">'+(prices.length?((prices.every(x=>x===prices[0])?'':'A partir de ')+esc(brl(Math.min(...prices)))):'')+'</p>'+(color?'<p class="product-color">Cor: <strong>'+esc(color)+'</strong></p>':'')+form+'<form class="pdp-shipping" method="get" action="'+route(p.slug)+'#frete" id="frete"><label for="quote-cep">Entrega para seu CEP de teste</label><div><input id="quote-cep" name="cep" maxlength="9" inputmode="numeric" pattern="[0-9]{5}-?[0-9]{3}" required placeholder="01001-000"><button class="button">Calcular</button></div></form>'+previewEstimate(cep)+'<details open><summary>Sobre esta chuteira</summary><p>'+(p.description?esc(p.description):('Tipo: <strong>'+esc(p.category_name)+'</strong>'+(category?' · Indicada para '+esc(category[2].toLowerCase())+'.':'')))+'</p></details><details><summary>Entrega e pagamento</summary><p>Esta é uma prévia. O frete e a finalização são simulações, sem cobranças.</p></details></div></div></section>'+(related.length?'<section class="wrap block"><h2>Você também pode gostar</h2><div class="grid">'+related.map(item=>card(item,base)).join('')+'</div></section>':''));
}
function guide(){
 return layout('Guia de chuteiras e tamanhos','<section class="wrap block guide"><p class="kicker">GUIA SPORTS CHUTEIRAS</p><h1 class="page-title">A chuteira certa pro seu jogo.</h1><p>Comece pelo piso. Depois, escolha a numeração.</p><div class="categories">'+categoryGuide.map(([s,n,d])=>'<a class="category" href="'+catLink(s)+'"><span class="cat-text"><b>'+n+'</b><span>'+d+'</span>'+icon('arrow')+'</span></a>').join('')+'</div><section id="tamanhos" class="guide-size"><h2>Como medir o pé</h2><ol><li>Com a meia que você usa pra jogar, apoie o calcanhar na parede e fique em pé sobre uma folha.</li><li>Marque a ponta do dedo mais comprido e meça da marca até a parede.</li><li>Repita no outro pé e use a maior medida. O ajuste varia por modelo: não use uma conversão genérica como garantia de tamanho.</li></ol><a class="button lime" href="/catalogo">Voltar às chuteiras '+icon('arrow')+'</a></section></section>');
}

export {header,footer};
const labelSort = [['relevancia','Relevância'],['menor-preco','Menor preço'],['maior-preco','Maior preço']];
const opt = (items, selected, defaultText) => `<option value="">${defaultText}</option>` + items.map(([v,t]) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(t)}</option>`).join('');
const search = (q = '') => `<label>Buscar <input type="search" name="q" maxlength="100" placeholder="Modelo ou marca" value="${esc(q)}"></label>`;
function mediaBase(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error('PRODUCT_MEDIA_BASE_URL deve ser uma base HTTPS pública sem credenciais.');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}
function imageFor(row, base, eager = false) {
  const key = row?.storage_key;
  const parts = typeof key === 'string' && key.length <= 512 ? key.split('/') : [];
  if (base && parts.length && parts.every(p => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(p))) {
    const url = new URL(parts.map(encodeURIComponent).join('/'), base);
    const src = url.hostname==='127.0.0.1' ? url.pathname : url.href;
    return `<img src="${esc(src)}" alt="${esc(row.alt_text)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
  }
  return `<div class="placeholder">${boot}<span>Foto não disponível</span></div>`;
}
const empty = (heading, detail) => '<div class="empty"><h2>'+heading+'</h2><p>'+detail+'</p></div>';
const val = (n) => n == null ? '' : (n / 100).toFixed(2);
function filtersForm(f, meta) {
  const cats = new Map(categories.map(([key,name]) => [key,name]));
  meta.categories.forEach(x=>cats.set(x.slug,x.name));
  return `<form class="filters" action="/catalogo" method="get"><div class="controls">
  ${search(f.q)}
  <label>Tipo<select name="categoria">${opt([...cats],f.category,'Todos')}</select></label>
  <label>Marca<select name="marca">${opt(meta.brands.map(x=>[x.slug,x.name]),f.brand,'Todas')}</select></label>
  <label>Cor<select name="cor">${opt((meta.colors??[]).map(c=>[c,c]),f.color,'Todas')}</select></label>
  <label>Numeração<select name="numero">${opt(meta.sizes.map(x=>[x,x]),f.size,'Todas')}</select></label>
  ${meta.pitches.length ? `<label>Tipo de piso<select name="campo">${opt(meta.pitches.map(x=>[x,x]),f.pitch,'Todos')}</select></label>` : ''}
  <label>Preço mínimo (R$)<input name="min" value="${val(f.min)}" inputmode="decimal" placeholder="0,00" maxlength="10"></label>
  <label>Preço máximo (R$)<input name="max" value="${val(f.max)}" inputmode="decimal" placeholder="Sem limite" maxlength="10"></label>
  <label>Ordenar<select name="ordem">${opt(labelSort,f.order,'Padrão')}</select></label></div>
  <div class="filter-actions"><label><input type="checkbox" name="disponivel" value="1"${f.available?' checked':''}> Disponíveis</label><label><input type="checkbox" name="promocao" value="1"${f.sale?' checked':''}> Em oferta</label><button class="button">Aplicar filtros</button><a href="/catalogo">Limpar filtros</a></div></form>`;
}
function pageHref(f, p) {
  return '/catalogo?' + new URLSearchParams(Object.entries({
    cor:f.color,q:f.q,categoria:f.category,marca:f.brand,numero:f.size,campo:f.pitch,min:val(f.min),max:val(f.max),
    disponivel:f.available?'1':'',promocao:f.sale?'1':'',ordem:f.order,pagina:String(p),
  }).filter(([,v])=>v)).toString();
}
function catalog(f, data, meta, base) {
  const totalPages = Math.min(maxPage, Math.ceil(data.total/pageSize));
  const invalidRange = f.min !== null && f.max !== null && f.min > f.max;
  return layout('Catálogo', `<section class="wrap block"><div class="catalog-top"><nav class="crumb" aria-label="Localização"><a href="/">Início</a><span>/</span><span>Catálogo</span></nav><h1 class="page-title">${esc(categoryGuide.find(c=>c[0]===f.category)?.[1] || "Todas as chuteiras")}</h1><nav class="catalog-tabs" aria-label="Tipos de chuteira">${[["","Todas"],...categoryGuide].map(([slug,name])=>`<a href="${esc(pageHref({...f,category:slug},1))}"${f.category===slug?" aria-current=\"page\"":""}>${name}</a>`).join("")}</nav></div>
   <div class="catalog-layout"><details class="filter-panel"><summary>Filtros e ordenação</summary>${filtersForm(f,meta)}</details>
   <div class="catalog-results">${[['category',f.category],['brand',f.brand],['size',f.size],['q',f.q],['pitch',f.pitch],['color',f.color]].filter(([,value])=>value).map(([key,value])=>`<a class="filter-chip" aria-label="Remover filtro ${esc(value)}" href="${esc(pageHref({...f,[key]:null},1))}">${esc(value)} ×</a>`).join('')}<p class="results">${data.total} ${data.total===1?'produto encontrado':'produtos encontrados'}</p>
   ${data.products.length ? `<div class="grid">${data.products.map(p=>card(p,base)).join('')}</div>` : invalidRange ? empty('Confira a faixa de preço','O valor mínimo não pode ser maior que o máximo.') : empty('Nenhum produto encontrado','Tente limpar os filtros ou buscar por outro termo.')}
   ${totalPages > 1 || f.page > 1 ? `<nav class="pagination" aria-label="Paginação">${f.page > 1 ? `<a href="${esc(pageHref(f,f.page-1))}">← Anterior</a>` : ''}<span>Página ${f.page}</span>${f.page < totalPages ? `<a href="${esc(pageHref(f,f.page+1))}">Próxima →</a>` : ''}</nav>` : ''}</div></div></section>`);
}export function createStorefront({ db, productMediaBaseUrl, previewProducts, homeSettings }) {
  const router = express.Router();
  const repo = catalogRepository(db);
  const base = mediaBase(productMediaBaseUrl);
  const send = (res, body, status=200) => res.status(status).set({
    'Cache-Control':'no-store',
    'Referrer-Policy':'same-origin',
    'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'" + (base ? ' ' + base.origin : '') + "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  }).type('html').send(body);
  const notFound = (res) => send(res, layout('Produto não encontrado', `<section class="wrap block">${empty('Produto não encontrado','Confira os modelos publicados no catálogo.')}<a href="/catalogo">Voltar ao catálogo →</a></section>`),404);
  router.get('/assets/cart-drawer.js', (_,r)=>r.type('application/javascript').send(drawerScript));
  router.get('/assets/hero-cutout.webp', (_,res)=>res.sendFile(new URL('./hero-cutout.webp',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')));
  router.get('/assets/store.css', (_,r)=>r.type('text/css').set('X-Content-Type-Options','nosniff').send(css));
  const inventory=previewProducts??[];
  const getColors=()=>[...new Set(inventory.flatMap(p=>colorsOf(p.color)))].sort();
  const getSuggestions=()=>[...new Set(inventory.flatMap(p=>[p.product_name,p.brand_name,p.category_name]))];
  router.get('/catalogo/sugestoes',(_,r)=>r.json(getSuggestions()));
  router.get('/guia', (_,r)=>send(r,guide()));
  router.get('/', async (_,r)=>send(r,home(previewProducts ? {products:previewProducts} : await repo.list(parseCatalogQuery({})),base,homeSettings?.())));
  router.get('/catalogo', async (q,r)=>{
    const f={...parseCatalogQuery(q.query),color:typeof q.query.cor==='string'?q.query.cor.slice(0,64):''};
    const selectedRepo=f.color?catalogRepository({query:(sql,args)=>db.query(sql,args,f.color)}):repo;
    const [data, meta]=await Promise.all([selectedRepo.list(f),repo.facets()]);
    send(r,catalog(f,data,{...meta,colors:getColors()},base));
  });
  router.get('/produto/:slug', async (q,r)=>{
    const {slug}=q.params;
    if(slug.length>100 || !slugPattern.test(slug)) return notFound(r);
    const p=await repo.product(slug);
    return p?send(r,product(p,base,(previewProducts??[]).filter(item=>item.slug!==p.slug && item.category_name?.toLowerCase().replaceAll('-',' ')===p.category_name?.toLowerCase().replaceAll('-',' ')).slice(0,4),q.query.cep)):notFound(r);
  });
  router.use((error, _req, res, next)=>{
    if(res.headersSent) return next(error);
    console.error('Catálogo indisponível.', /^[A-Z0-9_]{1,40}$/.test(error.code??'')?error.code:'SEM_CODIGO');
    return send(res, layout('Catálogo indisponível',`<section class="wrap block">${empty('Catálogo temporariamente indisponível', 'Tente novamente mais tarde.')}</section>`),503);
  });
  return router;
}

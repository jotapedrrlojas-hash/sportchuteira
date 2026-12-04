import express from 'express';
import { readFileSync } from 'node:fs';
import { catalogRepository, maxPage, pageSize, parseCatalogQuery, slugPattern } from './catalog-data.mjs';

const css = readFileSync(new URL('./assets/store.css', import.meta.url), 'utf8');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (cents) => money.format(Number(cents) / 100);
const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
})[c]);
const boot = '<svg viewBox="0 0 320 160" aria-hidden="true" fill="none"><path d="M38 123c22-6 42-18 54-37l26-45 47 14 27 38c18 16 48 23 76 22 16-1 25 6 26 18v6H31v-5c0-4 3-9 7-11Z" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><path d="M36 139l8 9m29-9 4 9m148-9-4 9m34-9-4 9m27-9-5 9M100 81l73 8m-62-26 54 10" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>';
const categories = [['campo','Campo','01'],['futsal','Futsal','02'],['society','Society','03'],['trava-mista','Trava mista','04']];
const siteName = 'Sports Chuteiras';
const route = (slug) => '/produto/' + encodeURIComponent(slug);
function layout(title, body, description = 'Chuteiras de campo, futsal, society e trava mista.') {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${esc(description)}"><title>${esc(title)} | ${siteName}</title><link rel="stylesheet" href="/assets/store.css"></head>
  <body><a class="skip" href="#conteudo">Ir para o conteúdo</a><header class="top"><div class="wrap head"><a class="logo" href="/" aria-label="Sports Chuteiras: início"><span class="mark">S<span>.</span></span><span>SPORTS <small>CHUTEIRAS</small></span></a><nav aria-label="Navegação principal"><a href="/">Início</a><a href="/catalogo">Catálogo</a></nav></div></header>
  <main id="conteudo" tabindex="-1">${body}</main>
  <footer class="foot"><div class="wrap"><b>SPORTS CHUTEIRAS</b><a href="/catalogo">Catálogo</a><a href="/admin/login">Acesso administrativo</a></div></footer></body></html>`;
}
const labelSort = [['relevancia','Relevância'],['recentes','Mais recentes'],['menor-preco','Menor preço'],['maior-preco','Maior preço'],['mais-vendidos','Mais vendidos']];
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
    const src = new URL(parts.map(encodeURIComponent).join('/'), base).href;
    return `<img src="${esc(src)}" alt="${esc(row.alt_text)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
  }
  return `<div class="placeholder">${boot}<span>Foto não disponível</span></div>`;
}
function cardColor(p) {
  if (Number.isInteger(p.color_count) && p.color_count > 1) return p.color_count + ' cores';
  // The local, in-memory preview fixture supplies its one approved color as `color`.
  const label = p.color_count === 1 ? p.color_label : p.color_count == null ? p.color : null;
  if (typeof label !== 'string' || !label.trim()) return '';
  const chars = Array.from(label.trim());
  return 'Cor: ' + (chars.length > 100 ? chars.slice(0, 99).join('') + '…' : chars.join(''));
}
function card(p, base) {
  const color = cardColor(p);
  return `<article class="card"><a href="${route(p.slug)}"><div class="card-media">${imageFor(p, base)}</div><div class="card-body"><p class="eyebrow">${esc([p.brand_name,p.category_name].filter(Boolean).join(' • '))}</p><h3>${esc(p.product_name)}</h3>${color ? `<p class="card-color">${esc(color)}</p>` : ''}<p class="price"><small>A partir de </small>${esc(brl(p.price))}</p><span class="chip">${p.available ? 'Disponível' : 'Sem estoque'}</span>${p.has_sale ? ' <span class="chip promo">Oferta</span>' : ''}</div></a></article>`;
}
const empty = (heading, detail) => `<div class="empty"><h2>${heading}</h2><p>${detail}</p></div>`;
function home(data, base) {
  const cards = data.products.slice(0, 4);
  return layout('Chuteiras para cada jogo', `<section class="hero"><div class="wrap hero-inner"><div><p class="kicker">FUTEBOL • COLEÇÃO DA LOJA</p><h1>SEU JOGO.<br><span>SEU CAMPO.</span></h1><p class="hero-lede">Encontre chuteiras de campo, futsal, society ou trava mista.</p><a class="button lime" href="/catalogo">Explorar catálogo <span aria-hidden="true">↗</span></a></div><div class="hero-art" aria-hidden="true"><div class="pitch"></div>${boot}</div></div></section>
  <section class="wrap block"><p class="kicker">ESCOLHA ONDE VOCÊ JOGA</p><h2>Compre por tipo de chuteira</h2><div class="categories">${categories.map(([key,title,n]) => `<a href="/catalogo?categoria=${key}"><span class="number">${n}</span><b>${title}</b><span aria-hidden="true">↗</span></a>`).join('')}</div></section>
  <section class="wrap block arrivals"><div class="section-head"><div><p class="kicker">CATÁLOGO</p><h2>Últimos lançamentos</h2></div><a href="/catalogo?ordem=recentes">Ver catálogo →</a></div>
  ${cards.length ? `<div class="grid">${cards.map(p=>card(p,base)).join('')}</div>` : empty('Nenhum produto publicado', 'Assim que os modelos forem cadastrados, eles aparecem aqui.')}</section>`);
}
const val = (n) => n == null ? '' : (n / 100).toFixed(2);
function filtersForm(f, meta) {
  const cats = new Map(categories.map(([key,name]) => [key,name]));
  meta.categories.forEach(x=>cats.set(x.slug,x.name));
  return `<form class="filters" action="/catalogo" method="get"><div class="controls">
  ${search(f.q)}
  <label>Tipo<select name="categoria">${opt([...cats],f.category,'Todos')}</select></label>
  <label>Marca<select name="marca">${opt(meta.brands.map(x=>[x.slug,x.name]),f.brand,'Todas')}</select></label>
  <label>Numeração<select name="numero">${opt(meta.sizes.map(x=>[x,x]),f.size,'Todas')}</select></label>
  <label>Tipo de piso<select name="campo">${opt(meta.pitches.map(x=>[x,x]),f.pitch,'Todos')}</select></label>
  <label>Preço mínimo (R$)<input name="min" value="${val(f.min)}" inputmode="decimal" placeholder="0,00" maxlength="10"></label>
  <label>Preço máximo (R$)<input name="max" value="${val(f.max)}" inputmode="decimal" placeholder="Sem limite" maxlength="10"></label>
  <label>Ordenar<select name="ordem">${opt(labelSort,f.order,'Padrão')}</select></label></div>
  <div class="filter-actions"><label><input type="checkbox" name="disponivel" value="1"${f.available?' checked':''}> Disponíveis</label><label><input type="checkbox" name="promocao" value="1"${f.sale?' checked':''}> Em oferta</label><button class="button">Aplicar filtros</button><a href="/catalogo">Limpar filtros</a></div></form>`;
}
function pageHref(f, p) {
  return '/catalogo?' + new URLSearchParams(Object.entries({
    q:f.q,categoria:f.category,marca:f.brand,numero:f.size,campo:f.pitch,min:val(f.min),max:val(f.max),
    disponivel:f.available?'1':'',promocao:f.sale?'1':'',ordem:f.order,pagina:String(p),
  }).filter(([,v])=>v)).toString();
}
function catalog(f, data, meta, base) {
  const totalPages = Math.min(maxPage, Math.ceil(data.total/pageSize));
  const invalidRange = f.min !== null && f.max !== null && f.min > f.max;
  return layout('Catálogo', `<section class="wrap block"><p class="kicker">SPORTS CHUTEIRAS</p><h1 class="page-title">Catálogo</h1>
   ${filtersForm(f,meta)}
   <p class="results">${data.total} ${data.total===1?'produto encontrado':'produtos encontrados'}</p>
   ${data.products.length ? `<div class="grid">${data.products.map(p=>card(p,base)).join('')}</div>` : invalidRange ? empty('Confira a faixa de preço','O valor mínimo não pode ser maior que o máximo.') : empty('Nenhum produto encontrado','Tente limpar os filtros ou buscar por outro termo.')}
   ${totalPages > 1 || f.page > 1 ? `<nav class="pagination" aria-label="Paginação">${f.page > 1 ? `<a href="${esc(pageHref(f,f.page-1))}">← Anterior</a>` : ''}<span>Página ${f.page}</span>${f.page < totalPages ? `<a href="${esc(pageHref(f,f.page+1))}">Próxima →</a>` : ''}</nav>` : ''}</section>`);
}
function product(p, base) {
  const variants = p.variants;
  const prices = variants.map(x=>x.sale ?? x.price);
  const gallery = p.images.filter(i=>base && i.storage_key);
  const specs = [['Piso',p.pitch],['Material',p.material],['Fabricação',p.manufacturing_details]].filter(([,v])=>v);
  const desc = p.description.trim();
  return layout(p.product_name, `<section class="wrap block"><a class="crumb" href="/catalogo">← Voltar ao catálogo</a><div class="product"><div class="gallery"><div class="primary-photo">${imageFor(gallery[0],base,true)}</div><div class="thumbs">${gallery.slice(1).map(i=>`<div>${imageFor(i,base)}</div>`).join('')}</div></div><div>
  <p class="kicker">${esc([p.brand_name,p.category_name].filter(Boolean).join(' • '))}</p><h1 class="page-title">${esc(p.product_name)}</h1>
  <p class="big-price">${prices.every(x=>x===prices[0])?'':'A partir de '}${esc(brl(Math.min(...prices)))}</p>
  ${desc ? `<p class="description">${esc(desc)}</p>` : ''}
  ${specs.length ? `<dl>${specs.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
  <h2>Numerações e cores</h2><div class="variants">${variants.map(v=>`<div><b>${esc(v.size)}</b> <span>${esc(v.color)}</span><span>${v.sale != null ? `<del>${esc(brl(v.price))}</del> ` : ''}${esc(brl(v.sale ?? v.price))}</span><span class="chip">${v.available?'Disponível':'Sem estoque'}</span></div>`).join('')}</div>
  <p class="notice">Compras online ainda não estão abertas.</p></div></div></section>`,desc.slice(0,155) || undefined);
}
export function createStorefront({ db, productMediaBaseUrl }) {
  const router = express.Router();
  const repo = catalogRepository(db);
  const base = mediaBase(productMediaBaseUrl);
  const send = (res, body, status=200) => res.status(status).set({
    'Cache-Control':'no-store',
    'Referrer-Policy':'same-origin',
    'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'" + (base ? ' ' + base.origin : '') + "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  }).type('html').send(body);
  const notFound = (res) => send(res, layout('Produto não encontrado', `<section class="wrap block">${empty('Produto não encontrado','Confira os modelos publicados no catálogo.')}<a href="/catalogo">Voltar ao catálogo →</a></section>`),404);
  router.get('/assets/store.css', (_,r)=>r.type('text/css').set('X-Content-Type-Options','nosniff').send(css));
  router.get('/', async (_,r)=>send(r,home(await repo.list(parseCatalogQuery({ordem:'recentes'})),base)));
  router.get('/catalogo', async (q,r)=>{
    const f=parseCatalogQuery(q.query);
    const [data, meta]=await Promise.all([repo.list(f),repo.facets()]);
    send(r,catalog(f,data,meta,base));
  });
  router.get('/produto/:slug', async (q,r)=>{
    const {slug}=q.params;
    if(slug.length>100 || !slugPattern.test(slug)) return notFound(r);
    const p=await repo.product(slug);
    return p?send(r,product(p,base)):notFound(r);
  });
  router.use((error, _req, res, next)=>{
    if(res.headersSent) return next(error);
    console.error('Catálogo indisponível.', /^[A-Z0-9_]{1,40}$/.test(error.code??'')?error.code:'SEM_CODIGO');
    return send(res, layout('Catálogo indisponível',`<section class="wrap block">${empty('Catálogo temporariamente indisponível', 'Tente novamente mais tarde.')}</section>`),503);
  });
  return router;
}

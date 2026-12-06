import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { catalogRepository, maxPage, pageSize, parseCatalogQuery, slugPattern } from './catalog-data.mjs';
import { colorsOf } from './cores-local.mjs';
import { previewEstimate } from './finalizacao-ceps.mjs';
import { site, needsConsent, hasAnalytics, rastrocode } from '../server/store-config.mjs';
import { registerStorePages, storePageSlugs } from '../server/store-pages.mjs';

const previewOrigin = 'http://localhost:3017';
import {
  brl, esc, icon, imageFor, mediaBase, pageLayout, productCard, emptyState,
  categoryGuide, categoryLink, route, benefitsStrip, siteHeader, siteFooter, categorySample, favicon, guideBody,
  inlineScriptHashes, brandStatement, trustGrid, withSeo, siteJsonLd, productJsonLd, robotsTxt, sitemapXml, staticSitemapPaths,
} from '../server/store-markup.mjs';

const express = createRequire(new URL('../server/storefront.mjs', import.meta.url))('express');
const css = readFileSync(new URL('../server/assets/store.css', import.meta.url), 'utf8');
const drawerScript = readFileSync(new URL('./cart-drawer.js', import.meta.url), 'utf8');
const storeJs = readFileSync(new URL('../server/assets/store.js', import.meta.url), 'utf8');
const trackerJs = readFileSync(new URL('../server/assets/rastro-widget.js', import.meta.url), 'utf8');

const featuredDefaults = ['campo-mercurial-scary-good', 'campo-adidas-f50', 'campo-mercurial-vini-jr', 'mista-mercurial-united-001'];
const heroCutout = '/assets/hero-cutout.webp';
const baseScripts = [...(needsConsent || hasAnalytics ? ['/assets/store.js'] : []), '/assets/cart-drawer.js'];
const slugify = (value) => String(value ?? '').toLowerCase().replaceAll(' ', '-');

const header = () => siteHeader({ cart: { href: '/carrinho', drawer: true }, preview: true });
const footer = () => siteFooter({ preview: true });
export { header, footer };

function homeLayout({ title, description, body, active = '', scripts = [], whatsappContext = '', analyticsEvent = null, jsonLd = null, image = null }) {
  return pageLayout({
    title, description, body, active, whatsappContext, analyticsEvent, jsonLd, image,
    preview: true,
    cart: { href: '/carrinho', drawer: true, count: '' },
    scripts: [...new Set([...baseScripts, ...scripts])],
  });
}

const surfaceNote = (slug) => categoryGuide.find(([key]) => key === slug)?.[2] ?? '';

function heroTitle(settings) {
  if (settings?.title && settings.title !== 'O FUTEBOL COMEÇA NOS SEUS PÉS.') {
    return `<h1 class="hero-custom">${esc(settings.title)}</h1>`;
  }
  return '<h1>O FUTEBOL<br>COMEÇA <span>NOS SEUS PÉS.</span></h1>';
}

function categoryCards(inventory, base) {
  return categoryGuide.map(([slug, name, detail]) => {
    const sample = inventory.find((p) => p.slug === categorySample[slug]) ?? inventory.find((p) => slugify(p.category_name) === slug);
    const count = inventory.filter((p) => slugify(p.category_name) === slug).length;
    return `<a class="cat" href="${categoryLink(slug)}">` +
      `<span class="cat-media">${sample ? imageFor(sample, base, { local: true, sizes: '(min-width: 900px) 22vw, 45vw' }) : `<span class="placeholder">${icon('field')}</span>`}</span>` +
      `<span class="cat-body"><span><b>${esc(name)}</b><small>${esc(detail)}${count ? ` · ${count} modelos` : ''}</small></span>${icon('arrow')}</span></a>`;
  }).join('');
}

function home(data, base, settings) {
  const inventory = data.products;
  const pick = (slug) => inventory.find((p) => p.slug === slug);
  const hero = pick(settings?.hero ?? featuredDefaults[0]) || inventory[0];
  const picks = settings
    ? settings.featured.map(pick).filter(Boolean)
    : [...new Set(featuredDefaults.map(pick).filter(Boolean).concat(inventory))].slice(0, 4);
  const heroPhoto = hero
    ? `<a class="hero-shot" href="${route(hero.slug)}" aria-label="Ver ${esc(hero.product_name)}">` +
      (hero.slug === 'campo-adidas-f50-laranja-azul'
        ? `<img src="${heroCutout}" width="1005" height="663" fetchpriority="high" alt="Adidas F50 laranja com listras azuis">`
        : imageFor(hero, base, { eager: true, local: true })) + '</a>' +
      `<p class="hero-tag"><small>Destaque · ${esc(hero.category_name)}</small><b>${esc(hero.product_name.replace('Nike Air Zoom ', ''))}</b></p>`
    : '';

  const heroCopy =
    '<p class="kicker">Futebol · Performance</p>' +
    heroTitle(settings) +
    `<p class="hero-lede">${esc(settings?.subtitle ?? 'Encontre a chuteira ideal para o seu jogo — campo, society, futsal ou trava mista.')}</p>` +
    `<div class="hero-actions"><a class="cta" href="/catalogo">${esc(settings?.cta ?? 'Encontre sua chuteira')} ${icon('arrow')}</a>` +
    '<a class="link" href="/guia">Como escolher a minha?</a></div>';

  return homeLayout({
    title: 'Chuteiras de campo, society, futsal e trava mista',
    description: 'Chuteiras para campo, society, futsal e trava mista. Numeração 32 ao 46 e disponibilidade real por tamanho.',
    jsonLd: siteJsonLd(previewOrigin),
    body:
      '<section class="hero"><div class="wrap hero-inner"><div class="hero-copy">' + heroCopy + '</div>' +
      '<div class="hero-media">' + heroPhoto + '</div></div></section>' +
      benefitsStrip([
        ['01', 'Escolha pelo piso', 'Campo, society, futsal ou trava mista'],
        ['02', 'Estoque por numeração', 'Tamanho esgotado aparece desativado'],
        ['03', 'Entrega acompanhada', `Prazo estimado de ${site.deliveryEstimate}`],
      ]) +
      '<section class="wrap section"><div class="sec-head"><div><p class="kicker">Encontre seu jogo</p><h2>Compre por tipo de chuteira</h2></div>' +
      '<a class="link" href="/catalogo">Ver catálogo</a></div>' +
      `<div class="categories">${categoryCards(inventory, base)}</div></section>` +
      '<section class="wrap section"><div class="sec-head"><div><p class="kicker">Seleção da loja</p><h2>Chuteiras em destaque</h2></div>' +
      '<a class="link" href="/catalogo">Ver todas</a></div>' +
      (picks.length
        ? `<div class="products">${picks.map((p, i) => productCard(p, base, { local: true, eager: i < 2 })).join('')}</div>`
        : emptyState('Nenhum produto publicado', 'Assim que os modelos forem revisados, eles aparecem aqui.')) +
      '</section>' +
      brandStatement() + trustGrid(),
    scripts: ['/assets/cart-drawer.js'],
  });
}

const labelSort = [['relevancia', 'Relevância'], ['recentes', 'Mais recentes'], ['menor-preco', 'Menor preço'], ['maior-preco', 'Maior preço']];
const opt = (items, selected, defaultText) =>
  `<option value="">${defaultText}</option>` + items.map(([v, t]) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(t)}</option>`).join('');

function filtersForm(f, meta) {
  const cats = new Map(categoryGuide.map(([key, name]) => [key, name]));
  meta.categories.forEach((x) => cats.set(x.slug, x.name));
  return `<form class="filters" action="/catalogo" method="get">
  <div class="controls">
    <label>Buscar <input type="search" name="q" maxlength="100" placeholder="Modelo, marca ou cor" value="${esc(f.q)}"></label>
    <label>Tipo<select name="categoria">${opt([...cats], f.category, 'Todos')}</select></label>
    <label>Marca<select name="marca">${opt(meta.brands.map((x) => [x.slug, x.name]), f.brand, 'Todas')}</select></label>
    <label>Cor<select name="cor">${opt((meta.colors ?? []).map((c) => [c, c]), f.color, 'Todas')}</select></label>
    <label>Numeração<select name="numero">${opt(meta.sizes.map((x) => [x, x]), f.size, 'Todas')}</select></label>
    ${meta.pitches.length ? `<label>Tipo de piso<select name="campo">${opt(meta.pitches.map((x) => [x, x]), f.pitch, 'Todos')}</select></label>` : ''}
    <label>Preço mínimo (R$)<input name="min" value="${f.min == null ? '' : (f.min / 100).toFixed(2)}" inputmode="decimal" placeholder="0,00" maxlength="10"></label>
    <label>Preço máximo (R$)<input name="max" value="${f.max == null ? '' : (f.max / 100).toFixed(2)}" inputmode="decimal" placeholder="Sem limite" maxlength="10"></label>
    <label>Ordenar<select name="ordem">${opt(labelSort, f.order, 'Relevância')}</select></label>
  </div>
  <div class="filter-actions">
    <label><input type="checkbox" name="disponivel" value="1"${f.available ? ' checked' : ''}> Disponíveis</label>
    <label><input type="checkbox" name="promocao" value="1"${f.sale ? ' checked' : ''}> Em oferta</label>
    <button class="button lime" type="submit">Aplicar filtros</button>
    <a href="/catalogo">Limpar</a>
  </div></form>`;
}

function pageHref(f, p) {
  return '/catalogo?' + new URLSearchParams(Object.entries({
    cor: f.color, q: f.q, categoria: f.category, marca: f.brand, numero: f.size, campo: f.pitch,
    min: f.min == null ? '' : (f.min / 100).toFixed(2),
    max: f.max == null ? '' : (f.max / 100).toFixed(2),
    disponivel: f.available ? '1' : '', promocao: f.sale ? '1' : '', ordem: f.order, pagina: String(p),
  }).filter(([, v]) => v)).toString();
}

function catalog(f, data, meta, base) {
  const totalPages = Math.min(maxPage, Math.ceil(data.total / pageSize));
  const invalidRange = f.min !== null && f.max !== null && f.min > f.max;
  const title = categoryGuide.find(([slug]) => slug === f.category)?.[1] || 'Todas as chuteiras';
  const removeFilter = (key) => pageHref({ ...f, [key]: null }, 1);
  const chips = [
    ['category', f.category], ['brand', f.brand], ['size', f.size], ['q', f.q],
    ['pitch', f.pitch], ['color', f.color], ['min', f.min], ['max', f.max],
  ].filter(([, value]) => value !== null && value !== '')
    .map(([key, value]) => `<a class="filter-chip" aria-label="Remover filtro ${esc(value)}" href="${esc(removeFilter(key))}">${esc(key === 'min' || key === 'max' ? 'R$ ' + (value / 100).toFixed(2) : value)} ×</a>`)
    .join('');

  return homeLayout({
    title: `${title} · Catálogo`,
    description: `Chuteiras ${title.toLowerCase()} com filtros por marca, numeração e preço.`,
    active: f.category,
    body: '<section class="wrap"><div class="catalog-top">' +
      '<nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span><span>Catálogo</span></nav>' +
      `<h1 class="page-title">${esc(title)}</h1>` +
      '<nav class="catalog-tabs" aria-label="Tipos de chuteira">' +
      [['', 'Todas'], ...categoryGuide.map(([slug, name]) => [slug, name])]
        .map(([slug, name]) => `<a href="${esc(pageHref({ ...f, category: slug }, 1))}"${f.category === slug ? ' aria-current="page"' : ''}>${esc(name)}</a>`).join('') +
      '</nav></div>' +
      '<div class="catalog-layout"><details class="filter-panel" open><summary>Filtros e ordenação</summary>' + filtersForm(f, meta) + '</details>' +
      `<div class="catalog-results">${chips}<p class="results">${data.total} ${data.total === 1 ? 'produto encontrado' : 'produtos encontrados'}</p>` +
      (data.products.length
        ? `<div class="grid">${data.products.map((p, i) => productCard(p, base, { local: true, eager: i < 4 })).join('')}</div>`
        : invalidRange
          ? emptyState('Confira a faixa de preço', 'O valor mínimo não pode ser maior que o máximo.')
          : emptyState('Nenhum produto encontrado', 'Tente limpar os filtros ou buscar por outro termo.')) +
      (totalPages > 1 || f.page > 1
        ? `<nav class="pagination" aria-label="Paginação">${f.page > 1 ? `<a href="${esc(pageHref(f, f.page - 1))}">← Anterior</a>` : ''}<span>Página ${f.page} de ${totalPages}</span>${f.page < totalPages ? `<a href="${esc(pageHref(f, f.page + 1))}">Próxima →</a>` : ''}</nav>`
        : '') +
      '</div></div></section>',
    scripts: ['/assets/cart-drawer.js'],
  });
}

function product(p, base, related = [], cep) {
  const variants = p.variants;
  const prices = variants.map((x) => x.sale ?? x.price);
  const available = prices.length ? Math.min(...prices) : null;
  const photos = p.images.filter((x) => x.storage_key);
  const gallery = photos.length > 1
    ? `<div class="gallery-track">${photos.map((photo, i) => `<div class="primary-photo" id="foto-${i + 1}">${imageFor(photo, base, { eager: i === 0, local: true })}</div>`).join('')}</div>` +
      `<nav class="gallery-nav" aria-label="Fotos do produto">${photos.map((photo, i) => `<a href="#foto-${i + 1}" aria-label="Ver foto ${i + 1}">${imageFor(photo, base, { local: true })}</a>`).join('')}</nav>`
    : `<div class="primary-photo">${imageFor(photos[0], base, { eager: true, local: true })}</div>`;
  const zoom = photos[0]?.storage_key && base
    ? `<a class="gallery-zoom" target="_blank" rel="noopener" href="${esc(new URL(encodeURIComponent(photos[0].storage_key), base).pathname)}">${icon('expand')} Ampliar foto</a>`
    : '';
  const category = categoryGuide.find(([, name]) => name.toLowerCase() === p.category_name?.toLowerCase());
  const back = category ? categoryLink(category[0]) : '/catalogo';
  const color = p.color ?? variants[0]?.color;
  const cover = photos[0]?.storage_key && base ? new URL(encodeURIComponent(photos[0].storage_key), previewOrigin + '/preview-media/').href : null;
  const buy = variants.length
    ? `<form class="buy-form" method="post" action="/carrinho/adicionar" data-track-add-to-cart data-track-payload="${esc(JSON.stringify({ content_ids: [p.slug], content_type: 'product', currency: 'BRL', value: available == null ? undefined : available / 100 }))}">
        <input type="hidden" name="slug" value="${esc(p.slug)}"><input type="hidden" name="qty" value="1">
        <fieldset id="tamanhos"><legend>Selecione o tamanho <span>BR · 32 ao 46</span></legend>
          <div class="size-grid">${p.variants.map((v) => `<label><input type="radio" name="size" required value="${esc(v.size)}"${v.available ? '' : ' disabled'}>${`<span>${esc(v.size)}</span>`}</label>`).join('')}</div>
        </fieldset>
        <a class="size-help" href="/guia#tamanhos">${icon('ruler')} Como escolher meu tamanho?</a>
        <button type="submit" class="button lime buy">Adicionar ao carrinho ${icon('bag')}</button>
        <p class="buy-note">${icon('shield')} Numerações sem estoque ficam desativadas.</p>
      </form>
      <div class="buybar"><span><small>Preço</small><b>${available == null ? '' : esc(brl(available))}</b></span><a class="button lime" href="#tamanhos">Escolher numeração</a></div>`
    : '<p class="notice">Sem estoque no momento.</p>';
  const description = p.description
    ? esc(p.description)
    : `Chuteira ${esc(p.category_name ?? '')}${category ? ` indicada para ${esc(category[2].toLowerCase())}` : ''}. Consulte a numeração disponível acima.`;

  return homeLayout({
    title: p.product_name,
    whatsappContext: `Olá! Tenho uma dúvida sobre o produto ${p.product_name}.`,
    image: cover,
    jsonLd: productJsonLd({ ...p, color }, { origin: previewOrigin, price: available, inStock: variants.some((v) => v.available), image: cover }),
    analyticsEvent: { name: 'view_item', payload: { content_ids: [p.slug], content_type: 'product', currency: 'BRL', value: available == null ? undefined : available / 100 } },
    description: `${p.product_name}${p.brand_name ? ' — ' + p.brand_name : ''}. ${p.category_name ?? ''} na SportsChuteiras.`,
    active: category?.[0] ?? '',
    body: '<section class="wrap pdp">' +
      `<nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span><a href="${back}">${esc(p.category_name || 'Catálogo')}</a><span>/</span><span>Produto</span></nav>` +
      '<div class="product"><div class="gallery">' + gallery + zoom + '</div>' +
      '<div class="product-info">' +
      `<p class="kicker">${esc([p.category_name, p.brand_name].filter(Boolean).join(' · '))}</p>` +
      `<h1 class="page-title">${esc(p.product_name)}</h1>` +
      (color ? `<p class="product-color">Cor: <strong>${esc(color)}</strong></p>` : '') +
      `<p class="big-price">${available == null ? '' : esc(brl(available))}</p>` +
      buy +
      `<form class="pdp-shipping" method="get" action="${route(p.slug)}#frete" id="frete">` +
      '<label for="quote-cep">Calcular entrega (CEP de teste)</label><div>' +
      '<input id="quote-cep" name="cep" maxlength="9" inputmode="numeric" pattern="[0-9]{5}-?[0-9]{3}" required placeholder="01001-000">' +
      '<button class="button" type="submit">Calcular</button></div></form>' +
      `<div class="shipping-note">${previewEstimate(cep)}</div>` +
      `<details open><summary>Sobre esta chuteira</summary><p class="description">${description}</p></details>` +
      '<details><summary>Entrega, pagamento e trocas</summary><p class="description">Prazo estimado de ${esc(site.deliveryEstimate)} após a confirmação do pagamento, conforme a região. As formas de pagamento aparecem na finalização da compra. Veja <a href="/entrega">Entrega e envio</a> e <a href="/trocas-e-devolucoes">Trocas e devoluções</a>.</p></details>' +
      '</div></div></section>' +
      (related.length
        ? '<section class="wrap section"><div class="sec-head"><div><p class="kicker">Mesma modalidade</p><h2>Você também pode gostar</h2></div></div>' +
          `<div class="products">${related.map((item) => productCard(item, base, { local: true })).join('')}</div></section>`
        : ''),
    scripts: ['/assets/cart-drawer.js'],
  });
}

function guide(inventory, base) {
  return homeLayout({
    title: 'Guia de chuteiras e tamanhos',
    description: 'Entenda a diferença entre campo, society, futsal e trava mista e saiba como medir o pé.',
    body: guideBody(categoryCards(inventory, base)),
    scripts: ['/assets/cart-drawer.js'],
  });
}

export function createStorefront({ db, productMediaBaseUrl, previewProducts, homeSettings }) {
  const router = express.Router();
  const repo = catalogRepository(db);
  const base = mediaBase(productMediaBaseUrl);
  const inventory = previewProducts ?? [];
  const getColors = () => [...new Set(inventory.flatMap((p) => colorsOf(p.color)))].sort();
  const getSuggestions = () => [...new Set(inventory.flatMap((p) => [p.product_name, p.brand_name, p.category_name]))];

  const send = async (res, html, status = 200) => {
    const body = withSeo(html, res.req, previewOrigin);
    const hashes = (await inlineScriptHashes(body)).join(' ');
    const trackerPage = body.includes('data-widget-src');
    const trackerOrigin = trackerPage ? new URL(rastrocode.widgetSrc ?? rastrocode.baseUrl).origin : null;
    res.status(status).set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; style-src 'self'${trackerPage ? " 'unsafe-inline'" : ''}; script-src 'self' ${hashes} ${trackerOrigin ?? ''}; connect-src 'self' ${trackerOrigin ?? ''}; img-src 'self'` +
        (base ? ' ' + base.origin : '') + (trackerOrigin ? ' ' + trackerOrigin : '') +
        (trackerOrigin ? '; frame-src ' + trackerOrigin + '; child-src ' + trackerOrigin : '') +
        "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    res.type('html').send(body);
  };
  const notFound = (res) => send(res, homeLayout({
    title: 'Produto não encontrado',
    description: 'Confira os modelos publicados no catálogo.',
    body: `<section class="wrap block">${emptyState('Produto não encontrado', 'Confira os modelos publicados no catálogo.')}<p><a class="button" href="/catalogo">Voltar ao catálogo</a></p></section>`,
  }), 404);

  router.get('/assets/favicon.svg', (_, r) => r.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(favicon));
  router.get('/assets/store.css', (_, r) => r.type('text/css').set('X-Content-Type-Options', 'nosniff').send(css));
  router.get('/assets/cart-drawer.js', (_, r) => r.type('application/javascript').set('X-Content-Type-Options', 'nosniff').send(drawerScript));
  router.get('/assets/hero-cutout.webp', (_, res) => res.sendFile(fileURLToPath(new URL('./hero-cutout.webp', import.meta.url))));
  router.get('/assets/store.js', (_, r) => r.type('application/javascript').send(storeJs));
  router.get('/assets/rastro-widget.js', (_, r) => r.type('application/javascript').send(trackerJs));
  registerStorePages(router, { send, layout: (options) => homeLayout(options) });
  // Ambiente local: nunca indexável.
  router.get('/robots.txt', (_, r) => r.type('text/plain').send(robotsTxt({ index: false })));
  router.get('/sitemap.xml', (_, r) => r.type('application/xml').send(sitemapXml(previewOrigin,
    [...staticSitemapPaths(storePageSlugs), ...inventory.map((p) => route(p.slug))])));
  router.get('/catalogo/sugestoes', (_, r) => r.json(getSuggestions()));
  router.get('/guia', (_, r) => send(r, guide(inventory, base)));
  router.get('/', async (_, r) => send(r, home(previewProducts ? { products: previewProducts } : await repo.list(parseCatalogQuery({})), base, homeSettings?.())));
  router.get('/catalogo', async (q, r) => {
    const f = { ...parseCatalogQuery(q.query), color: typeof q.query.cor === 'string' ? q.query.cor.slice(0, 64) : '' };
    const selectedRepo = f.color ? catalogRepository({ query: (sql, args) => db.query(sql, args, f.color) }) : repo;
    const [data, meta] = await Promise.all([selectedRepo.list(f), repo.facets()]);
    send(r, catalog(f, data, { ...meta, colors: getColors() }, base));
  });
  router.get('/produto/:slug', async (q, r) => {
    const { slug } = q.params;
    if (slug.length > 100 || !slugPattern.test(slug)) return notFound(r);
    const p = await repo.product(slug);
    return p
      ? send(r, product(p, base,
        (previewProducts ?? []).filter((item) => item.slug !== p.slug &&
          item.category_name?.toLowerCase().replaceAll('-', ' ') === p.category_name?.toLowerCase().replaceAll('-', ' ')).slice(0, 4),
        q.query.cep))
      : notFound(r);
  });
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    console.error('Catálogo indisponível.', /^[A-Z0-9_]{1,40}$/.test(error.code ?? '') ? error.code : 'SEM_CODIGO');
    return send(res, homeLayout({
      title: 'Catálogo indisponível',
      description: 'Tente novamente em instantes.',
      body: `<section class="wrap block">${emptyState('Catálogo temporariamente indisponível', 'Tente novamente mais tarde.')}</section>`,
    }), 503);
  });
  return router;
}

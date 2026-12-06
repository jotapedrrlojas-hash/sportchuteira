import express from 'express';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { catalogRepository, maxPage, pageSize, parseCatalogQuery, slugPattern } from './catalog-data.mjs';
import {
  brl, esc, icon, imageFor, mediaBase, pageLayout, productCard, emptyState, favicon, guideBody,
  categoryGuide, categoryLink, route, benefitsStrip, categorySample, inlineScriptHashes, brandStatement, trustGrid, withSeo, siteJsonLd, productJsonLd, robotsTxt, sitemapXml, staticSitemapPaths,
} from './store-markup.mjs';
import { shippingOptions, site, needsConsent, hasAnalytics, analytics, rastrocode, whatsappLink, publicOrigin } from './store-config.mjs';
import { registerStorePages, storePageSlugs } from './store-pages.mjs';
import { cartItemCount } from './loja-checkout.mjs';
import { createPublicTracking } from './rastreio-publico.mjs';
import { createImageProxy } from './imagens.mjs';

const css = readFileSync(new URL('./assets/store.css', import.meta.url), 'utf8');
const storeJs = readFileSync(new URL('./assets/store.js', import.meta.url), 'utf8');
const uiJs = readFileSync(new URL('./assets/ui.js', import.meta.url), 'utf8');
// Versão de cada arquivo estático: muda quando o arquivo muda, então o cache do navegador nunca serve versão velha.
const assetVersion = Object.fromEntries([['store.css', css], ['store.js', storeJs], ['ui.js', uiJs]]
  .map(([name, body]) => [name, createHash('sha256').update(body).digest('hex').slice(0, 10)]));
const versioned = (html) => html.replace(/(["'])\/assets\/(store\.css|store\.js|ui\.js)\1/g,
  (_, q, name) => `${q}/assets/${name}?v=${assetVersion[name]}${q}`);

const baseScripts = [...((needsConsent || hasAnalytics) ? ['/assets/store.js'] : []), '/assets/ui.js'];
const layout = ({ scripts = [], cart = null, ...options }) => pageLayout({ scripts: [...baseScripts, ...scripts], ...options, cart, preview: false });

/** Origens externas liberadas na CSP apenas quando configuradas. */
const analyticsOrigins = [
  analytics.ga4 ? 'https://www.googletagmanager.com https://www.google-analytics.com' : '',
  analytics.metaPixel ? 'https://connect.facebook.net https://www.facebook.com' : '',
  analytics.tiktokPixel ? 'https://analytics.tiktok.com' : '',
].filter(Boolean).join(' ');

const labelSort = [['relevancia', 'Relevância'], ['recentes', 'Mais recentes'], ['menor-preco', 'Menor preço'], ['maior-preco', 'Maior preço'], ['mais-vendidos', 'Mais vendidos']];
const opt = (items, selected, defaultText) => `<option value="">${defaultText}</option>` + items.map(([v, t]) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(t)}</option>`).join('');
const val = (n) => n == null ? '' : (n / 100).toFixed(2);
const slugify = (value) => String(value ?? '').toLowerCase().replaceAll(' ', '-');

function filtersForm(f, meta) {
  const cats = new Map(categoryGuide.map(([key, name]) => [key, name]));
  meta.categories.forEach((x) => cats.set(x.slug, x.name));
  return `<form class="filters" action="/catalogo" method="get"><div class="controls">
  <label>Buscar <input type="search" name="q" maxlength="100" placeholder="Modelo ou marca" value="${esc(f.q)}"></label>
  <label>Tipo<select name="categoria">${opt([...cats], f.category, 'Todos')}</select></label>
  <label>Marca<select name="marca">${opt(meta.brands.map((x) => [x.slug, x.name]), f.brand, 'Todas')}</select></label>
  <label>Numeração<select name="numero">${opt(meta.sizes.map((x) => [x, x]), f.size, 'Todas')}</select></label>
  ${meta.pitches.length ? `<label>Tipo de piso<select name="campo">${opt(meta.pitches.map((x) => [x, x]), f.pitch, 'Todos')}</select></label>` : ''}
  <label>Preço mínimo (R$)<input name="min" value="${val(f.min)}" inputmode="decimal" placeholder="0,00" maxlength="10"></label>
  <label>Preço máximo (R$)<input name="max" value="${val(f.max)}" inputmode="decimal" placeholder="Sem limite" maxlength="10"></label>
  <label>Ordenar<select name="ordem">${opt(labelSort, f.order, 'Relevância')}</select></label></div>
  <div class="filter-actions"><label><input type="checkbox" name="disponivel" value="1"${f.available ? ' checked' : ''}> Disponíveis</label><label><input type="checkbox" name="promocao" value="1"${f.sale ? ' checked' : ''}> Em oferta</label><button class="button lime">Aplicar filtros</button><a href="/catalogo">Limpar</a></div></form>`;
}

function pageHref(f, p) {
  return '/catalogo?' + new URLSearchParams(Object.entries({
    q: f.q, categoria: f.category, marca: f.brand, numero: f.size, campo: f.pitch, min: val(f.min), max: val(f.max),
    disponivel: f.available ? '1' : '', promocao: f.sale ? '1' : '', ordem: f.order, pagina: String(p),
  }).filter(([, v]) => v)).toString();
}

function categoryCards(products, base) {
  return categoryGuide.map(([slug, name, detail]) => {
    const sample = products.find((p) => p.slug === categorySample[slug]) ?? products.find((p) => slugify(p.category_name) === slug);
    return `<a class="cat" href="${categoryLink(slug)}">` +
      `<span class="cat-media">${sample ? imageFor(sample, base, { sizes: '(min-width: 900px) 22vw, 45vw' }) : `<span class="placeholder">${icon('field')}</span>`}</span>` +
      `<span class="cat-body"><span><b>${esc(name)}</b><small>${esc(detail)}</small></span>${icon('arrow')}</span></a>`;
  }).join('');
}

function home(data, base, picks = data.products, ui = {}) {
  const cards = data.products.slice(0, 4);
  const hero = cards[0];
  return layout({ cart: ui.cart,
    title: 'Chuteiras de campo, society, futsal e trava mista',
    description: `${site.slogan} Chuteiras de campo, society, futsal e trava mista com numeração do 32 ao 46.`,
    jsonLd: siteJsonLd(publicOrigin),
    whatsappContext: 'Olá! Vim pelo site da SportsChuteiras e gostaria de tirar uma dúvida.',
    body:
      '<section class="hero"><div class="wrap hero-inner"><div class="hero-copy">' +
      '<p class="kicker">Futebol · Performance</p><h1>O FUTEBOL<br>COMEÇA <span>NOS SEUS PÉS.</span></h1>' +
      '<p class="hero-lede">Encontre a chuteira ideal para o seu jogo — campo, society, futsal ou trava mista.</p>' +
      `<div class="hero-actions"><a class="cta" href="/catalogo">Encontre sua chuteira ${icon('arrow')}</a>` +
      '<a class="link" href="/guia">Como escolher a minha?</a></div>' +
      '</div><div class="hero-media">' +
      (hero ? `<a class="hero-shot" href="${route(hero.slug)}" aria-label="Ver ${esc(hero.product_name)}">${imageFor(hero, base, { eager: true, sizes: '(min-width: 900px) 45vw, 100vw' })}</a>` : '') +
      `<p class="hero-tag"><small>${hero ? 'Destaque · ' + esc(hero.category_name) : 'Catálogo publicado'}</small><b>${hero ? esc(hero.product_name) : 'Campo · Society · Futsal · Trava mista'}</b></p></div></div></section>` +
      benefitsStrip([
        ['01', 'Escolha pelo piso', 'Campo, society, futsal ou trava mista'],
        ['02', 'Estoque por numeração', 'Tamanho esgotado aparece desativado'],
        ['03', 'Entrega acompanhada', `Prazo estimado de ${site.deliveryEstimate}`],
      ]) +
      '<section class="wrap section"><div class="sec-head"><div><p class="kicker">Encontre seu jogo</p><h2>Compre por tipo de chuteira</h2></div>' +
      '<a class="link" href="/catalogo">Ver catálogo</a></div>' +
      `<div class="categories">${categoryCards(picks, base)}</div></section>` +
      '<section class="wrap section"><div class="sec-head"><div><p class="kicker">Seleção da loja</p><h2>Chuteiras em destaque</h2></div>' +
      '<a class="link" href="/catalogo?ordem=recentes">Ver todas</a></div>' +
      (cards.length
        ? `<div class="products">${cards.map((p) => productCard(p, base)).join('')}</div>`
        : emptyState('Nenhum produto publicado', 'Assim que os modelos forem cadastrados, eles aparecem aqui.')) +
      '</section>' +
      brandStatement() + trustGrid(),
  });
}

function catalog(f, data, meta, base, ui = {}) {
  const totalPages = Math.min(maxPage, Math.ceil(data.total / pageSize));
  const invalidRange = f.min !== null && f.max !== null && f.min > f.max;
  const title = f.category ? (categoryGuide.find(([slug]) => slug === f.category)?.[1] ?? 'Catálogo') : 'Todas as chuteiras';
  return layout({ cart: ui.cart,
    title: f.category ? `Chuteiras de ${title.toLowerCase()}` : 'Catálogo de chuteiras',
    description: `Chuteiras ${f.category ? title.toLowerCase() : 'de campo, society, futsal e trava mista'} com filtros por marca, numeração e preço.`,
    active: f.category,
    body: '<section class="wrap"><div class="catalog-top">' +
      '<nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span><span>Catálogo</span></nav>' +
      `<h1 class="page-title">${esc(title)}</h1>` +
      '<nav class="catalog-tabs" aria-label="Tipos de chuteira">' +
      [['', 'Todas'], ...categoryGuide.map(([slug, name]) => [slug, name])]
        .map(([slug, name]) => `<a href="${esc(pageHref({ ...f, category: slug }, 1))}"${f.category === slug ? ' aria-current="page"' : ''}>${esc(name)}</a>`).join('') +
      '</nav></div>' +
      `<div class="catalog-layout"><details class="filter-panel" open data-collapse-mobile data-active-filters="${f.q || f.brand || f.size || f.pitch || f.min != null || f.max != null || f.available || f.sale ? 1 : 0}"><summary>` + 'Filtros e ordenação</summary>' + filtersForm(f, meta) + '</details>' +
      `<div class="catalog-results"><p class="results">${data.total} ${data.total === 1 ? 'produto encontrado' : 'produtos encontrados'}</p>` +
      (data.products.length
        ? `<div class="grid">${data.products.map((p) => productCard(p, base)).join('')}</div>`
        : invalidRange
          ? emptyState('Confira a faixa de preço', 'O valor mínimo não pode ser maior que o máximo.')
          : emptyState('Nenhum produto encontrado', 'Tente limpar os filtros ou buscar por outro termo.')) +
      (totalPages > 1 || f.page > 1
        ? `<nav class="pagination" aria-label="Paginação">${f.page > 1 ? `<a href="${esc(pageHref(f, f.page - 1))}">← Anterior</a>` : ''}<span>Página ${f.page} de ${totalPages}</span>${f.page < totalPages ? `<a href="${esc(pageHref(f, f.page + 1))}">Próxima →</a>` : ''}</nav>`
        : '') +
      '</div></div></section>',
  });
}

/** Caixa de compra: botões de numeração (esgotadas aparecem desativadas), quantidade, carrinho ou compra direta.
 * O preço exibido é só informativo: o servidor recalcula tudo no carrinho e na finalização. */
function buyForm(p, variants, ui) {
  const options = variants.filter((v) => v.available);
  if (!options.length) return '<p class="notice">Sem numerações disponíveis no momento.</p>';
  const manyColors = new Set(variants.map((v) => v.color)).size > 1;
  const payload = { content_ids: [p.slug], content_type: 'product', currency: 'BRL', value: (options[0].sale ?? options[0].price) / 100 };
  const only = options.length === 1 ? options[0] : null;
  return '<form class="buy-box" method="post" action="/carrinho/adicionar" data-track-add-to-cart data-track-payload="' + esc(JSON.stringify(payload)) + '">' +
    `<input type="hidden" name="slug" value="${esc(p.slug)}">` +
    (ui.sizeError ? '<p class="notice notice--error" role="alert">Escolha uma numeração disponível.</p>' : '') +
    '<fieldset class="size-picker"><legend>Numeração <a class="link" href="/guia#tamanhos">Guia de tamanhos</a></legend><div class="size-options">' +
    variants.map((v) => {
      const cents = v.sale ?? v.price;
      const label = esc(v.size) + (manyColors ? `<small>${esc(v.color)}</small>` : '');
      return `<label class="size-option${v.available ? '' : ' is-out'}"><input type="radio" name="variante" value="${esc(v.size + '|' + v.color)}"` +
        (v.available ? ` data-cents="${cents}"${v === options[0] ? ' required' : ''}${only === v ? ' checked' : ''}` : ' disabled') +
        `><span>${label}</span>${v.available ? '' : '<span class="sr-only"> (sem estoque)</span>'}</label>`;
    }).join('') + '</div>' +
    `<p class="muted size-price" data-size-price aria-live="polite">${only ? 'Numeração ' + esc(only.size) + ': ' + esc(brl(only.sale ?? only.price)) : 'Escolha a numeração.'}</p></fieldset>` +
    '<label class="qty-field">Quantidade<input type="number" name="quantidade" min="1" max="10" value="1" inputmode="numeric"></label>' +
    '<div class="buy-actions"><button class="button button--primary" name="destino" value="finalizar">Comprar agora</button>' +
    '<button class="button button--ghost" name="destino" value="carrinho">Adicionar ao carrinho</button></div>' +
    '<p class="muted">Pagamento via Pix. ' + shippingOptions.map((o) => `${esc(o.name)}: entrega em até ${o.days} dias${o.cents ? ' (' + esc(brl(o.cents)) + ')' : ''}`).join(' · ') + ', após a confirmação do pagamento.</p></form>';
}

function product(p, base, ui = {}, related = []) {
  const variants = p.variants;
  const prices = variants.map((x) => x.sale ?? x.price);
  const lowest = prices.length ? Math.min(...prices) : null;
  const availableSizes = variants.filter((v) => v.available).map((v) => v.size);
  const soldOut = variants.filter((v) => !v.available).map((v) => v.size);
  const gallery = p.images.filter((i) => base && i.storage_key);
  const specs = [['Piso', p.pitch], ['Material', p.material], ['Fabricação', p.manufacturing_details]].filter(([, v]) => v);
  const desc = p.description?.trim() ?? '';
  const category = categoryGuide.find(([, name]) => name.toLowerCase() === p.category_name?.toLowerCase());
  const cover = gallery[0] && base ? new URL(gallery[0].storage_key.split('/').map(encodeURIComponent).join('/'), base).href : null;
  return layout({ cart: ui.cart,
    title: p.product_name,
    description: desc.slice(0, 155) || `${p.product_name} — ${p.category_name ?? 'chuteira'} na SportsChuteiras.`,
    active: category?.[0] ?? '',
    whatsappContext: `Olá! Tenho uma dúvida sobre o produto ${p.product_name}.`,
    analyticsEvent: { name: 'view_item', payload: { content_ids: [p.slug], content_type: 'product', currency: 'BRL', value: lowest == null ? undefined : lowest / 100 } },
    image: cover,
    jsonLd: productJsonLd(p, { origin: publicOrigin, price: lowest, inStock: availableSizes.length > 0, image: cover }),
    body: '<section class="wrap pdp">' +
      `<nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span><a href="${category ? categoryLink(category[0]) : '/catalogo'}">${esc(p.category_name || 'Catálogo')}</a><span>/</span><span>Produto</span></nav>` +
      '<div class="product"><div class="gallery">' +
      `<div class="primary-photo">${imageFor(gallery[0], base, { eager: true, sizes: '(min-width: 900px) 50vw, 100vw' })}</div>` +
      (gallery.length > 1 ? `<nav class="gallery-nav" aria-label="Fotos do produto">${gallery.slice(1).map((photo) => `<span>${imageFor(photo, base, { sizes: '(min-width: 900px) 25vw, 50vw' })}</span>`).join('')}</nav>` : '') +
      '</div><div class="product-info">' +
      `<p class="kicker">${esc([p.brand_name, p.category_name].filter(Boolean).join(' · '))}</p><h1 class="page-title">${esc(p.product_name)}</h1>` +
      `<p class="big-price">${lowest == null ? '' : (prices.every((x) => x === prices[0]) ? '' : '<small>A partir de </small>') + esc(brl(lowest))}</p>` +
      (ui.buy && availableSizes.length ? '' : `<p class="product-color">${availableSizes.length ? `Numerações disponíveis: <strong>${esc(availableSizes.join(', '))}</strong>` : 'Sem estoque no momento.'}</p>` +
      (soldOut.length ? `<p class="muted">Sem estoque: ${esc(soldOut.join(', '))}.</p>` : '')) +
      (ui.buy ? buyForm(p, variants, ui) : '<h2>Numerações e cores</h2>' +
      `<div class="variant-grid">${variants.map((v) =>
        `<div class="checkout-block"><strong>${esc(v.size)}</strong> <span class="muted">${esc(v.color)}</span><p class="price">${v.sale != null ? `<del>${esc(brl(v.price))}</del> ` : ''}${esc(brl(v.sale ?? v.price))}</p>` +
        `<span class="badge ${v.available ? 'badge--ok' : 'badge--out'}">${v.available ? 'Disponível' : 'Sem estoque'}</span></div>`).join('')}</div>`) +
      (desc ? `<details open><summary>Sobre esta chuteira</summary><p class="description">${esc(desc)}</p></details>` : '') +
      (specs.length ? `<details><summary>Características</summary><dl>${specs.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></details>` : '') +
      '<details><summary>Entrega e trocas</summary>' +
      `<p class="description">Prazo estimado de ${esc(site.deliveryEstimate)} após a confirmação do pagamento. Trocas e devoluções seguem a <a href="/trocas-e-devolucoes">política da loja</a> e o Código de Defesa do Consumidor.</p></details>` +
      (ui.buy ? '' : whatsappLink() ? `<p class="notice">A compra online deste modelo ainda não está disponível. <a href="${esc(whatsappLink(`Olá! Tenho interesse no produto ${p.product_name}.`))}" target="_blank" rel="noopener">Fale com o atendimento</a> para consultar.</p>` : '<p class="notice">A compra online deste modelo ainda não está disponível.</p>') +
      '</div></div></section>' +
      (related.length ? `<section class="wrap section related" aria-labelledby="related-title"><div class="sec-head"><div><p class="kicker">Mesma categoria</p><h2 id="related-title">Veja também</h2></div><a class="link" href="${category ? categoryLink(category[0]) : '/catalogo'}">Ver todos</a></div><div class="products">${related.map((r) => productCard(r, base)).join('')}</div></section>` : ''),
  });
}

export function createStorefront({ db, productMediaBaseUrl, checkout = null }) {
  const router = express.Router();
  const repo = catalogRepository(db);
  const base = mediaBase(productMediaBaseUrl);
  router.use(createImageProxy({ base }));
  // checkout: fábrica opcional (server/loja-checkout.mjs). Sem ela, a loja mostra só o catálogo.
  const ui = checkout ? { cart: { href: '/carrinho', count: '' }, buy: true } : {};
  const page = (options) => layout({ cart: ui.cart, ...options });

  async function send(res, html, status = 200) {
    let body = versioned(withSeo(html, res.req, publicOrigin));
    // Contador do carrinho no cabeçalho (o cookie do carrinho é HttpOnly; contamos no servidor).
    if (ui.cart) body = body.replace('data-cart-count></b>', `data-cart-count>${cartItemCount(res.req) || ''}</b>`);
    const hashes = (await inlineScriptHashes(body)).join(' ');
    const trackerPage = body.includes('data-widget-src');
    const trackerOrigin = trackerPage ? new URL(rastrocode.widgetSrc ?? rastrocode.baseUrl).origin : null;
    const scriptSrc = ["'self'", hashes, trackerOrigin].filter(Boolean).join(' ');
    // Atenção (auditoria 06/12/2026): o widget da Rastrocode GERA a linha do tempo no navegador
    // (horários pseudoaleatórios e eventos calculados por prazo), não mostra movimentações reais.
    // Não liberar contornos para ele funcionar; ver docs/AUDITORIA.md.
    const connectSrc = ["'self'", analyticsOrigins, trackerOrigin].filter(Boolean).join(' ');
    res.status(status).set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      // O widget da Rastrocode injeta estilos inline; só a página de rastreio abre
      // style-src para 'unsafe-inline'. Scripts continuam restritos à própria origem.
      'Content-Security-Policy': `default-src 'none'; style-src 'self'${trackerPage ? " 'unsafe-inline'" : ''}; script-src ${scriptSrc}; img-src 'self'` + (body.includes('src="data:image/png;base64,') ? ' data:' : '') +
        (base ? ' ' + base.origin : '') + (trackerOrigin ? ' ' + trackerOrigin : '') +
        (connectSrc ? '; connect-src ' + connectSrc : '') +
        (trackerOrigin ? '; frame-src ' + trackerOrigin + '; child-src ' + trackerOrigin : '') +
        "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; upgrade-insecure-requests",
    });
    res.type('html').send(body);
  }
  const notFound = (res) => send(res, page({
    title: 'Página não encontrada',
    description: 'Confira o endereço ou volte ao catálogo.',
    body: `<section class="wrap block">${emptyState('Página não encontrada', 'Confira o endereço ou volte ao catálogo.')}<p><a class="button" href="/catalogo">Ir para o catálogo</a></p></section>`,
  }), 404);

  const asset = (res, body, type) => res.type(type).set('Cache-Control', 'public, max-age=3600').send(body);
  router.get('/assets/store.css', (_, r) => asset(r, css, 'text/css'));
  router.get('/assets/store.js', (_, r) => asset(r, storeJs, 'application/javascript'));
  router.get('/assets/ui.js', (_, r) => asset(r, uiJs, 'application/javascript'));
  router.get('/assets/favicon.svg', (_, r) => r.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(favicon));

  registerStorePages(router, { send, layout: page });
  router.use(createPublicTracking({ db, render: (res, options, status) => send(res, page(options), status) }));

  router.get('/robots.txt', (_, r) => r.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robotsTxt({ origin: publicOrigin, index: Boolean(publicOrigin) })));
  router.get('/sitemap.xml', async (_, r, next) => {
    if (!publicOrigin) return r.sendStatus(404);
    try {
      const paths = staticSitemapPaths(storePageSlugs);
      for (let page = 1; page <= maxPage; page += 1) {
        const data = await repo.list(parseCatalogQuery({ pagina: String(page) }));
        paths.push(...data.products.map((p) => route(p.slug)));
        if (page * pageSize >= data.total) break;
      }
      r.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(sitemapXml(publicOrigin, paths));
    } catch (error) { next(error); }
  });

  router.get('/guia', async (_, r) => {
    const picks = await categoryPicks();
    send(r, page({
      title: 'Guia de chuteiras e tamanhos',
      description: 'Entenda a diferença entre campo, society, futsal e trava mista e saiba como medir o pé.',
      body: guideBody(categoryCards(picks, base)),
    }));
  });
  // Uma consulta por categoria: a vitrine "recentes" pode trazer só uma categoria e deixar as outras sem foto.
  const categoryPicks = async () => (await Promise.all(
    categoryGuide.map(([slug]) => repo.list(parseCatalogQuery({ categoria: slug }))),
  )).flatMap((d) => d.products);
  router.get('/', async (_, r) => {
    const [data, picks] = await Promise.all([repo.list(parseCatalogQuery({ ordem: 'recentes' })), categoryPicks()]);
    send(r, home(data, base, picks, ui));
  });
  router.get('/catalogo', async (q, r) => {
    const f = parseCatalogQuery(q.query);
    const [data, meta] = await Promise.all([repo.list(f), repo.facets()]);
    send(r, catalog(f, data, meta, base, ui));
  });
  router.get('/produto/:slug', async (q, r) => {
    const { slug } = q.params;
    if (slug.length > 100 || !slugPattern.test(slug)) return notFound(r);
    const p = await repo.product(slug);
    if (!p) return notFound(r);
    // Outros modelos reais da mesma categoria, com estoque (sem "mais vendidos" inventado).
    const related = p.category_slug
      ? (await repo.list(parseCatalogQuery({ categoria: p.category_slug, disponivel: '1', ordem: 'recentes' }))).products.filter((x) => x.slug !== p.slug).slice(0, 4)
      : [];
    return send(r, product(p, base, { ...ui, sizeError: q.query.erro === 'numeracao' }, related));
  });
  if (checkout) router.use(checkout({ render: (res, options, status) => send(res, page(options), status), thumb: (row) => imageFor(row, base, { sizes: '96px' }) }).router);
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    console.error('Catálogo indisponível.', /^[A-Z0-9_]{1,40}$/.test(error.code ?? '') ? error.code : 'SEM_CODIGO');
    return send(res, page({
      title: 'Catálogo indisponível',
      body: `<section class="wrap block">${emptyState('Catálogo temporariamente indisponível', 'Tente novamente mais tarde.')}</section>`,
    }), 503);
  });
  return router;
}

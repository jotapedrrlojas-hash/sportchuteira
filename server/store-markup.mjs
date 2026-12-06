/**
 * Componentes visuais compartilhados pela vitrine publicada (server/storefront.mjs),
 * pelas páginas institucionais e pela prévia com carrinho (previa/storefront-redesign.mjs).
 * Identidade: SportsChuteiras — carvão #111416, off-white #F5F5F2, verde-lima #C7F000.
 */
import { site, whatsappLink, needsConsent, hasAnalytics, analytics } from './store-config.mjs';
import { IMAGE_WIDTHS, imagePath } from './imagens.mjs';

const brlFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (cents) => brlFormat.format(Number(cents) / 100);
export const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);

export const siteName = site.name;
export const categoryGuide = [
  ['campo', 'Campo', 'Gramado natural'],
  ['society', 'Society', 'Grama sintética'],
  ['futsal', 'Futsal', 'Quadra'],
  ['trava-mista', 'Trava mista', 'Gramado macio'],
];
export const categorySample = {
  campo: 'campo-adidas-f50-laranja-azul',
  society: 'society-adidas-f50-turquesa-rosa',
  futsal: 'futsal-joma-branca-royal-lima',
  'trava-mista': 'trava-mista-adidas-f50-vermelha-dourada',
};
export const categoryLink = (slug) => '/catalogo?categoria=' + encodeURIComponent(slug);
export const route = (slug) => '/produto/' + encodeURIComponent(slug);

const paths = {
  search: '<circle cx="10.5" cy="10.5" r="6.6"/><path d="m15.6 15.6 4.4 4.4"/>',
  bag: '<path d="M5 8h14l1.1 12.5a1 1 0 0 1-1 1.1H4.9a1 1 0 0 1-1-1.1L5 8Z"/><path d="M9 10V6.5a3 3 0 0 1 6 0V10"/>',
  arrow: '<path d="M4.5 12h14m-5.5-5.5L18.5 12 13 17.5"/>',
  box: '<path d="m3.5 7.5 8.5-4 8.5 4v9l-8.5 4-8.5-4v-9Zm0 0 8.5 4 8.5-4M12 11.5v9"/>',
  ruler: '<path d="m3 15.5 12.5-12.5 5.5 5.5L8.5 21 3 15.5Zm5-4.5 2 2m.5-5.5 2 2m.5-5.5 2 2"/>',
  field: '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M12 5v14M2.5 9.5h4v5h-4m19-5h-4v5h4"/><circle cx="12" cy="12" r="2.6"/>',
  truck: '<path d="M2.5 7h10v9h-10zM12.5 10.5H17l3 3V16h-7.5"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
  shield: '<path d="M12 3l7 2.5v6c0 4.2-3 7.4-7 9.5-4-2.1-7-5.3-7-9.5v-6L12 3Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  tag: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7a1 1 0 0 1 .7.3l8 8a1 1 0 0 1 0 1.4l-7.3 7.3a1 1 0 0 1-1.4 0l-8-8a1 1 0 0 1-.3-.7Z"/><circle cx="8" cy="8" r="1.3"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  expand: '<path d="M9 3.5H3.5V9M15 20.5h5.5V15M3.5 3.5 10 10m10.5 10.5L14 14"/>',
  chat: '<path d="M20.5 11.5a8 8 0 0 1-8 8 8.6 8.6 0 0 1-3.5-.8L4 20l1.4-4.4A8 8 0 1 1 20.5 11.5Z"/><path d="M8.8 11.5h.01m3.2 0h.01m3.2 0h.01"/>',
};
export const icon = (name) => '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] ?? '') + '</svg>';

const boot = '<svg viewBox="0 0 320 160" aria-hidden="true" fill="none"><path d="M38 123c22-6 42-18 54-37l26-45 47 14 27 38c18 16 48 23 76 22 16-1 25 6 26 18v6H31v-5c0-4 3-9 7-11Z" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><path d="M36 139l8 9m29-9 4 9m148-9-4 9m34-9-4 9m27-9-5 9M100 81l73 8m-62-26 54 10" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>';

export const favicon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#111416"/><text x="32" y="45" font-family="Arial Black,Arial,sans-serif" font-size="34" font-weight="900" text-anchor="middle" fill="#C7F000">S</text><circle cx="45" cy="44" r="4" fill="#F5F5F2"/></svg>';

export function mediaBase(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw Error('PRODUCT_MEDIA_BASE_URL deve ser uma base HTTPS pública sem credenciais.');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

export function imageFor(row, base, { eager = false, local = false, sizes } = {}) {
  const key = row?.storage_key;
  const parts = typeof key === 'string' && key.length <= 512 ? key.split('/') : [];
  if (base && parts.length && parts.every((p) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(p))) {
    const loading = eager ? 'fetchpriority="high"' : 'loading="lazy"';
    if (local) {
      // Prévia local: foto direto da origem (sem a rota de redimensionamento).
      const url = new URL(parts.map(encodeURIComponent).join('/'), base);
      const src = url.hostname === '127.0.0.1' ? url.pathname : url.href;
      return `<img src="${esc(src)}" alt="${esc(row.alt_text)}"${sizes ? ` sizes="${esc(sizes)}"` : ''} ${loading} decoding="async">`;
    }
    // Loja: tamanhos reduzidos servidos por ela mesma (server/imagens.mjs), com cache de CDN.
    const file = parts.join('/');
    const srcset = IMAGE_WIDTHS.map((w) => `${imagePath(file, w)} ${w}w`).join(', ');
    return `<img src="${esc(imagePath(file, 720))}" srcset="${esc(srcset)}" sizes="${esc(sizes ?? '(min-width: 900px) 50vw, 100vw')}" alt="${esc(row.alt_text)}" ${loading} decoding="async">`;
  }
  return `<div class="placeholder">${boot}<span>Foto não disponível</span></div>`;
}

/** Bola estilizada da marca, desenhada em SVG (sem imagens externas). */
const ballMark = '<svg class="brand-ball" aria-hidden="true" viewBox="0 0 48 48" width="34" height="34">' +
  '<path d="M5 33c7 8 24 9 36 0" fill="none" stroke="#C7F000" stroke-width="3.4" stroke-linecap="round"/>' +
  '<circle cx="24" cy="22" r="15" fill="#F5F5F2"/>' +
  '<path d="M24 14.5l6.2 4.5-2.4 7.3h-7.6l-2.4-7.3z" fill="#111416"/>' +
  '<path d="M24 7v7.5m6.2 4.5 7.6-2.4m-10 9.7 4.6 6.4m-12.6-6.4-4.6 6.4m2.4-13.7-7.6-2.4" stroke="#111416" stroke-width="1.6" fill="none"/>' +
  '</svg>';

export const brandLockup = () =>
  '<a class="brand" href="/" aria-label="SportsChuteiras: página inicial">' + ballMark +
  '<span class="brand-text">Sports<em>Chuteiras</em></span></a>';

export function siteHeader({ q = '', cart = null, preview = false, active = '' } = {}) {
  const navItems = [['/', 'Início'], ...categoryGuide.map(([slug, name]) => [categoryLink(slug), name])];
  return `<header class="site-head">
  <div class="wrap head">
    ${brandLockup()}
    <nav class="nav" aria-label="Navegação principal">${navItems.map(([href, label]) =>
      `<a href="${esc(href)}"${active && href === categoryLink(active) ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('')}</nav>
    <form class="search" action="/catalogo" method="get" role="search">
      <label class="visually-hidden" for="busca">Buscar chuteiras</label>
      <input id="busca" name="q" type="search" maxlength="100" placeholder="Buscar chuteiras" value="${esc(q)}">
      <button type="submit" aria-label="Buscar">${icon('search')}</button>
    </form>
    <div class="head-actions"><a class="head-track" href="/rastrear-pedido" aria-label="Acompanhe seu pedido">${icon('box')}<span>Rastrear</span></a>
    ${cart ? `<a class="bag" href="${esc(cart.href ?? '/carrinho')}" aria-label="Abrir carrinho"${cart.drawer ? ' data-cart-trigger' : ''}>${icon('bag')}<span>Carrinho</span><b class="bag-count" data-cart-count>${cart.count ?? ''}</b></a>` : ''}</div>
  </div>
</header>`;
}

const whatsappButton = (context) => {
  const href = whatsappLink(context);
  if (!href) return '';
  return `<a class="whatsapp" href="${esc(href)}" target="_blank" rel="noopener" aria-label="Falar com o atendimento pelo WhatsApp">${icon('chat')}<span>Atendimento</span></a>`;
};

const consentBanner = () => needsConsent ? `<div class="consent" role="dialog" aria-modal="false" aria-labelledby="consent-title" data-consent hidden>
  <div class="consent-card">
    <div>
      <h2 id="consent-title">Sua privacidade</h2>
      <p>Usamos cookies essenciais para a loja funcionar e, com sua permissão, cookies de medição e publicidade. Você pode aceitar, recusar ou escolher por categoria. <a href="/cookies">Política de Cookies</a>.</p>
    </div>
    <div class="consent-actions">
      <button class="button button--quiet" type="button" data-consent-reject>Recusar</button>
      <button class="button button--quiet" type="button" data-consent-settings>Ajustar</button>
      <button class="button lime" type="button" data-consent-accept>Aceitar</button>
    </div>
  </div>
</div>
<dialog class="consent-dialog" data-consent-dialog aria-labelledby="consent-settings-title">
  <form method="dialog">
    <h2 id="consent-settings-title">Preferências de cookies</h2>
    <p>Essenciais são necessários e não podem ser desativados.</p>
    <label><input type="checkbox" checked disabled> Essenciais</label>
    <label><input type="checkbox" data-consent-category="analytics"> Medição de audiência</label>
    <label><input type="checkbox" data-consent-category="marketing"> Publicidade</label>
    <div class="consent-actions">
      <button class="button button--quiet" value="cancel">Cancelar</button>
      <button class="button lime" value="save" data-consent-save>Salvar preferências</button>
    </div>
  </form>
</dialog>` : '';

export function siteFooter({ preview = false, cart = true } = {}) {
  const help = [
    ['/contato', 'Contato e atendimento'],
    ['/faq', 'Perguntas frequentes'],
    ['/rastrear-pedido', 'Acompanhe seu pedido'],
    cart ? ['/carrinho', 'Meu carrinho'] : null,
  ].filter(Boolean);
  const policies = [
    ['/trocas-e-devolucoes', 'Trocas e devoluções'],
    ['/reembolso', 'Reembolso'],
    ['/entrega', 'Entrega e envio'],
    ['/privacidade', 'Política de Privacidade'],
    ['/cookies', 'Política de Cookies'],
    ['/termos', 'Termos de Uso'],
  ];
  return `<footer class="foot"><div class="wrap">
  <div class="footer-grid">
    <div class="footer-brand">
      ${brandLockup()}
      <p class="foot-slogan">${esc(site.slogan)}</p>
      <p>Chuteiras de campo, society, futsal e trava mista. Numeração 32 ao 46, estoque próprio e fornecedores nacionais.</p>
    </div>
    <nav aria-label="Institucional"><strong>Institucional</strong>
      <a href="/sobre">Sobre a SportsChuteiras</a>
      <a href="/termos">Termos de Uso</a>
      <a href="/privacidade">Privacidade</a>
      <a href="/cookies">Cookies</a>
    </nav>
    <nav aria-label="Atendimento"><strong>Atendimento</strong>
      ${help.map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join('')}
    </nav>
    <nav aria-label="Políticas da loja"><strong>Políticas</strong>
      ${policies.slice(0, 4).map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join('')}
    </nav>
    <div class="footer-info">
      <strong>Entrega e pagamento</strong>
      <p>Prazo estimado de ${esc(site.deliveryEstimate)} após a confirmação do pagamento. Formas de pagamento exibidas na finalização da compra.</p>
      <p><a href="/entrega">Entrega e envio</a> · <a href="/rastrear-pedido">Rastrear pedido</a></p>
      ${site.social.instagram || site.social.tiktok ? `<p class="social"><strong>Redes sociais</strong>${site.social.instagram ? `<a href="${esc(site.social.instagram)}" rel="noopener" target="_blank">Instagram</a>` : ''}${site.social.tiktok ? `<a href="${esc(site.social.tiktok)}" rel="noopener" target="_blank">TikTok</a>` : ''}</p>` : ''}
      ${preview ? '<details class="local-stats"><summary>Preferências de medição</summary><label><input type="checkbox" data-local-stats> Permitir contagem de navegação neste navegador</label><p>Guarda somente totais por ação neste dispositivo. Desmarque para apagar.</p></details>' : ''}
    </div>
  </div>
  <div class="footnote">
    <span>© ${new Date().getFullYear()} SportsChuteiras</span>
    <span>O futebol começa nos seus pés.</span>${preview ? '<span class="dev-flag" title="Visível apenas no ambiente local de desenvolvimento">Ambiente local · checkout simulado</span>' : ''}
    <span><a href="/cookies" data-cookie-preferences>Preferências de cookies</a></span>
  </div>
</div></footer>`;
}

const drawer = `<dialog id="cart-drawer" class="cart-drawer" aria-labelledby="drawer-title">
  <div class="drawer-head"><h2 id="drawer-title">Seu carrinho</h2><form method="dialog"><button class="button">Fechar</button></form></div>
  <p role="status"></p><div data-drawer-content></div></dialog>`;

export function pageLayout({ title, description = site.description, body, cart = null, preview = false, scripts = [], active = '', bodyClass = '', whatsappContext = '', cspHash = null, analyticsEvent = null, image = null, jsonLd = null }) {
  const scriptTags = scripts.map((src) => `<script defer src="${esc(src)}"></script>`).join('');
  return `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | ${site.name}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)} | ${site.name}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:site_name" content="${site.name}">
<meta property="og:locale" content="pt_BR">
${image ? `<meta property="og:image" content="${esc(image)}"><meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
<meta name="theme-color" content="#111416">
${hasAnalytics ? `<meta name="sports-analytics" content="ga4=${encodeURIComponent(analytics.ga4)}&meta=${encodeURIComponent(analytics.metaPixel)}&tiktok=${encodeURIComponent(analytics.tiktokPixel)}">` : ''}
${preview ? '<meta name="robots" content="noindex,nofollow">' : ''}
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/store.css"></head>
<body${bodyClass ? ` class="${esc(bodyClass)}"` : ''}${analyticsEvent ? ` data-analytics-event="${esc(analyticsEvent.name)}" data-analytics-payload="${esc(JSON.stringify(analyticsEvent.payload ?? {}))}"` : ''}><a class="skip" href="#conteudo">Ir para o conteúdo</a>
${siteHeader({ cart, preview, active })}
<main id="conteudo" tabindex="-1">${body}</main>
${siteFooter({ preview, cart: Boolean(cart) })}
${whatsappButton(whatsappContext)}
${cart?.drawer ? drawer : ''}
${consentBanner()}
${scriptTags}</body></html>`;
}

/** Um único formato de card para vitrine, catálogo e produtos relacionados. */
export function productCard(p, base, { local = false, eager = false, href = null } = {}) {
  const color = cardColor(p);
  const flags = p.has_sale
    ? '<div class="card-flags"><span class="badge badge--sale">Oferta</span></div>'
    : '';
  const out = p.available === false ? '<span class="badge badge--out card-out">Sem estoque</span>' : '';
  return `<article class="card"><a href="${esc(href ?? route(p.slug))}"><div class="card-media">` +
    imageFor(p, base, { eager, local, sizes: '(min-width: 900px) 22vw, 45vw' }) + flags + out +
    `</div><div class="card-body"><p class="eyebrow">${esc([p.category_name, p.brand_name].filter(Boolean).join(' · '))}</p>` +
    `<h3>${esc(p.product_name)}</h3>` +
    (color ? `<p class="card-color">${esc(color)}</p>` : '') +
    `<p class="price">${esc(brl(p.price))}</p>` +
    `<span class="card-cta">Ver detalhes ${icon('arrow')}</span></div></a></article>`;
}

export function cardColor(p) {
  if (Number.isInteger(p.color_count) && p.color_count > 1) return p.color_count + ' cores';
  // A prévia local fornece a única cor aprovada como `color`.
  const label = p.color_count === 1 ? p.color_label : p.color_count == null ? p.color : null;
  if (typeof label !== 'string' || !label.trim()) return '';
  const chars = Array.from(label.trim());
  return 'Cor: ' + (chars.length > 100 ? chars.slice(0, 99).join('') + '…' : chars.join(''));
}

export function guideBody(cards) {
  return '<section class="wrap block guide"><p class="kicker">Guia SportsChuteiras</p>' +
    '<h1 class="page-title">A chuteira certa pro seu jogo.</h1>' +
    '<p class="muted">Comece pelo piso. Depois, escolha a numeração.</p>' +
    `<div class="categories">${cards}</div>` +
    '<section id="tamanhos" class="guide-size"><h2>Como medir o pé</h2><ol>' +
    '<li>Com a meia que você usa pra jogar, apoie o calcanhar na parede e fique em pé sobre uma folha.</li>' +
    '<li>Marque a ponta do dedo mais comprido e meça da marca até a parede.</li>' +
    '<li>Repita no outro pé e use a maior medida. O ajuste varia por modelo: não use uma conversão genérica como garantia de tamanho.</li>' +
    '</ol><a class="button lime" href="/catalogo">Voltar às chuteiras ' + icon('arrow') + '</a></section></section>';
}

export const emptyState = (heading, detail) => `<div class="empty"><h2>${esc(heading)}</h2><p>${esc(detail)}</p></div>`;

export function benefitsStrip(items) {
  return `<div class="wrap"><div class="strip">${items.map(([n, title, detail]) =>
    `<div><b><em>${esc(n)}</em>${esc(title)}</b><span>${esc(detail)}</span></div>`).join('')}</div></div>`;
}

/** Hash CSP para JSON-LD inline (mantém a CSP sem 'unsafe-inline'). */
export async function inlineScriptHashes(html) {
  const matches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (!matches.length) return [];
  const { createHash } = await import('node:crypto');
  return matches.map(([, content]) => "'sha256-" + createHash('sha256').update(content, 'utf8').digest('base64') + "'");
}

/** Posicionamento da marca (home). */
export const brandStatement = () => `<section class="statement"><div class="wrap statement-inner">
  <div><p class="kicker">${esc(site.name)}</p>
  <h2>SEU JOGO.<br>SUA CHUTEIRA.<br><span>SEU ESTILO.</span></h2></div>
  <div><p>Cada partida exige o equipamento certo. Explore opções para campo, society, futsal e trava mista e encontre o modelo que combina com a sua maneira de jogar.</p>
  <a class="button lime" href="/guia">Como escolher a minha ${icon('arrow')}</a></div>
</div></section>`;

/** Benefícios reais e configurados — sem frete grátis, garantia extra ou prazos não confirmados. */
export function trustGrid() {
  const items = [
    ['truck', 'Entrega para todo o Brasil', `Prazo estimado de ${site.deliveryEstimate} após a confirmação do pagamento.`, '/entrega'],
    ['box', 'Pedido acompanhado', 'Consulte as atualizações da entrega na página de rastreio.', '/rastrear-pedido'],
    ['tag', 'Trocas e devoluções', 'Arrependimento em até 7 dias do recebimento, conforme o CDC.', '/trocas-e-devolucoes'],
    ['chat', 'Atendimento', `${site.support.hours}.`, '/contato'],
    ['shield', 'Compra segura', 'Preço e estoque conferidos no servidor; pagamento processado pelo provedor.', '/termos'],
  ];
  return `<section class="wrap section trust" aria-labelledby="trust-title"><h2 id="trust-title" class="visually-hidden">Como funciona a compra</h2><ul class="trust-grid">${items.map(([ic, title, text, href]) =>
    `<li><a href="${href}">${icon(ic)}<b>${esc(title)}</b><span>${esc(text)}</span></a></li>`).join('')}</ul></section>`;
}

/* ---------------------------------------------------------------- SEO */
const NL = String.fromCharCode(10);

/** Parâmetros que definem uma página própria do catálogo; os demais são filtros. */
const indexableParams = new Set(['categoria', 'pagina']);

/**
 * Acrescenta URL canônica, og:url/og:type e, em resultados filtrados, noindex.
 * `origin` vem de APP_ORIGIN; sem ele, nada é inserido.
 */
export function withSeo(html, req, origin) {
  if (!origin || !req || !html.includes('</head>')) return html;
  const url = new URL(req.originalUrl ?? req.url ?? '/', origin);
  const canonical = new URL(url.pathname, origin);
  let filtered = false;
  for (const [key, value] of url.searchParams) {
    if (indexableParams.has(key) && url.pathname === '/catalogo') canonical.searchParams.set(key, value);
    else filtered = true;
  }
  if (canonical.searchParams.get('pagina') === '1') canonical.searchParams.delete('pagina');
  const type = url.pathname.startsWith('/produto/') ? 'product' : 'website';
  const tags = `<link rel="canonical" href="${esc(canonical.href)}"><meta property="og:url" content="${esc(canonical.href)}"><meta property="og:type" content="${type}">` +
    (filtered && !html.includes('name="robots"') ? '<meta name="robots" content="noindex,follow">' : '');
  return html.replace('</head>', tags + '</head>');
}

/** Dados estruturados da loja (home). */
export const siteJsonLd = (origin) => origin ? {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'OnlineStore', name: site.name, slogan: site.slogan, url: new URL('/', origin).href },
    { '@type': 'WebSite', name: site.name, url: new URL('/', origin).href,
      potentialAction: { '@type': 'SearchAction', target: new URL('/catalogo', origin).href + '?q={search_term_string}', 'query-input': 'required name=search_term_string' } },
  ],
} : null;

/** Product + Offer usando apenas dados reais do cadastro (sem avaliações). */
export function productJsonLd(p, { origin, price, inStock, image }) {
  return {
    '@context': 'https://schema.org', '@type': 'Product', name: p.product_name, sku: p.slug,
    brand: p.brand_name ? { '@type': 'Brand', name: p.brand_name } : undefined,
    color: p.color || undefined,
    category: p.category_name || undefined,
    description: p.description?.trim() || undefined,
    image: image || undefined,
    offers: price == null ? undefined : {
      '@type': 'Offer', priceCurrency: 'BRL', price: (price / 100).toFixed(2),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: origin ? new URL(route(p.slug), origin).href : route(p.slug),
    },
  };
}

export function robotsTxt({ origin, index }) {
  if (!index) return 'User-agent: *' + NL + 'Disallow: /' + NL;
  return ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /carrinho', 'Disallow: /checkout', 'Disallow: /rastreio/',
    'Disallow: /catalogo/sugestoes', origin ? 'Sitemap: ' + new URL('/sitemap.xml', origin).href : ''].filter(Boolean).join(NL) + NL;
}

export function sitemapXml(origin, paths) {
  const xmlEsc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
  return '<?xml version="1.0" encoding="UTF-8"?>' + NL + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + NL +
    [...new Set(paths)].map((p) => `  <url><loc>${xmlEsc(new URL(p, origin).href)}</loc></url>`).join(NL) + NL + '</urlset>' + NL;
}

/** Lista de caminhos públicos e indexáveis. */
export const staticSitemapPaths = (pageSlugs) => ['/', '/catalogo', ...categoryGuide.map(([slug]) => categoryLink(slug)), '/guia', ...pageSlugs.map((s) => '/' + s)];

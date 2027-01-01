/** "Compre por craque": seção da página inicial e dados da página /craques/<slug>. Conteúdo em admin-web/craques.mjs. */
import { esc, icon, imageFor } from './store-markup.mjs';
import { IMAGE_WIDTHS, imagePath } from './imagens.mjs';
import { textoCraques, craqueLink, CTA_PADRAO } from '../admin-web/craques.mjs';

/** Produtos publicados de cada craque, na ordem do painel: Map(slug do craque → cards). Cada produto é achado pelo ID ou, sem ele, pelo identificador. */
export async function produtosDosCraques(db, players) {
  const todos = players.flatMap((p) => p.products);
  if (!todos.length) return new Map();
  const { rows } = await db.query(`SELECT DISTINCT ON (ci.product_id) ci.product_id::text AS id, ci.slug, i.storage_key, i.alt_text
    FROM sports.catalog_items ci LEFT JOIN sports.catalog_images i ON i.product_id = ci.product_id
    WHERE ci.product_id = ANY($1::uuid[]) OR ci.slug = ANY($2::text[]) ORDER BY ci.product_id, i.position`,
  [todos.map((p) => p.id).filter(Boolean), todos.map((p) => p.slug)]);
  const porId = new Map(rows.map((r) => [r.id, r])), porSlug = new Map(rows.map((r) => [r.slug, r]));
  return new Map(players.map((p) => [p.slug, [...new Set(p.products.map((x) => (x.id ? porId.get(x.id) : porSlug.get(x.slug))).filter(Boolean))]]));
}

/** Cards prontos para a home: só jogador ativo com destino de verdade (produto publicado ou link próprio). */
export const craquesVisiveis = (players, produtos) => players.filter((p) => p.active && (p.href || produtos.get(p.slug)?.length));

const SIZES = '(min-width: 1100px) 220px, (min-width: 700px) 30vw, 62vw';
function foto(p, base) {
  const principal = p.image_desktop || p.image_mobile;
  if (!base || !principal) return '';
  const srcset = (k) => IMAGE_WIDTHS.map((w) => `${imagePath(k, w)} ${w}w`).join(', ');
  return '<picture>' + (p.image_desktop && p.image_mobile ? `<source media="(max-width: 699px)" srcset="${esc(srcset(p.image_mobile))}" sizes="62vw">` : '') +
    `<img src="${esc(imagePath(principal, 480))}" srcset="${esc(srcset(principal))}" sizes="${SIZES}" width="480" height="640" alt="${esc(p.name)}" loading="lazy" decoding="async"></picture>`;
}

const cartao = (p, produtos, base, link) => {
  const img = foto(p, base), capa = produtos.get(p.slug)?.[0], n = produtos.get(p.slug)?.length ?? 0;
  // Sem foto do jogador: a chuteira da coleção num palco azul (nunca um espaço vazio).
  return `<a class="craque${img ? ' has-photo' : ''}" href="${esc(p.href || link(p.slug))}">` +
    `<span class="craque-media">${img || (capa && base ? imageFor({ ...capa, alt_text: '' }, base, { sizes: SIZES }) : '')}</span>` +
    `<span class="craque-body">${n && !p.href ? `<small>${n} ${n === 1 ? 'produto' : 'produtos'}</small>` : ''}<b>${esc(p.name)}</b><span class="craque-cta">${esc(p.cta || CTA_PADRAO)} ${icon('arrow', 16)}</span></span></a>`;
};
const tituloDe = (cfg) => { const t = textoCraques(cfg, 'title').split(' '); return `${esc(t.slice(0, -1).join(' '))} <span>${esc(t.at(-1))}</span>`; };

/** Colunas no computador (6, 5 ou 4): a que deixa a última linha mais cheia, sem card sozinho. */
const colunas = (n) => [6, 5, 4].reduce((a, c) => ((n % c || c) / c > (n % a || a) / a ? c : a));

/** Página /craques: todos os jogadores em grade (link do banner e do menu). Sem card, devolve '' (página não existe). */
export function craquesPagina(cfg, produtos, base) {
  const lista = craquesVisiveis(cfg?.players ?? [], produtos);
  if (!lista.length) return '';
  return '<section class="craques craques--pagina"><div class="wrap"><nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span><span>Compre por craque</span></nav>' +
    `<p class="kicker">${esc(textoCraques(cfg, 'kicker'))}</p><h1 class="display">${tituloDe(cfg)}</h1><p class="sec-lede">${esc(textoCraques(cfg, 'subtitle'))}</p>` +
    `<div class="craques-grade craques-grade--${colunas(lista.length)}">${lista.map((p) => cartao(p, produtos, base, craqueLink)).join('')}</div></div></section>`;
}

/** Seção editorial da home. link: endereço da página do craque (na prévia do painel, o da prévia). Sem card, não aparece. */
export function craquesSection(cfg, produtos, base, { link = craqueLink } = {}) {
  const lista = craquesVisiveis(cfg?.players ?? [], produtos);
  if (!lista.length) return '';
  return '<section class="craques" id="craques" aria-labelledby="craques-title"><div class="wrap">' +
    `<div class="sec-head"><div><p class="kicker">${esc(textoCraques(cfg, 'kicker'))}</p><h2 id="craques-title" class="display">${tituloDe(cfg)}</h2>` +
    `<p class="sec-lede">${esc(textoCraques(cfg, 'subtitle'))}</p></div></div>` +
    `<div class="rail" data-rail><button type="button" class="rail-btn rail-btn--prev" data-rail-step="-1" aria-label="Craques anteriores" hidden>${icon('back', 20)}</button><div class="craques-lista" data-rail-track>` +
    lista.map((p) => cartao(p, produtos, base, link)).join('') +
    `</div><button type="button" class="rail-btn rail-btn--next" data-rail-step="1" aria-label="Próximos craques" hidden>${icon('arrow', 20)}</button></div></div></section>`;
}

// "Compre por craque" (parte `craques` de sc_home): textos da seção e cards dos jogadores.
// Compartilhado pelo painel (admin-web/craques-pagina.js) e pela loja (server/craques.mjs, server/vitrine-data.mjs).
// A ordem e o liga/desliga da SEÇÃO ficam na Página inicial, junto com as outras seções; aqui fica só o conteúdo.

const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*){0,3}$/;
const imageKey = (v) => { const s = str(v, 200); return KEY.test(s) && !s.includes('..') ? s : ''; };
const href = (v) => { const s = str(v, 300); return /^\/(?!\/)[^\s<>"'\\]*$/.test(s) ? s : ''; };
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const LIMITE_CRAQUES = { jogadores: 24, produtos: 60 };
/** Textos da seção: chave → [rótulo, limite, padrão]. Vazio = padrão. */
export const CRAQUES_TEXTOS = {
  kicker: ['Texto pequeno (acima do título)', 60, 'Coleções por jogador'],
  title: ['Título', 80, 'COMPRE POR CRAQUE.'],
  subtitle: ['Subtítulo', 200, 'Escolha o jogador e veja a seleção de chuteiras.'],
};
export const CTA_PADRAO = 'Ver chuteiras';
/** Jogadores iniciais, sem foto e sem produto: o card só aparece na loja depois que tiver produto ou link. */
const INICIAIS = [['neymar', 'Neymar'], ['messi', 'Messi'], ['cristiano-ronaldo', 'Cristiano Ronaldo'], ['mbappe', 'Mbappé'], ['vini-jr', 'Vini Jr.'], ['lamine-yamal', 'Lamine Yamal']];
export const craquesIniciais = () => INICIAIS.map(([slug, name]) => ({ slug, name, active: true, cta: '', href: '', image_desktop: '', image_mobile: '', products: [] }));

/** "Vini Jr." → "vini-jr" (endereço da página do craque). */
export const slugCraque = (nome) => String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
/** Página com todos os craques: o link para banner, menu e anúncio. */
export const CRAQUES_LINK = '/craques';
export const craqueLink = (slug) => '/craques/' + encodeURIComponent(slug);

/** Valida o que veio do painel: links só internos, imagens do próprio Storage, produtos por ID (e identificador). Nunca lança. */
export function limparCraques(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const [k, [, max, padrao]] of Object.entries(CRAQUES_TEXTOS)) { const s = str(r[k], max); if (s && s !== padrao) out[k] = s; }
  if (r.menu === false) out.menu = false; // padrão: aparece em Coleções, no menu da loja
  const usados = new Set();
  out.players = (Array.isArray(r.players) ? r.players : craquesIniciais()).slice(0, LIMITE_CRAQUES.jogadores).map((p) => {
    const name = str(p?.name, 40), slug = SLUG.test(str(p?.slug, 60)) ? str(p.slug, 60) : slugCraque(name);
    const vistos = new Set();
    return { slug, name, active: p?.active !== false, cta: str(p?.cta, 32), href: href(p?.href), image_desktop: imageKey(p?.image_desktop), image_mobile: imageKey(p?.image_mobile),
      products: (Array.isArray(p?.products) ? p.products : []).map((x) => ({ ...(UUID.test(x?.id ?? '') ? { id: x.id.toLowerCase() } : {}), slug: str(x?.slug, 100) }))
        .filter((x) => SLUG.test(x.slug) && !vistos.has(x.slug) && vistos.add(x.slug)).slice(0, LIMITE_CRAQUES.produtos) };
  }).filter((p) => p.name && p.slug && !usados.has(p.slug) && usados.add(p.slug));
  return out;
}
export const textoCraques = (cfg, k) => (cfg && cfg[k]) || CRAQUES_TEXTOS[k][2];

// Como cada craque costuma aparecer no nome do produto (só para SUGERIR no painel; quem confirma é a pessoa).
const TERMOS = { 'cristiano-ronaldo': ['cristiano', 'cr7', 'ronaldo'], 'vini-jr': ['vini'], 'lamine-yamal': ['yamal', 'lamine'] };
/** Produtos publicados cujo nome ou identificador cita o jogador. base: lista de sc_base_produtos. */
export function sugerirProdutos(jogador, base) {
  const termos = TERMOS[jogador.slug] ?? [slugCraque(jogador.name).split('-')[0]].filter((t) => t.length > 2);
  const ja = new Set(jogador.products.map((p) => p.slug));
  return base.filter((p) => p.publicado && !ja.has(p.slug) && termos.some((t) => (slugCraque(p.nome) + '-' + p.slug).split('-').includes(t)));
}

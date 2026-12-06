// Estado compartilhado da página inicial (sc_home, migração 017): usado pelas telas Banners e Página inicial.
// Fluxo: tudo é salvo no RASCUNHO (com link de prévia de 2 h); a loja só muda ao PUBLICAR.
// A loja revalida tudo no servidor (server/vitrine-data.mjs → normalizeHome): links só internos, imagens seguras.
import { esc, icon, carregando, confirmar } from './ui.js';

// Mesma ordem de server/vitrine-data.mjs → HOME_SECTIONS. Seções vazias não aparecem na loja.
export const SECOES = [['beneficios', 'Barra de benefícios'], ['categorias', 'Compre por modalidade (categorias)'], ['destaques', 'Chuteiras em destaque (seleção da loja)'], ['premium', 'Chuteiras Premium (coleção)'], ['ofertas', 'Ofertas'], ['promocoes-especiais', 'Promoções especiais (brindes e descontos)'], ['mais-vendidos', 'Mais vendidos'], ['novidades', 'Novidades'], ['bolas-acessorios', 'Bolas e acessórios'], ['promo', 'Banners promocionais'], ['editorial', 'Para cada jogo, uma escolha'], ['avaliacoes', 'Avaliações de clientes'], ['confianca', 'Compra segura e políticas'], ['chamada', 'Chamada final para compra']];
export const CATS = [['campo', 'Campo'], ['society', 'Society'], ['futsal', 'Futsal'], ['trava-mista', 'Trava mista']];
export const LIMITE = { banners: 4, promo_banners: 2 };

const padrao = () => ({
  topbar: { active: true, text: 'Frete grátis para todo o Brasil · Pagamento via Pix', href: '/entrega' },
  banners: [{ active: true, name: 'Banner padrão', eyebrow: 'Coleção de campo, society e futsal', title: 'SEU PRÓXIMO JOGO COMEÇA AQUI.', subtitle: 'Encontre a chuteira ideal para seu estilo de jogo.', cta1: { label: 'Explorar chuteiras', href: '/catalogo' }, cta2: { label: 'Encontre seu modelo', href: '/guia' }, image_desktop: '', image_mobile: '', product_slug: '', text_visible: true, starts_at: '', ends_at: '' }],
  categories: CATS.map(([slug]) => ({ slug, active: true, image_key: '', product_slug: '' })),
  sections: SECOES.map(([id]) => ({ id, active: true })),
  featured: [], promo_banners: [],
});
export const novoBanner = () => ({ active: true, name: '', eyebrow: '', title: '', subtitle: '', cta1: { label: 'Ver chuteiras', href: '/catalogo' }, cta2: { label: '', href: '' }, image_desktop: '', image_mobile: '', product_slug: '', text_visible: true, starts_at: '', ends_at: '' });
export const novoPromo = () => ({ active: true, name: '', title: '', text: '', label: 'Ver produtos', href: '/catalogo?promocao=1', image_key: '', starts_at: '', ends_at: '' });

export function completar(c) {
  const d = padrao();
  c = c && typeof c === 'object' && Object.keys(c).length ? structuredClone(c) : d;
  c.topbar = { ...d.topbar, ...(c.topbar || {}) };
  c.banners = (Array.isArray(c.banners) && c.banners.length ? c.banners : d.banners).map((b) => ({ ...novoBanner(), ...b, cta1: { ...novoBanner().cta1, ...(b.cta1 || {}) }, cta2: { label: '', href: '', ...(b.cta2 || {}) } }));
  c.categories = CATS.map(([slug]) => ({ slug, active: true, image_key: '', product_slug: '', ...((c.categories || []).find((x) => x.slug === slug) || {}) }));
  const sec = (c.sections || []).filter((s) => SECOES.some(([id]) => id === s.id));
  // Seção nova entra logo depois da que a precede na ordem padrão (não no fim da página).
  SECOES.forEach(([id], i) => {
    if (sec.some((s) => s.id === id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = sec.findIndex((s) => s.id === SECOES[j][0]); if (k >= 0) { at = k + 1; break; } }
    sec.splice(at, 0, { id, active: true });
  });
  c.sections = sec;
  c.featured = Array.isArray(c.featured) ? c.featured : [];
  c.promo_banners = (Array.isArray(c.promo_banners) ? c.promo_banners : []).map((p) => ({ ...novoPromo(), ...p }));
  return c;
}

/** Carrega o estado e devolve um objeto com config (rascunho, se houver) e ações. */
export async function carregarHome(ctx) {
  const call = (acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_home', { acao, dados });
  const e = await call('obter');
  const pub = e.publicado && Object.keys(e.publicado).length ? e.publicado : null;
  const temRascunho = Boolean(e.rascunho && Object.keys(e.rascunho).length && JSON.stringify(e.rascunho) !== JSON.stringify(e.publicado));
  const h = {
    bruto: e, temRascunho, publicadoEm: e.publicado_em, previa: e.previa, revisao: e.revisao,
    config: completar(temRascunho ? e.rascunho : pub || e.rascunho),
    publicado: completar(pub),
    temPublicado: Boolean(pub),
    async salvar(config) {
      const r = await call('salvar_rascunho', { config, revisao: h.revisao });
      h.revisao = r.revisao; h.previa = r.previa; h.config = completar(config); h.temRascunho = true;
      return r;
    },
    async publicar() { const r = await call('publicar', { revisao: h.revisao }); h.revisao = r.revisao; h.temRascunho = false; h.publicadoEm = new Date().toISOString(); return r; },
    async descartar() { const r = await call('descartar', { revisao: h.revisao }); h.revisao = r.revisao; return r; },
    linkPrevia: () => (h.previa ? ctx.loja + '/previa-home/' + h.previa : ''),
  };
  return h;
}

/** Barra fixa de publicação (rascunho → prévia → publicar). */
export function barraPublicacao(h) {
  if (!h.temRascunho) return `<div class="publish-bar is-clean" data-barra>${icon('check', 20)}<p><b>Tudo publicado.</b> ${h.publicadoEm ? 'Última publicação: ' + esc(new Date(h.publicadoEm).toLocaleString('pt-BR')) + '.' : 'A loja usa a configuração padrão.'} Alterações feitas aqui vão para um rascunho antes de entrar na loja.</p></div>`;
  return `<div class="publish-bar" data-barra>${icon('alert', 20)}<p><b>Rascunho com alterações não publicadas.</b> Confira na prévia e publique para levar à loja (inclui banners e página inicial).</p>` +
    (h.previa ? `<a class="btn btn--secondary btn--sm" href="${esc(h.linkPrevia())}" target="_blank" rel="noopener">${icon('eye', 15)} Pré-visualizar</a>` : '') +
    `<button type="button" class="btn btn--secondary btn--sm" data-descartar>Descartar</button><button type="button" class="btn btn--success btn--sm" data-publicar>${icon('check', 15)} Publicar na loja</button></div>`;
}
export function ligarBarra(box, h, ctx) {
  const pub = box.querySelector('[data-publicar]');
  if (pub) pub.onclick = async () => {
    if (!(await confirmar({ titulo: 'Publicar na loja?', texto: 'O rascunho salvo (banners e página inicial) passa a valer na loja em até 1 minuto.', ok: 'Publicar' }))) return;
    carregando(pub, async () => { try { await h.publicar(); ctx.aviso('Publicado! A loja atualiza em até 1 minuto.'); ctx.recarregar(); } catch (e) { ctx.falha(e); } });
  };
  const desc = box.querySelector('[data-descartar]');
  if (desc) desc.onclick = async () => {
    if (!(await confirmar({ titulo: 'Descartar o rascunho?', texto: 'Todas as alterações não publicadas (banners e página inicial) serão perdidas. A loja continua igual.', ok: 'Descartar', perigo: true }))) return;
    carregando(desc, async () => { try { await h.descartar(); ctx.aviso('Rascunho descartado.', 'info'); ctx.recarregar(); } catch (e) { ctx.falha(e); } });
  };
}

/** Converte ISO ⇄ valor de <input type="datetime-local"> (horário do navegador). */
export const paraLocal = (iso) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(+d) ? '' : new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
export const deLocal = (v) => (v ? new Date(v).toISOString() : '');

// Conteúdo editável da página /sobre (parte `about_page` de sc_home). Campo vazio = texto/imagem padrão de hoje.
// Compartilhado pelo painel (admin-web/sobre-pagina.js) e pelo servidor (server/sobre.mjs, server/vitrine-data.mjs).
// Nada aqui inventa dados da empresa: só título, subtítulo, texto institucional, imagens e os dois botões.

const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*){0,3}$/;
const imageKey = (v) => { const s = str(v, 200); return KEY.test(s) && !s.includes('..') ? s : ''; };
/** Só caminhos internos da loja ("/catalogo", "/contato"), nunca outro domínio (mesma regra de vitrine-data.mjs → safeHref). */
const href = (v) => { const s = str(v, 300); return /^\/(?!\/)[^\s<>"'\\]*$/.test(s) ? s : ''; };

/** Texto institucional padrão da /sobre (apenas fatos confirmados da operação; nada inventado). */
export const SOBRE_TEXTO_PADRAO = 'A SportsChuteiras nasceu para quem leva o futebol a sério. Reunimos chuteiras de campo, society, futsal e trava mista com informação clara de piso, numeração e disponibilidade — para você escolher o modelo certo e entrar em campo com confiança.';

/**
 * Textos editáveis: chave → [rótulo, limite, padrão de hoje, textarea?].
 * O padrão é exatamente o que a /sobre já mostra; sem publicação, nada muda.
 */
export const SOBRE_TEXTOS = {
  title: ['Título do topo', 60, 'Sobre a SportsChuteiras'],
  subtitle: ['Subtítulo (slogan)', 80, 'O futebol começa nos seus pés'],
  text: ['Texto institucional', 400, SOBRE_TEXTO_PADRAO, true],
  btn1_label: ['Botão 1 — texto', 40, 'Conheça nosso catálogo'],
  btn2_label: ['Botão 2 — texto', 40, 'Fale com nossa equipe'],
};

/** Destino padrão de cada botão (btn2 vazio = link de atendimento real resolvido no servidor: WhatsApp ou /contato). */
export const SOBRE_BTN1_HREF_PADRAO = '/catalogo';

/** Texto configurado ou o padrão de hoje. */
export const txtSobre = (cfg, k) => (cfg && typeof cfg[k] === 'string' && cfg[k]) || SOBRE_TEXTOS[k][2];

/**
 * Valida/limita o que veio do painel. Devolve só o que for válido e diferente do padrão de hoje —
 * a loja nunca confia no rascunho cru (mesmo molde de admin-web/checkout-textos.mjs → limparCheckout).
 */
export function limparSobre(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, [, max, padrao]] of Object.entries(SOBRE_TEXTOS)) {
    const s = str(raw[k], max);
    if (s && s !== padrao) out[k] = s;
  }
  const img1 = imageKey(raw.image_desktop); if (img1) out.image_desktop = img1;
  const img2 = imageKey(raw.image_mobile); if (img2) out.image_mobile = img2;
  const h1 = href(raw.btn1_href); if (h1 && h1 !== SOBRE_BTN1_HREF_PADRAO) out.btn1_href = h1;
  const h2 = href(raw.btn2_href); if (h2) out.btn2_href = h2;
  return out;
}

/** Textos (title, subtitle, text, btn1_label, btn2_label) completados com o padrão. */
export function textosSobre(salvos) {
  const s = salvos && typeof salvos === 'object' ? salvos : {};
  return Object.fromEntries(Object.keys(SOBRE_TEXTOS).map((k) => [k, txtSobre(s, k)]));
}

/** Limite do resumo na página inicial (o mesmo do parágrafo das seções da home). */
export const RESUMO_MAX = 280;
/** Texto curto a partir do institucional: inteiro se couber; senão, até o fim da última frase (ou palavra) que cabe. */
export function resumirSobre(texto, max = RESUMO_MAX) {
  const s = str(texto, 2000);
  if (s.length <= max) return s;
  const corte = s.slice(0, max);
  const frase = Math.max(...['. ', '! ', '? '].map((p) => corte.lastIndexOf(p)));
  return frase > max * 0.4 ? corte.slice(0, frase + 1) : corte.slice(0, max - 1).replace(/\s+\S*$/, '').replace(/[\s,;:—-]+$/, '') + '…';
}

/**
 * Conteúdo da seção "Nossa história" da página inicial: o que a página Sobre nós tem publicado, a menos que o painel
 * (Página inicial → Textos das seções) tenha escrito um texto próprio. `secao` = { kicker, title, text } da seção.
 * Com parágrafo próprio, o slogan da Sobre sai: vale só o resumo escrito para a home.
 */
export function resumoHome(about, secao = {}) {
  const t = textosSobre(about);
  return {
    kicker: secao.kicker || 'Quem somos',
    title: secao.title || t.title,
    lede: secao.text ? '' : t.subtitle,
    text: secao.text || resumirSobre(t.text),
  };
}

/** Destino do botão 1 (sempre interno; vazio = catálogo). */
export const sobreBtn1Href = (cfg) => href(cfg?.btn1_href) || SOBRE_BTN1_HREF_PADRAO;
/** Destino interno escolhido para o botão 2 ('' = usar o atendimento real resolvido no servidor). */
export const sobreBtn2Href = (cfg) => href(cfg?.btn2_href) || '';

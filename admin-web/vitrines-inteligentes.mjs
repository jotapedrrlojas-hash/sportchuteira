// Vitrines inteligentes da página inicial: agrupa as cores do mesmo modelo e varia modelos e marcas em cada fileira.
// Puro (sem navegador, sem banco): usado pela loja (server/storefront.mjs), pelo painel (avisos) e pelos testes.
// Só escolhe O QUE aparece na home: nunca altera, junta ou apaga produto no catálogo.

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Fileiras que aceitam produtos fixados no painel ("Chuteiras em destaque" já tem a própria lista). */
export const FIXAVEIS = [
  ['premium', 'Chuteiras Premium', 'Só vale para produtos da coleção Premium.'],
  ['ofertas', 'Ofertas', 'Só aparece enquanto o produto estiver em oferta.'],
  ['mais-vendidos', 'Mais vendidos', 'Só aparece se o produto já tiver venda.'],
  ['novidades', 'Novidades', ''],
];
export const MAX_FIXOS = 8;
/** Parte `vitrines` de sc_home. Nada salvo = tudo ligado e nenhum produto fixado. */
export function limparVitrines(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const fixos = {};
  for (const [id] of FIXAVEIS) {
    const l = Array.isArray(r.fixos?.[id]) ? [...new Set(r.fixos[id].filter((s) => typeof s === 'string' && s.length <= 100 && SLUG.test(s)))].slice(0, MAX_FIXOS) : [];
    if (l.length) fixos[id] = l;
  }
  return { inteligente: r.inteligente !== false, cards: r.cards === 'classico' ? 'classico' : 'premium', fixos };
}

const limpo = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Versão, geração, altura e público: diferenciam o modelo e nunca são descartados como cor.
const PROTEGIDAS = new Set(['elite', 'pro', 'academy', 'club', 'league', 'match', 'play', 'ultimate', 'team', 'plus', 'infantil', 'junior', 'jr', 'kids', 'feminina', 'feminino',
  'll', 'ft', 'lv8', 'se', 'evo', 'low', 'high', 'mid', 'alto', 'cano', 'premium', 'light', 'x', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix']);
const GENERICAS = new Set(['chuteira', 'chuteiras', 'de', 'da', 'do', 'e', 'com', 'para', 'futebol', 'campo', 'society', 'futsal', 'trava', 'mista', 'unissex', 'adulto',
  'air', 'zoom', 'df', 'solado', 'cor', 'lingua', 'dobravel', 'logo']);
const CORES = new Set(('preta preto pretas branca branco brancas azul azuis vermelha vermelho rosa verde verdes amarela amarelo laranja cinza dourada dourado prata prateada prateado roxa roxo bege coral ' +
  'turquesa lilas vinho bordo creme marrom grafite marinho royal lima limao neon fluor claro clara escuro escura gelo agua menta esmeralda marfim salmao cobre metalico metalica iridescente ' +
  'multicolorida multicolorido multicolor off white volt petroleo celeste caramelo nude chumbo').split(' '));
const SOLADOS = { fg: 'fg', ag: 'ag', mg: 'mg', sg: 'sg', mxsg: 'sg', tf: 'tf', tt: 'tf', ic: 'ic', in: 'ic', it: 'ic' };
/** Piso padrão da categoria quando o nome não traz a sigla do solado. */
const PADRAO = { campo: 'fg', society: 'tf', futsal: 'ic', 'trava-mista': 'mg' };

/** Solado do produto: a sigla no nome vale mais que a categoria. "FG/MG" e "FG/AG" são solados próprios. Não chuteira: ''. */
export function solado(p) {
  const padrao = PADRAO[p?.category_slug];
  if (!padrao) return '';
  const nome = limpo(p.product_name).replace(/firm multi[- ]ground/g, 'mg');
  const siglas = [...new Set((nome.match(/[a-z0-9]+/g) ?? []).filter((t) => Object.hasOwn(SOLADOS, t)).map((t) => SOLADOS[t]))];
  return siglas.length ? siglas.sort().join('-') : /\bmista\b/.test(nome) ? 'mg' : padrao;
}

/** Palavras que identificam o modelo e a versão: sem marca, piso, cor, código de referência e nome do "pack" de cores. */
function palavras(p) {
  // O que vem depois de "•" é o nome da cor (mesma regra da migração 025).
  const nome = limpo(String(p.product_name ?? '').split('•')[0]).replace(/firm multi[- ]ground/g, 'mg').replace(/sem cadarcos?|laceless/g, 'll')
    .replace(/\b(ag|sg)[- ]pro\b/g, '$1')  // AG-Pro e SG-Pro são solados, não a versão Pro
    .replace(/\b(?=[a-z]*\d)[a-z0-9]{5,}-\d{3}\b/g, ' ');
  const marca = new Set(limpo(p.brand_name).match(/[a-z0-9]+/g) ?? []);
  let lista = nome.match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? [];
  const fixa = (t) => PROTEGIDAS.has(t) || Object.hasOwn(SOLADOS, t) || /\d/.test(t);
  const pack = lista.indexOf('pack');
  if (pack > 0) { let i = pack; while (i > 2 && !fixa(lista[i - 1])) i -= 1; lista = lista.filter((_, k) => k < i || k > pack); }
  const daCor = new Set(limpo(p.color_label).match(/[a-z0-9]+/g) ?? []);
  // "Vapor 16" e "Mercurial Vapor 16" são o mesmo modelo.
  if (lista.includes('vapor') || lista.includes('superfly')) lista = lista.filter((t) => t !== 'mercurial');
  return lista.filter((t) => !marca.has(t) && !GENERICAS.has(t) && !Object.hasOwn(SOLADOS, t) && (fixa(t) || !(CORES.has(t) || daCor.has(t))));
}

/**
 * Família = marca + modelo + versão + solado. Dois produtos da mesma família são só cores diferentes.
 * Cor separada à mão no painel (modelo "unico-…") continua sozinha.
 */
export function familia(p) {
  if (String(p?.model_key ?? '').startsWith('unico-')) return p.model_key;
  const chave = [...new Set(palavras(p))].sort().join(' ');
  return [limpo(p.brand_name), chave, solado(p) || p.category_slug || ''].join('|');
}
/** Linha do modelo (Mercurial Vapor, Predator, Future…), para não encher a fileira com versões da mesma linha. */
export function linha(p) {
  const l = palavras(p).filter((t) => t !== 'x' && !/^\d/.test(t));
  return limpo(p.brand_name) + '|' + (l.find((t) => t === 'superfly' || t === 'vapor') ?? l[0] ?? '');
}

/**
 * Monta uma fileira mantendo a ordem recebida (mais vendidos, recentes…).
 * fixos: entram primeiro, exatamente como escolhidos no painel. usadas: famílias que já apareceram em outra fileira.
 * Regras: uma cor por família; no máximo 2 da mesma linha e 3 da mesma marca. Se faltar produto, afrouxa marca, linha
 * e, por último, a repetição entre fileiras (até `minimo`), mas nunca repete família na mesma fileira.
 */
export function montarFileira(produtos, { limite = 8, minimo = 4, fixos = [], usadas = new Set(), porMarca = 3, porLinha = 2 } = {}) {
  const out = [], slugs = new Set(), fams = new Set(), marcas = new Map(), linhas = new Map();
  const soma = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
  const entra = (p) => { out.push(p); slugs.add(p.slug); fams.add(familia(p)); soma(marcas, p.brand_name ?? ''); soma(linhas, linha(p)); };
  for (const p of fixos) if (p && out.length < limite && !slugs.has(p.slug)) entra(p);
  const passar = (ate, { marca, lin, repete }) => {
    for (const p of produtos) {
      if (out.length >= ate) return;
      const f = familia(p);
      if (slugs.has(p.slug) || fams.has(f) || (!repete && usadas.has(f))) continue;
      if ((marcas.get(p.brand_name ?? '') ?? 0) >= marca || (linhas.get(linha(p)) ?? 0) >= lin) continue;
      entra(p);
    }
  };
  passar(limite, { marca: porMarca, lin: porLinha });
  passar(limite, { marca: Infinity, lin: porLinha });
  passar(limite, { marca: Infinity, lin: Infinity });
  passar(Math.min(minimo, limite), { marca: Infinity, lin: Infinity, repete: true });
  for (const f of fams) usadas.add(f);
  return out;
}

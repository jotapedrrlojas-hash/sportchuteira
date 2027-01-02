import type { DadosImagem, Produto } from "./imagens.ts";
import { TEMPLATES_IMAGEM, usaPreco } from "./imagens.ts";

export const LOJA = "https://www.sportschuteiras.com";

/** Desconto por quantidade publicado na página do produto: a partir de `q` unidades e `s` centavos. */
export type Regra = {
  q: number;
  s: number;
  b: "fixed" | "percent" | "bundle";
  v: number;
};

/** Retrato de um produto da loja. O `id` é o identificador público dele, o mesmo do endereço. */
export type ItemCatalogo = {
  id: string;
  nome: string;
  marca: string;
  categoria: string;
  cor: string;
  craques: string[];
  /** Menor preço entre as numerações à venda; nulo quando esgotado. */
  centavos: number | null;
  /** Preço cheio publicado, só quando a loja anuncia "De / por". */
  de: number | null;
  /** Há numerações com preços diferentes. */
  varia: boolean;
  numeracoes: string[];
  /** Caminhos das fotos na loja, na ordem da página. */
  fotos: string[];
  regras: Regra[];
  /** Texto das promoções da página, como o cliente lê. */
  promocoes: string[];
  /** Há um desconto que a página não detalha em números. */
  outroDesconto: boolean;
  lidoEm: string;
};

export type EstadoCatalogo = {
  situacao: "nunca" | "lendo" | "pronto" | "erro";
  feitos: number;
  total: number;
  erro: string | null;
  /** Última sincronização que terminou. */
  terminouEm: string | null;
  /** Produtos que não responderam na última vez e ficaram com os dados anteriores. */
  falhas: number;
  /** Muda a cada gravação: o painel busca a lista de novo. */
  versao: number;
};

/** Cores do filtro da loja: o radical é procurado no nome da cor. */
export const CORES_LOJA: [string, string][] = [
  ["Preta", "pret"],
  ["Branca", "branc"],
  ["Azul", "azul"],
  ["Vermelha", "vermelh"],
  ["Rosa", "rosa"],
  ["Verde", "verde"],
  ["Amarela", "amarel"],
  ["Laranja", "laranj"],
  ["Cinza", "cinz"],
  ["Dourada", "dourad"],
  ["Prata", "prat"],
  ["Roxa", "rox"],
  ["Bege", "bege"],
  ["Coral", "coral"],
  ["Turquesa", "turquesa"],
  ["Lilás", "lil"],
];

export type FiltroCatalogo = {
  busca: string;
  marca: string;
  categoria: string;
  craque: string;
  modelo: string;
  cor: string;
  disponiveis: boolean;
};
export const SEM_FILTRO_CATALOGO: FiltroCatalogo = {
  ...{ busca: "", marca: "", categoria: "", craque: "", modelo: "", cor: "" },
  disponiveis: true,
};

const simples = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** `sem` ignora um dos campos: serve para montar as opções dele. */
export const filtrarCatalogo = (
  itens: ItemCatalogo[],
  f: FiltroCatalogo,
  sem?: keyof FiltroCatalogo,
) => {
  const g = sem ? { ...f, [sem]: "" } : f;
  const palavras = simples(g.busca).split(/\s+/).filter(Boolean);
  const radical = CORES_LOJA.find(([n]) => n === g.cor)?.[1];
  return itens.filter((i) => {
    if (g.disponiveis && !i.centavos) return false;
    if (g.marca && i.marca !== g.marca) return false;
    if (g.categoria && i.categoria !== g.categoria) return false;
    if (g.craque && !i.craques.includes(g.craque)) return false;
    if (g.modelo && i.nome !== g.modelo) return false;
    if (radical && !i.cor.toLowerCase().includes(radical)) return false;
    const alvo = simples(
      [i.nome, i.marca, i.categoria, i.cor, ...i.craques].join(" "),
    );
    return palavras.every((p) => alvo.includes(p));
  });
};

const chave = (r: Regra) => `${r.q}|${r.s}|${r.b}|${r.v}`;

/**
 * Total do carrinho para uma unidade de cada item, pela regra da loja (sports.campaign_eval):
 * vale só o maior desconto que o pedido atinge; campanhas não se somam.
 * Cada regra conta apenas os itens em cuja página ela aparece.
 */
export const totalDoPedido = (
  itens: Pick<ItemCatalogo, "centavos" | "regras">[],
) => {
  const soma = itens.reduce((s, i) => s + (i.centavos ?? 0), 0);
  const regras = new Map(
    itens.flatMap((i) => i.regras).map((r) => [chave(r), r]),
  );
  let desconto = 0;
  for (const [k, r] of regras) {
    const precos = itens
      .filter((i) => i.regras.some((x) => chave(x) === k))
      .map((i) => i.centavos ?? 0)
      .sort((a, b) => b - a);
    const parte = precos.reduce((s, p) => s + p, 0);
    if (precos.length < r.q || parte < r.s) continue;
    let d = 0;
    if (r.b === "bundle")
      for (let n = 0; n + r.q <= precos.length; n += r.q)
        d += Math.max(
          0,
          precos.slice(n, n + r.q).reduce((s, p) => s + p, 0) - r.v,
        );
    // O banco arredonda a porcentagem para baixo.
    else if (r.b === "percent") d = Math.floor((parte * r.v) / 100);
    else d = Math.min(r.v, parte);
    desconto = Math.max(desconto, d);
  }
  return soma - Math.min(desconto, Math.max(soma - 1, 0));
};

export const enderecoLoja = (id: string) => `${LOJA}/produto/${id}`;
/** Identificador do produto na loja, ou nulo quando ele veio de outro lugar. */
export const idDaLoja = (origem: string) =>
  origem.startsWith(`${LOJA}/produto/`)
    ? origem.slice(`${LOJA}/produto/`.length)
    : null;
export const fotoDaLoja = (caminho: string, largura: 240 | 480 | 1000) =>
  `${LOJA}/img/${largura}/${caminho}`;

const reais = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type Conferencia = {
  /** O que impede a exportação. */
  erros: string[];
  /** A mesma peça com os preços da loja; o resto não muda. */
  corrigida: DadosImagem;
  /** Soma dos dois pares sem desconto, só na dupla. */
  soma: number | null;
};

/** Compara a peça com a loja. `ler` devolve nulo quando o produto saiu do catálogo. */
export const conferirPeca = (
  d: DadosImagem,
  ler: (id: string) => ItemCatalogo | null,
): Conferencia => {
  const erros: string[] = [];
  const comPreco = usaPreco(d);
  const itens = d.produtos.map((p) => {
    const id = idDaLoja(p.origem);
    return { p, daLoja: !!id, item: id ? ler(id) : null };
  });
  const produtos: Produto[] = itens.map(({ p, daLoja, item }) => {
    if (!daLoja) return p;
    const nome = p.nome || p.craque || "Produto";
    if (!item) {
      erros.push(`${nome} não está mais na loja.`);
      return p;
    }
    if (!item.centavos) {
      erros.push(`${nome} está esgotado na loja.`);
      return p;
    }
    if (comPreco && p.centavos !== item.centavos)
      erros.push(
        `${nome} custa ${reais(item.centavos)} na loja${p.centavos ? `, e a peça mostra ${reais(p.centavos)}` : ""}.`,
      );
    return { ...p, centavos: item.centavos };
  });
  const corrigida = { ...d, produtos };
  if (d.template !== "dupla" || produtos.length !== TEMPLATES_IMAGEM.dupla.max)
    return { erros, corrigida, soma: null };

  if (itens.some((i) => !i.daLoja)) {
    erros.push("A dupla precisa de dois produtos escolhidos no catálogo.");
    return { erros, corrigida: { ...corrigida, combo: null }, soma: null };
  }
  const lidos = itens.flatMap((i) => (i.item?.centavos ? [i.item] : []));
  if (lidos.length < 2)
    return { erros, corrigida: { ...corrigida, combo: null }, soma: null };
  const soma = lidos.reduce((s, i) => s + i.centavos!, 0);
  if (lidos.some((i) => i.outroDesconto)) {
    erros.push(
      "A loja tem outro desconto nestes produtos que o estúdio não sabe calcular.",
    );
    return { erros, corrigida: { ...corrigida, combo: null }, soma };
  }
  const total = totalDoPedido(lidos);
  if (total >= soma)
    erros.push("A loja não dá desconto para estes dois pares juntos.");
  else if (d.combo !== total)
    erros.push(
      `Os dois pares saem por ${reais(total)} no carrinho${d.combo ? `, e a peça mostra ${reais(d.combo)}` : ""}.`,
    );
  return {
    erros,
    corrigida: { ...corrigida, combo: total < soma ? total : null },
    soma,
  };
};

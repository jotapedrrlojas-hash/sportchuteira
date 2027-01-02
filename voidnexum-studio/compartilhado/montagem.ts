import { FPS } from "./tipos.ts";
import type {
  Dados,
  OpcoesVariacao,
  PropsCriativo,
  Take,
  TakeUsado,
} from "./tipos.ts";

/** Duração da tela dividida que abre a comparação. */
export const ABERTURA_COMPARACAO = 2;
const MINIMO_TAKE = 0.5;

const q = (s: number) => Math.round(s * FPS);
type Base = Pick<Dados, "template" | "oferta"> & {
  takes: Pick<TakeUsado, "duracao" | "lado">[];
};

/** A tela dividida usa o primeiro take de cada lado e para antes do corte deles. */
const abertura = (d: Base) => {
  const a = d.takes.find((t) => t.lado === "A");
  const b = d.takes.find((t) => t.lado === "B");
  return d.template === "comparacao" && a && b
    ? Math.min(ABERTURA_COMPARACAO, a.duracao, b.duracao)
    : 0;
};

/** Posição de cada bloco em quadros, sem acumular arredondamento. */
export const linhaDoTempo = (d: Base) => {
  let s = abertura(d);
  const aberturaQ = q(s);
  const takes = d.takes.map((t) => {
    const de = q(s);
    s += t.duracao;
    return { de, duracao: Math.max(1, q(s) - de) };
  });
  const ofertaDe = q(s);
  const oferta = d.oferta.ativa ? q(d.oferta.duracao) : 0;
  return {
    abertura: aberturaQ,
    takes,
    ofertaDe,
    oferta,
    total: Math.max(1, ofertaDe + oferta),
  };
};

export const duracaoTotal = (d: Base) => linhaDoTempo(d).total / FPS;

/** Quanto material ainda existe depois do ponto de início. */
export const disponivel = (t: TakeUsado, mapa: Map<string, Take>) => {
  const m = mapa.get(t.takeId)?.midia;
  return !m || m.tipo === "imagem" ? 60 : Math.max(0, m.duracao - t.inicio);
};

/**
 * Leva o criativo à duração pedida esticando ou encurtando os takes na mesma
 * proporção, sem passar do material gravado nem mexer na tela de oferta.
 */
const ajustarPasso = (
  d: Dados,
  alvo: number,
  mapa: Map<string, Take>,
): Dados => {
  const fixo = abertura(d) + (d.oferta.ativa ? d.oferta.duracao : 0);
  let resta = Math.max(0, alvo - fixo);
  const tetos = d.takes.map((t) =>
    Math.max(MINIMO_TAKE, Math.min(60, disponivel(t, mapa))),
  );
  const novas = new Array<number>(d.takes.length).fill(0);
  let livres = d.takes.map((_, i) => i);
  while (livres.length) {
    const soma = livres.reduce((a, i) => a + d.takes[i].duracao, 0);
    const k = resta / soma;
    const presos = livres.filter((i) => {
      const v = d.takes[i].duracao * k;
      return v > tetos[i] || v < MINIMO_TAKE;
    });
    if (!presos.length) {
      livres.forEach((i) => (novas[i] = d.takes[i].duracao * k));
      break;
    }
    // Primeiro os que batem no teto; só depois os que ficariam curtos demais.
    const teto = presos.filter((i) => d.takes[i].duracao * k > tetos[i]);
    for (const i of teto.length ? teto : presos) {
      novas[i] = teto.length ? tetos[i] : MINIMO_TAKE;
      resta = Math.max(0, resta - novas[i]);
      livres = livres.filter((j) => j !== i);
    }
  }
  return {
    ...d,
    takes: d.takes.map((t, i) => ({
      ...t,
      duracao: Math.round(novas[i] * 1000) / 1000,
    })),
  };
};

export const ajustarDuracao = (
  d: Dados,
  alvo: number,
  mapa: Map<string, Take>,
): Dados => {
  // Na comparação, a abertura acompanha os takes: repete até assentar.
  let r = ajustarPasso(d, alvo, mapa);
  for (let i = 0; i < 12 && Math.abs(duracaoTotal(r) - alvo) > 0.03; i++)
    r = ajustarPasso(r, alvo, mapa);
  return r;
};

/** Junta os dados do criativo às mídias. Falha se alguma mídia não existir. */
export const resolver = (
  d: Dados,
  mapa: Map<string, Take>,
  /** Na prévia, ignora o que sumiu em vez de falhar. */
  tolerante = false,
): PropsCriativo => {
  const takes = d.takes.flatMap((t) => {
    const m = mapa.get(t.takeId)?.midia;
    if (!m || m.tipo === "audio") {
      if (tolerante) return [];
      throw new Error(
        "Um dos takes deste criativo não está mais na biblioteca. Troque o take e tente de novo.",
      );
    }
    return [
      {
        ...t,
        url: m.url,
        midia: m.tipo,
        largura: m.largura,
        altura: m.altura,
      },
    ];
  });
  const som = d.trilha.takeId ? mapa.get(d.trilha.takeId)?.midia : null;
  if (d.trilha.takeId && !som && !tolerante)
    throw new Error("A trilha escolhida não está mais na biblioteca.");
  return {
    ...d,
    takes,
    trilha: { url: som?.url ?? null, volume: d.trilha.volume },
  };
};

/** Foto mais larga que a tela em pé: preencher corta as laterais. */
export const fotoLarga = (m: {
  tipo: string;
  largura: number;
  altura: number;
}) => m.tipo === "imagem" && m.largura * 16 > m.altura * 9;

/** Onde fica a foto inteira num quadro de 1080 por `altura`: cabe toda no zoom 1. */
export const encaixe = (
  t: { largura: number; altura: number; zoom: number; px: number; py: number },
  altura: number,
) => {
  const k = Math.min(1080 / t.largura, altura / t.altura) * t.zoom;
  const width = t.largura * k;
  const height = t.altura * k;
  return {
    left: t.px * (1080 - width),
    top: t.py * (altura - height),
    width,
    height,
  };
};

const RITMOS = [
  { k: 1, nome: "" },
  { k: 0.8, nome: "ritmo rápido" },
  { k: 1.2, nome: "ritmo calmo" },
];

export type Variacao = { dados: Dados; resumo: string };

const assinatura = (d: Dados) =>
  JSON.stringify([
    d.textos.gancho,
    d.textos.cta,
    d.takes.map((t) => [t.uid, q(t.duracao)]),
  ]);

/**
 * Combina ganchos, CTAs, ordem e ritmo em variações todas diferentes entre si e
 * do original. Devolve menos que o pedido quando não há combinações suficientes.
 */
export const gerarVariacoes = (
  base: Dados,
  o: OpcoesVariacao,
  mapa: Map<string, Take>,
): Variacao[] => {
  const limpar = (l: string[]) => [
    ...new Set(l.map((x) => x.trim()).filter(Boolean)),
  ];
  const ganchos = limpar(o.ganchos);
  const ctas = limpar(o.ctas);
  const eixos = [
    ganchos.length ? ganchos : [base.textos.gancho],
    ctas.length ? ctas : [base.textos.cta],
    o.ordem && base.takes.length > 1 ? base.takes.map((_, i) => i) : [0],
    o.ritmo ? [0, 1, 2] : [0],
  ] as const;
  const [G, C, O, R] = eixos.map((e) => e.length);
  const vistas = new Set([assinatura(base)]);
  const saida: Variacao[] = [];

  const tentar = (g: number, c: number, r: number, k: number) => {
    if (saida.length >= o.quantidade) return;
    let d: Dados = {
      ...base,
      textos: {
        ...base.textos,
        gancho: eixos[0][g],
        cta: eixos[1][c],
      },
      takes: [...base.takes.slice(r), ...base.takes.slice(0, r)],
    };
    if (k > 0) {
      const corpo = d.takes.reduce((a, t) => a + t.duracao, 0);
      d = ajustarDuracao(
        d,
        duracaoTotal(d) - corpo + corpo * RITMOS[k].k,
        mapa,
      );
    }
    const a = assinatura(d);
    if (vistas.has(a)) return;
    vistas.add(a);
    saida.push({
      dados: d,
      resumo:
        [
          G > 1 || d.textos.gancho !== base.textos.gancho
            ? `“${d.textos.gancho}”`
            : "",
          C > 1 || d.textos.cta !== base.textos.cta ? d.textos.cta : "",
          r > 0 ? `abre no take ${r + 1}` : "",
          RITMOS[k].nome,
        ]
          .filter(Boolean)
          .join(" · ") || "takes originais",
    });
  };

  // Na diagonal primeiro, para cada variação mudar o máximo de coisas. A cada
  // volta completa dos ganchos os outros eixos andam uma casa.
  for (let i = 0; i < G * C * O * R; i++) {
    const volta = i + Math.floor(i / G);
    tentar(i % G, volta % C, volta % O, volta % R);
  }
  for (let k = 0; k < R; k++)
    for (let r = 0; r < O; r++)
      for (let c = 0; c < C; c++)
        for (let g = 0; g < G; g++) tentar(g, c, r, k);
  return saida;
};

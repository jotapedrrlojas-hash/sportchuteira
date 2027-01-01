import type { Dados, Take, TemplateId, TipoTake } from "./tipos.ts";

export const SITE = "sportschuteiras.com";

type Espaco = { tipos: TipoTake[]; duracao: number; rotulo?: string };
export type Template = {
  id: TemplateId;
  nome: string;
  descricao: string;
  /** Sequência sugerida de takes; serve só para o preenchimento automático. */
  espacos: Espaco[];
  usaGancho: boolean;
  usaRotulos: boolean;
  textos: Partial<Dados["textos"]>;
  oferta: Partial<Dados["oferta"]>;
};

export const TEMPLATES: Record<TemplateId, Template> = {
  anuncio: {
    id: "anuncio",
    nome: "Anúncio",
    descricao:
      "Gancho no início, preço durante os takes e tela de oferta no fim.",
    espacos: [
      { tipos: ["lateral", "par", "giro"], duracao: 2.6 },
      { tipos: ["cabedal", "giro"], duracao: 1.6 },
      { tipos: ["solado"], duracao: 1.8 },
      { tipos: ["par", "calcanhar", "foto"], duracao: 1.8 },
    ],
    usaGancho: true,
    usaRotulos: false,
    textos: { gancho: "Essa vai pro seu jogo?", cta: "Escolha seu modelo" },
    oferta: { ativa: true, etiqueta: true, titulo: "Leve mais, pague menos" },
  },
  review: {
    id: "review",
    nome: "Review",
    descricao: "Takes de detalhe com uma observação curta em cada um.",
    espacos: [
      { tipos: ["par", "lateral"], duracao: 2.2, rotulo: "" },
      { tipos: ["cabedal"], duracao: 2.4, rotulo: "Cabedal e cadarço" },
      { tipos: ["solado"], duracao: 2.4, rotulo: "Solado e travas" },
      { tipos: ["calcanhar"], duracao: 2, rotulo: "Calcanhar" },
      { tipos: ["par", "giro", "lateral"], duracao: 2, rotulo: "" },
    ],
    usaGancho: true,
    usaRotulos: true,
    textos: { gancho: "Olha de perto", cta: "Ver no site" },
    oferta: { ativa: false, etiqueta: false, titulo: "" },
  },
  vitrine: {
    id: "vitrine",
    nome: "Vitrine",
    descricao:
      "Produto na mão do começo ao fim, com preço discreto no primeiro segundo.",
    espacos: [
      { tipos: ["vitrine", "giro"], duracao: 3.5 },
      { tipos: ["vitrine", "giro", "par"], duracao: 3.5 },
    ],
    usaGancho: false,
    usaRotulos: false,
    textos: { gancho: "", cta: "Escolha seu modelo" },
    oferta: { ativa: true, etiqueta: true, titulo: "" },
  },
  unboxing: {
    id: "unboxing",
    nome: "Unboxing",
    descricao: "Da caixa ao solado, com as etapas numeradas.",
    espacos: [
      { tipos: ["caixa"], duracao: 2, rotulo: "A caixa" },
      { tipos: ["par", "caixa"], duracao: 2, rotulo: "O par" },
      { tipos: ["cabedal", "lateral"], duracao: 2, rotulo: "Os detalhes" },
      { tipos: ["solado"], duracao: 2, rotulo: "O solado" },
    ],
    usaGancho: true,
    usaRotulos: true,
    textos: { gancho: "Chegou!", cta: "Quero a minha" },
    oferta: { ativa: true, etiqueta: false, titulo: "" },
  },
  comparacao: {
    id: "comparacao",
    nome: "Comparação",
    descricao: "Dois modelos lado a lado e depois alternados, com os nomes.",
    espacos: [
      { tipos: ["lateral", "par", "giro"], duracao: 1.8 },
      { tipos: ["solado", "cabedal", "calcanhar"], duracao: 1.8 },
    ],
    usaGancho: true,
    usaRotulos: true,
    textos: { gancho: "Qual é a sua?", cta: "Escolha a sua" },
    oferta: { ativa: true, etiqueta: false, titulo: "" },
  },
};

const novoUid = () => crypto.randomUUID().slice(0, 8);

const preencher = (
  espacos: Espaco[],
  disponiveis: Take[],
  lado: "A" | "B",
): Dados["takes"] => {
  const livres = disponiveis.filter((t) => t.midia.tipo !== "audio");
  const tirar = (tipos: TipoTake[] | null) => {
    for (const tipo of tipos ?? [null]) {
      const i = livres.findIndex((t) => tipo === null || t.tipo === tipo);
      if (i >= 0) return livres.splice(i, 1)[0];
    }
    return null;
  };
  // Cada espaço pega primeiro o take do tipo certo; só depois, o que sobrou.
  const achados = espacos.map((e) => ({ e, t: tirar(e.tipos), certo: true }));
  for (const a of achados)
    if (!a.t) {
      a.t = tirar(null);
      a.certo = false;
    }
  return achados.flatMap(({ e, t, certo }) =>
    t
      ? [
          {
            uid: novoUid(),
            takeId: t.id,
            inicio: t.inicio,
            duracao:
              t.midia.tipo === "imagem"
                ? e.duracao
                : Math.max(0.5, Math.min(e.duracao, t.duracao)),
            zoom: t.zoom,
            px: t.px,
            py: t.py,
            rotulo: certo ? (e.rotulo ?? "") : "",
            lado,
          },
        ]
      : [],
  );
};

/** Criativo inicial de um template, já com takes reais da biblioteca. */
export const novoCriativo = (
  id: TemplateId,
  a: { nome: string; takes: Take[] },
  b?: { nome: string; takes: Take[] },
  trilhaId: string | null = null,
): Dados => {
  const t = TEMPLATES[id];
  const A = preencher(t.espacos, a.takes, "A");
  const B = b && id === "comparacao" ? preencher(t.espacos, b.takes, "B") : [];
  const takes = B.length
    ? Array.from({ length: Math.max(A.length, B.length) }, (_, i) =>
        [A[i], B[i]].filter(Boolean),
      ).flat()
    : A;
  return {
    template: id,
    takes,
    textos: {
      gancho: "",
      apoio: "",
      cta: "",
      site: SITE,
      ladoA: a.nome.slice(0, 40),
      ladoB: (b?.nome ?? "").slice(0, 40),
      ...t.textos,
    },
    oferta: {
      ativa: true,
      titulo: "",
      // Sem preço de fábrica: cada modelo tem o seu, e um valor errado iria ao ar.
      linhas: [],
      freteGratis: true,
      etiqueta: false,
      duracao: 2.5,
      ...t.oferta,
    },
    trilha: { takeId: trilhaId, volume: 0.8 },
    cores: { fundo: "#050a1c", destaque: "#1473ff", preco: "#ffd21f" },
  };
};

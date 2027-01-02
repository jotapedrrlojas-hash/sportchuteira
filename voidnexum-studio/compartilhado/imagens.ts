import { z } from "zod";

export const TEMPLATES_IMAGEM = {
  individual: {
    nome: "Oferta individual",
    descricao: "Um produto, o preço e o botão.",
    min: 1,
    max: 1,
    arranjos: ["Luz à direita", "Luz à esquerda", "Luz ao centro"],
  },
  craques: {
    nome: "Cards dos craques",
    descricao: "De dois a seis craques na mesma peça.",
    min: 2,
    max: 6,
    arranjos: ["Cards escuros", "Nome ao lado", "Cards coloridos"],
  },
  dupla: {
    nome: "Dupla",
    descricao: "Dois produtos e o preço do par e dos dois pares.",
    min: 2,
    max: 2,
    arranjos: ["Lado a lado", "Empilhado", "Lado a lado, luz ao centro"],
  },
  premium: {
    nome: "Produto premium",
    descricao: "Produto em close, sem preço por padrão.",
    min: 1,
    max: 1,
    arranjos: ["Luz à direita", "Luz à esquerda", "Luz ao centro"],
  },
} as const;
export type TemplateImagem = keyof typeof TEMPLATES_IMAGEM;
export const IDS_IMAGEM = Object.keys(TEMPLATES_IMAGEM) as [
  TemplateImagem,
  ...TemplateImagem[],
];

export const FORMATOS = {
  "1080x1920": { largura: 1080, altura: 1920, nome: "Vertical" },
  "1080x1080": { largura: 1080, altura: 1080, nome: "Quadrado" },
} as const;
export type Formato = keyof typeof FORMATOS;
export const IDS_FORMATO = Object.keys(FORMATOS) as [Formato, ...Formato[]];

const cor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const fracao = z.number().min(0).max(1);
const texto = (max: number) => z.string().max(max);
const centavos = z.number().int().min(0).max(99_999_999);

/** Cópia do produto no momento da escolha: mudar a origem não altera a peça pronta. */
export const ProdutoSchema = z.object({
  uid: texto(40).min(1),
  /** Identificador de onde o produto veio. */
  origem: texto(200),
  nome: texto(60),
  craque: texto(40),
  marca: texto(40),
  linha: texto(40),
  centavos: centavos.nullable(),
  foto: z
    .string()
    .max(300)
    .regex(/^\/(midia|fabrica)\/(?!.*\.\.)/),
  fundo: cor,
  /** Onde o produto está dentro da foto; nulo quando o fundo não é liso. */
  caixa: z
    .object({ x: fracao, y: fracao, l: fracao, a: fracao })
    .refine((c) => c.l > 0.02 && c.a > 0.02)
    .nullable(),
  /** Altura da foto dividida pela largura. */
  proporcao: z.number().min(0.1).max(10),
  zoom: z.number().min(0.4).max(4),
  px: fracao,
  py: fracao,
});
export type Produto = z.infer<typeof ProdutoSchema>;

export const ImagemSchema = z.object({
  template: z.enum(IDS_IMAGEM),
  arranjo: z.number().int().min(0).max(2),
  produtos: z.array(ProdutoSchema).max(6),
  textos: z.object({
    selo: texto(30),
    titulo: texto(50),
    apoio: texto(50),
    cta: texto(24),
  }),
  mostrarPreco: z.boolean(),
  /** Total dos dois pares, só na dupla. */
  combo: centavos.nullable(),
  cores: z.object({ fundo: cor, destaque: cor, luz: cor, preco: cor }),
});
export type DadosImagem = z.infer<typeof ImagemSchema>;
export type PropsImagem = DadosImagem & { formato: Formato };

export type Imagem = {
  id: string;
  nome: string;
  lote: string | null;
  criadoEm: string;
  atualizadoEm: string;
  dados: DadosImagem;
};

/** O que impede a peça de ser exportada, em uma frase. Nulo quando está pronta. */
export const pendencia = (d: DadosImagem): string | null => {
  const t = TEMPLATES_IMAGEM[d.template];
  const n = d.produtos.length;
  if (n < t.min || n > t.max)
    return t.min === t.max
      ? `Escolha ${t.min === 1 ? "um produto" : `${t.min} produtos`}.`
      : `Escolha de ${t.min} a ${t.max} produtos.`;
  const semNome = d.produtos.some(
    (p) => !(d.template === "craques" ? p.craque || p.nome : p.nome).trim(),
  );
  if (semNome && !(t.max === 1 && d.textos.titulo.trim()))
    return "Há um produto sem nome.";
  if (!usaPreco(d)) return null;
  if (d.produtos.some((p) => !p.centavos)) return "Informe o preço do par.";
  if (d.template !== "dupla") return null;
  if (!d.combo) return "Informe o preço dos dois pares.";
  const soma = d.produtos.reduce((s, p) => s + (p.centavos ?? 0), 0);
  return d.combo < soma
    ? null
    : "O preço dos dois pares precisa ser menor que a soma deles.";
};
export const usaPreco = (d: DadosImagem) =>
  d.template === "individual" ||
  d.template === "dupla" ||
  (d.template === "premium" && d.mostrarPreco);

const CORES: DadosImagem["cores"] = {
  fundo: "#071329",
  destaque: "#1473ff",
  luz: "#70b5ff",
  preco: "#ffffff",
};
const TEXTOS: Record<TemplateImagem, DadosImagem["textos"]> = {
  individual: {
    selo: "Oferta dos craques",
    titulo: "",
    apoio: "Frete grátis para todo o Brasil",
    cta: "Ver oferta",
  },
  craques: {
    selo: "Oferta dos craques",
    titulo: "Escolha seu craque",
    apoio: "Seleção da SportsChuteiras",
    cta: "Ver coleções",
  },
  dupla: {
    selo: "Oferta dos craques",
    titulo: "Monte sua dupla",
    apoio: "Desconto no carrinho",
    cta: "Montar dupla",
  },
  premium: {
    selo: "Oferta dos craques",
    titulo: "",
    apoio: "",
    cta: "Ver modelo",
  },
};

export const novaImagem = (
  template: TemplateImagem,
  produtos: Produto[] = [],
  extra: Partial<DadosImagem> = {},
): DadosImagem => ({
  template,
  arranjo: 0,
  produtos,
  textos: TEXTOS[template],
  mostrarPreco: template !== "premium",
  combo: null,
  cores: CORES,
  ...extra,
});

export const novoUid = () => crypto.randomUUID().slice(0, 8);

/** Produtos do lote original, com o preço lido nas páginas da loja em 01/01/2027. */
const doLote = (
  chave: string,
  nome: string,
  craque: string,
  marca: string,
  linha: string,
  preco: number,
  fundo: string,
  [x, y, l, a]: [number, number, number, number],
  link: string,
): Omit<Produto, "uid"> => ({
  origem: `https://www.sportschuteiras.com/produto/${link}`,
  ...{ nome, craque, marca, linha, centavos: preco, fundo },
  foto: `/fabrica/craques/${chave}.webp`,
  caixa: { x, y, l, a },
  ...{ proporcao: 1, zoom: 1, px: 0.5, py: 0.5 },
});
export const PRODUTOS_LOTE = [
  doLote(
    "neymar",
    "Vapor 13 Academy",
    "Neymar",
    "Nike",
    "Campo",
    14900,
    "#f6f6f6",
    [0.092, 0.411, 0.816, 0.357],
    "campo-nike-mercurial-vapor-13-academy-neymar-fg-mg-prata-preta-e-rosa",
  ),
  doLote(
    "messi",
    "F50 League",
    "Messi",
    "adidas",
    "Society",
    14990,
    "#eaeff0",
    [0.085, 0.33, 0.83, 0.339],
    "society-adidas-f50-league-messi-tf-prata-azul-e-amarelo-lima",
  ),
  doLote(
    "cristiano-ronaldo",
    "Superfly 7 Elite",
    "Cristiano Ronaldo",
    "Nike",
    "Campo",
    14990,
    "#f6f6f6",
    [0.092, 0.361, 0.816, 0.406],
    "campo-nike-mercurial-superfly-7-elite-cr7-safari-fg-branca-preta-e-laranja",
  ),
  doLote(
    "mbappe",
    "Superfly 11 Academy",
    "Mbappé",
    "Nike",
    "Campo",
    14990,
    "#ececec",
    [0.092, 0.388, 0.815, 0.384],
    "campo-nike-mercurial-superfly-11-academy-mbappe-fg-mg-dourada-branca-e-turquesa",
  ),
  doLote(
    "vini-jr",
    "Vapor 17 Academy",
    "Vini Jr.",
    "Nike",
    "Campo",
    14900,
    "#ffffff",
    [0.08, 0.184, 0.841, 0.643],
    "campo-nike-air-zoom-mercurial-vapor-17-academy-fg-mg-vini-jr-laranja-rosa-e-preta",
  ),
  doLote(
    "lamine-yamal",
    "F50 Elite LL",
    "Lamine Yamal",
    "adidas",
    "Campo",
    45960,
    "#ffffff",
    [0.02, 0.469, 0.959, 0.393],
    "campo-adidas-f50-elite-ll-fg-lamine-yamal-ly304-rosa-claro",
  ),
];

/** As 12 peças do lote Oferta dos Craques, na ordem original. */
export const loteCraques = (): { nome: string; dados: DadosImagem }[] => {
  const p = (i: number, extra: Partial<Produto> = {}): Produto => ({
    ...PRODUTOS_LOTE[i],
    uid: novoUid(),
    ...extra,
  });
  const textos = (t: TemplateImagem, titulo: string) => ({
    ...TEXTOS[t],
    titulo,
  });
  return [
    ...[0, 3, 4].map((i, arranjo) => ({
      nome: `Oferta ${PRODUTOS_LOTE[i].nome} ${PRODUTOS_LOTE[i].craque}`,
      dados: novaImagem("individual", [p(i)], { arranjo }),
    })),
    ...[
      "Escolha seu craque",
      "Qual é o seu craque?",
      "Seis craques. Seis estilos.",
    ].map((titulo, arranjo) => ({
      nome: titulo,
      dados: novaImagem(
        "craques",
        [0, 1, 2, 3, 4, 5].map((_, j) => p((j + arranjo * 2) % 6)),
        { arranjo, textos: textos("craques", titulo) },
      ),
    })),
    ...[
      [1, 3],
      [2, 1],
      [3, 2],
    ].map(([a, b], arranjo) => ({
      nome: `Dupla ${PRODUTOS_LOTE[a].craque} e ${PRODUTOS_LOTE[b].craque}`,
      dados: novaImagem("dupla", [p(a), p(b)], { arranjo, combo: 23981 }),
    })),
    ...[
      [2, 0.61],
      [5, 0.41],
      [1, 0.58],
    ].map(([i, px], arranjo) => ({
      nome: `Premium ${PRODUTOS_LOTE[i].nome} ${PRODUTOS_LOTE[i].craque}`,
      dados: novaImagem("premium", [p(i, { px })], { arranjo }),
    })),
  ];
};

export const VariacoesImagemSchema = z.object({
  quantidade: z.number().int().min(1).max(20),
  titulos: z.array(texto(50)).max(20),
  ctas: z.array(texto(24)).max(20),
  /** Outros produtos para as peças de um produto só. */
  produtos: z.array(ProdutoSchema).max(20),
  arranjo: z.boolean(),
  ordem: z.boolean(),
});
export type OpcoesImagem = z.infer<typeof VariacoesImagemSchema>;

const semIguais = (l: string[]) => [
  ...new Set(l.map((x) => x.trim()).filter(Boolean)),
];

/** Variações diferentes entre si e da peça de origem. Devolve menos quando não há combinações. */
export const gerarVariacoesImagem = (d: DadosImagem, o: OpcoesImagem) => {
  const um = TEMPLATES_IMAGEM[d.template].max === 1;
  const titulos = semIguais(o.titulos);
  const ctas = semIguais(o.ctas);
  const T = titulos.length ? titulos : [d.textos.titulo];
  const C = ctas.length ? ctas : [d.textos.cta];
  const P =
    um && o.produtos.length
      ? o.produtos.map((p) => [p])
      : !um && o.ordem
        ? d.produtos.map((_, i) => [
            ...d.produtos.slice(i),
            ...d.produtos.slice(0, i),
          ])
        : [d.produtos];
  const A = o.arranjo ? [0, 1, 2].map((i) => (d.arranjo + i) % 3) : [d.arranjo];
  const chave = (x: DadosImagem) =>
    JSON.stringify([
      x.textos.titulo.trim(),
      x.textos.cta.trim(),
      x.arranjo,
      x.produtos.map((p) => p.origem + p.foto),
    ]);
  const vistas = new Set([chave(d)]);
  const saida: { resumo: string; dados: DadosImagem }[] = [];
  const tentar = (t: number, c: number, p: number, a: number) => {
    if (saida.length >= o.quantidade) return;
    const dados: DadosImagem = {
      ...d,
      arranjo: A[a],
      produtos: P[p],
      textos: { ...d.textos, titulo: T[t], cta: C[c] },
    };
    const k = chave(dados);
    if (vistas.has(k)) return;
    vistas.add(k);
    const resumo = [
      um ? P[p][0]?.nome : "",
      T[t] ? `“${T[t]}”` : "",
      C[c],
      o.arranjo
        ? TEMPLATES_IMAGEM[d.template].arranjos[A[a]].toLowerCase()
        : "",
      !um && p ? `abre com ${P[p][0].craque || P[p][0].nome}` : "",
    ];
    saida.push({ resumo: resumo.filter(Boolean).join(" · "), dados });
  };
  // Na diagonal primeiro, para cada variação mudar o máximo de coisas.
  const total = T.length * C.length * P.length * A.length;
  for (let i = 0; i < total; i++) {
    const volta = i + Math.floor(i / P.length);
    tentar(volta % T.length, volta % C.length, i % P.length, volta % A.length);
  }
  for (let p = 0; p < P.length; p++)
    for (let t = 0; t < T.length; t++)
      for (let c = 0; c < C.length; c++)
        for (let a = 0; a < A.length; a++) tentar(t, c, p, a);
  return saida;
};

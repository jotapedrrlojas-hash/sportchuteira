import { z } from "zod";

export const FPS = 30;
export const LARGURA = 1080;
export const ALTURA = 1920;

export const TIPOS_TAKE = {
  par: "Par inteiro",
  lateral: "Lateral",
  cabedal: "Cabedal e cadarço",
  solado: "Solado",
  calcanhar: "Calcanhar",
  palmilha: "Palmilha",
  giro: "Giro na mão",
  caixa: "Caixa e unboxing",
  vitrine: "Diante da vitrine",
  foto: "Foto",
  trilha: "Trilha sonora",
  outro: "Outro",
} as const;
export type TipoTake = keyof typeof TIPOS_TAKE;
const chavesTipo = Object.keys(TIPOS_TAKE) as [TipoTake, ...TipoTake[]];

export const TEMPLATES_ID = [
  "anuncio",
  "review",
  "vitrine",
  "unboxing",
  "comparacao",
] as const;
export type TemplateId = (typeof TEMPLATES_ID)[number];

export type Midia = {
  id: string;
  tipo: "video" | "imagem" | "audio";
  nome: string;
  url: string;
  mini: string | null;
  largura: number;
  altura: number;
  /** Segundos. Zero em imagens. */
  duracao: number;
  tamanho: number;
  origem: "fabrica" | "importada";
};

/** Um corte pronto para uso de uma mídia da biblioteca. */
export type Take = {
  id: string;
  nome: string;
  tipo: TipoTake;
  marca: string;
  modelo: string;
  inicio: number;
  duracao: number;
  zoom: number;
  px: number;
  py: number;
  mini: string | null;
  criadoEm: string;
  midia: Midia;
};

const fracao = z.number().min(0).max(1);
const enquadramento = {
  zoom: z.number().min(1).max(4),
  px: fracao,
  py: fracao,
};
const texto = (max: number) => z.string().max(max);

export const CorteSchema = z.object({
  nome: texto(80).min(1),
  tipo: z.enum(chavesTipo),
  marca: texto(40),
  modelo: texto(80),
  inicio: z.number().min(0),
  duracao: z.number().min(0),
  ...enquadramento,
});

export const TakeUsadoSchema = z.object({
  uid: texto(40).min(1),
  takeId: texto(40).min(1),
  inicio: z.number().min(0),
  duracao: z.number().min(0.3).max(60),
  ...enquadramento,
  rotulo: texto(60),
  lado: z.enum(["A", "B"]),
  /** A foto aparece toda, com o fundo dela continuando até a borda. Sem isto, ela preenche a tela e perde as laterais. */
  inteira: z.boolean().optional(),
});
export type TakeUsado = z.infer<typeof TakeUsadoSchema>;

const cor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const DadosSchema = z.object({
  template: z.enum(TEMPLATES_ID),
  takes: z.array(TakeUsadoSchema).max(30),
  textos: z.object({
    gancho: texto(80),
    apoio: texto(80),
    cta: texto(40),
    site: texto(60),
    ladoA: texto(40),
    ladoB: texto(40),
  }),
  oferta: z.object({
    ativa: z.boolean(),
    titulo: texto(40),
    linhas: z
      .array(
        z.object({
          rotulo: texto(20),
          centavos: z.number().int().min(0).max(99_999_999),
          /** Quantos pares este preço compra; só nos preços puxados da loja. */
          pares: z.number().int().min(1).max(3).optional(),
        }),
      )
      .max(3),
    freteGratis: z.boolean(),
    etiqueta: z.boolean(),
    duracao: z.number().min(1).max(8),
    /** Produto da loja de onde vieram os preços; conferido antes de renderizar. */
    loja: texto(160).optional(),
  }),
  trilha: z.object({
    takeId: texto(40).nullable(),
    volume: fracao,
  }),
  cores: z.object({ fundo: cor, destaque: cor, preco: cor }),
});
export type Dados = z.infer<typeof DadosSchema>;

export type Criativo = {
  id: string;
  nome: string;
  lote: string | null;
  criadoEm: string;
  atualizadoEm: string;
  dados: Dados;
};

export type TemplateSalvo = {
  id: string;
  nome: string;
  criadoEm: string;
  dados: Dados;
};

export type StatusTrabalho =
  | "fila"
  | "processando"
  | "concluido"
  | "erro"
  | "cancelado";

export type Trabalho = {
  id: string;
  nome: string;
  composicao: string;
  tipo: "video" | "imagem";
  /** Largura x altura do PNG; nulo nos vídeos. */
  formato: string | null;
  criativoId: string | null;
  imagemId: string | null;
  status: StatusTrabalho;
  etapa: string;
  progresso: number;
  quadros: number;
  totalQuadros: number;
  tentativas: number;
  erro: string | null;
  tamanho: number | null;
  duracao: number | null;
  mini: string | null;
  aprovacao: "pendente" | "aprovado" | "reprovado";
  criadoEm: string;
  iniciadoEm: string | null;
  terminadoEm: string | null;
};

export type Motor = {
  estado: "preparando" | "pronto" | "erro";
  progresso: number;
  erro: string | null;
};

export const VariacoesSchema = z.object({
  quantidade: z.number().int().min(1).max(20),
  ganchos: z.array(texto(80)).max(20),
  ctas: z.array(texto(40)).max(20),
  ordem: z.boolean(),
  ritmo: z.boolean(),
});
export type OpcoesVariacao = z.infer<typeof VariacoesSchema>;

/** O que a composição recebe: dados do criativo com as mídias resolvidas. */
export type TakeResolvido = TakeUsado & {
  url: string;
  midia: "video" | "imagem";
  largura: number;
  altura: number;
};
export type PropsCriativo = Omit<Dados, "takes" | "trilha"> & {
  takes: TakeResolvido[];
  trilha: { url: string | null; volume: number };
};

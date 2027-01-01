export type Produto = {
  /** Nome curto, em destaque. */
  nome: string;
  /** Linha de apoio. Só escreva o que a foto ou a ficha comprovam. */
  detalhe: string;
  /** Arquivo em public/produtos. */
  foto: string;
  /** Largura ÷ altura da foto, para o cartão respeitar a proporção real. */
  proporcao: number;
  /** Ponto da chuteira para onde a câmera se aproxima (ex.: "50% 60%"). */
  foco: string;
};

export type Oferta = {
  pares: 1 | 2;
  /** Preço em centavos: 14990 = R$ 149,90. */
  centavos: number;
};

export type IdProduto = string;

/** Trechos da locução original (ver src/locucao.ts). */
export type IdFala = "gancho" | "modelos" | "umPar" | "ouDupla";

export type Cena =
  /** Take original do vendedor. O trecho do vídeo é deduzido da fala que está tocando. */
  | { tipo: "vendedor"; duracao: number; titulo?: string; oferta?: Oferta }
  | {
      tipo: "produto";
      duracao: number;
      produto: IdProduto;
      movimento?: "aproxima" | "afasta";
    }
  | {
      tipo: "versus";
      duracao: number;
      produtos: [IdProduto, IdProduto];
      titulo: string;
    }
  | {
      tipo: "oferta";
      duracao: number;
      titulo: string;
      produtos: IdProduto[];
      ofertas: Oferta[];
      freteGratis?: boolean;
    }
  | {
      tipo: "cta";
      duracao: number;
      titulo: string;
      botao: string;
      ofertas: Oferta[];
      freteGratis?: boolean;
    };

export type Anuncio = {
  /** Vira o nome da composição e do MP4. Use letras, números e hífen. */
  id: string;
  cenas: Cena[];
  /** Qual fala entra e em que segundo do anúncio. */
  locucao: { fala: IdFala; em: number }[];
};

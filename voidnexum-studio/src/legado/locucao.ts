/**
 * Locução original do vídeo aprovado, dividida em trechos (segundos do arquivo).
 * `preco` é o que o vendedor diz em voz alta: a fala só toca se bater com a oferta.
 */
import type { Anuncio, Cena, IdFala, Oferta } from "./tipos";

export const FPS = 30;
export const VIDEO_ORIGINAL = "video/muse-aprovado.mp4";

type Fala = {
  de: number;
  ate: number;
  preco?: Oferta;
  legendas: { de: number; texto: string }[];
};

export const FALAS: Record<IdFala, Fala> = {
  gancho: {
    de: 0,
    ate: 2.95,
    legendas: [
      { de: 0.12, texto: "Pra quem tava esperando" },
      { de: 0.94, texto: "uma promoção boa" },
      { de: 1.72, texto: "pra começar o ano," },
      { de: 2.42, texto: "olha isso." },
    ],
  },
  modelos: {
    de: 2.97,
    ate: 4.49,
    legendas: [
      { de: 2.97, texto: "Separamos os modelos" },
      { de: 3.75, texto: "mais pedidos." },
    ],
  },
  umPar: {
    de: 4.5,
    ate: 7.1,
    preco: { pares: 1, centavos: 14990 },
    legendas: [
      { de: 4.5, texto: "Você escolhe" },
      { de: 5.6, texto: "um por R$ 149,90" },
    ],
  },
  ouDupla: {
    de: 7.11,
    ate: 9.98,
    preco: { pares: 2, centavos: 24990 },
    legendas: [
      { de: 7.11, texto: "ou monta sua dupla" },
      { de: 8.2, texto: "por R$ 249,90" },
    ],
  },
};

const ofertasDoAnuncio = (anuncio: Anuncio): Oferta[] =>
  anuncio.cenas.flatMap((c) =>
    c.tipo === "oferta" || c.tipo === "cta"
      ? c.ofertas
      : c.tipo === "vendedor" && c.oferta
        ? [c.oferta]
        : [],
  );

const q = (segundos: number) => Math.round(segundos * FPS);

export type FalaMontada = {
  id: IdFala;
  inicio: number;
  duracao: number;
  corteOrigem: number;
  legendas: { inicio: number; fim: number; texto: string }[];
};

export type CenaMontada = {
  cena: Cena;
  inicio: number;
  duracao: number;
  corteOrigem: number;
  precoEm: number;
};

/** Converte a lista de edição em quadros e garante que a boca do vendedor só fale o que ele disse. */
export const montar = (anuncio: Anuncio) => {
  const ofertas = ofertasDoAnuncio(anuncio);
  const precoConfere = (preco?: Oferta) =>
    !preco ||
    ofertas.some(
      (o) => o.pares === preco.pares && o.centavos === preco.centavos,
    );

  const falas: FalaMontada[] = anuncio.locucao
    .filter(({ fala }) => precoConfere(FALAS[fala].preco))
    .map(({ fala, em }) => {
      const f = FALAS[fala];
      const inicio = q(em);
      const fim = inicio + q(f.ate) - q(f.de);
      return {
        id: fala,
        inicio,
        duracao: fim - inicio,
        corteOrigem: q(f.de),
        legendas: f.legendas.map((l, i) => ({
          inicio: inicio + q(l.de) - q(f.de),
          fim: f.legendas[i + 1]
            ? inicio + q(f.legendas[i + 1].de) - q(f.de)
            : fim,
          texto: l.texto,
        })),
      };
    });

  const reserva = anuncio.cenas.flatMap((c) =>
    c.tipo === "produto"
      ? [c.produto]
      : c.tipo === "versus" || c.tipo === "oferta"
        ? c.produtos
        : [],
  )[0];

  let segundos = 0;
  const cenas: CenaMontada[] = anuncio.cenas.map((cena) => {
    const inicio = q(segundos);
    segundos += cena.duracao;
    const duracao = q(segundos) - inicio;
    if (cena.tipo !== "vendedor")
      return { cena, inicio, duracao, corteOrigem: 0, precoEm: 0 };

    // O vídeo do vendedor herda o ponto exato da fala que está tocando: sincronia garantida.
    const fala = falas.find(
      (f) => f.inicio <= inicio && f.inicio + f.duracao >= inicio + duracao - 1,
    );
    if (fala) {
      // O preço entra na tela junto com a fala do valor.
      const valor = fala.legendas.find((l) => l.texto.includes("R$"));
      const precoEm = valor ? Math.max(0, valor.inicio - inicio) : 0;
      return {
        cena,
        inicio,
        duracao,
        corteOrigem: fala.corteOrigem + inicio - fala.inicio,
        precoEm,
      };
    }

    // Sem fala compatível (ex.: preço mudou), mostra a foto real do produto no lugar.
    if (!reserva)
      throw new Error(
        `${anuncio.id}: cena do vendedor sem fala compatível e sem produto de reserva.`,
      );
    return {
      cena: { tipo: "produto", duracao: cena.duracao, produto: reserva },
      inicio,
      duracao,
      corteOrigem: 0,
      precoEm: 0,
    };
  });

  return { falas, cenas, total: q(segundos) };
};

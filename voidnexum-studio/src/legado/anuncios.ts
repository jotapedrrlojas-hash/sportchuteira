/**
 * LISTA DE EDIÇÃO — para gerar novas versões, altere só este arquivo.
 *
 * 1. Cadastre a foto do modelo em public/produtos e em PRODUTOS.
 * 2. Mude os preços em UM_PAR / DOIS_PARES (em centavos).
 * 3. Copie um bloco de ANUNCIOS, troque o id, os produtos e os textos.
 *
 * Se o preço mudar, a fala que diz o preço antigo sai sozinha (ver locucao.ts).
 */
import type { Anuncio, Oferta, Produto } from "./tipos";

export const SITE = "sportschuteiras.com";
export const SLOGAN = "O futebol começa nos seus pés.";

export const UM_PAR: Oferta = { pares: 1, centavos: 14990 };
export const DOIS_PARES: Oferta = { pares: 2, centavos: 24990 };

export const PRODUTOS: Record<string, Produto> = {
  nikeAmarela: {
    nome: "Nike amarela",
    detalhe: "Mercurial · Meu Jogo",
    foto: "nike-amarela.jpg",
    proporcao: 1280 / 1592,
    foco: "55% 55%",
  },
  pumaAmarela: {
    nome: "Puma amarela",
    detalhe: "Detalhes em laranja e verde",
    foto: "puma-amarela.jpg",
    proporcao: 1400 / 1850,
    foco: "50% 45%",
  },
  messi: {
    nome: "Messi",
    detalhe: "adidas · El Último Tango",
    foto: "messi.jpg",
    proporcao: 948 / 1184,
    foco: "65% 50%",
  },
  cr7: {
    nome: "CR7",
    detalhe: "Nike Mercurial vermelha",
    foto: "cr7.jpg",
    proporcao: 1,
    foco: "50% 35%",
  },
};

export const ANUNCIOS: Anuncio[] = [
  {
    id: "01-neymar-nike-vs-puma",
    locucao: [
      { fala: "gancho", em: 0 },
      { fala: "modelos", em: 4.1 },
      { fala: "umPar", em: 7.6 },
    ],
    cenas: [
      { tipo: "vendedor", duracao: 2.28, titulo: "Neymar: Nike ou Puma?" },
      { tipo: "produto", duracao: 1.82, produto: "nikeAmarela" },
      {
        tipo: "produto",
        duracao: 1.8,
        produto: "pumaAmarela",
        movimento: "afasta",
      },
      {
        tipo: "versus",
        duracao: 1.7,
        produtos: ["nikeAmarela", "pumaAmarela"],
        titulo: "Qual é a sua?",
      },
      {
        tipo: "oferta",
        duracao: 2.8,
        titulo: "Escolha a sua",
        produtos: ["nikeAmarela", "pumaAmarela"],
        ofertas: [UM_PAR],
      },
      {
        tipo: "cta",
        duracao: 2.5,
        titulo: "Nike ou Puma?",
        botao: "Escolha a sua",
        ofertas: [UM_PAR],
      },
    ],
  },
  {
    id: "02-messi-vs-cr7",
    locucao: [
      { fala: "gancho", em: 0 },
      { fala: "modelos", em: 3.9 },
      { fala: "ouDupla", em: 5.7 },
    ],
    cenas: [
      {
        tipo: "versus",
        duracao: 2.1,
        produtos: ["messi", "cr7"],
        titulo: "Messi ou CR7?",
      },
      { tipo: "produto", duracao: 1.8, produto: "messi" },
      { tipo: "produto", duracao: 1.8, produto: "cr7", movimento: "afasta" },
      {
        tipo: "vendedor",
        duracao: 2.86,
        titulo: "Leve a dupla",
        oferta: DOIS_PARES,
      },
      {
        tipo: "oferta",
        duracao: 2.7,
        titulo: "Dupla de craques",
        produtos: ["messi", "cr7"],
        ofertas: [DOIS_PARES],
      },
      {
        tipo: "cta",
        duracao: 2.5,
        titulo: "Dupla de craques",
        botao: "Monte sua dupla",
        ofertas: [DOIS_PARES],
      },
    ],
  },
  {
    id: "03-oferta-1-par",
    locucao: [
      { fala: "gancho", em: 0 },
      { fala: "modelos", em: 2.97 },
      { fala: "umPar", em: 4.5 },
    ],
    cenas: [
      { tipo: "vendedor", duracao: 2.28, titulo: "Promoção de ano novo" },
      { tipo: "produto", duracao: 1.02, produto: "nikeAmarela" },
      { tipo: "produto", duracao: 1, produto: "cr7", movimento: "afasta" },
      { tipo: "produto", duracao: 1, produto: "pumaAmarela" },
      {
        tipo: "oferta",
        duracao: 3.4,
        titulo: "Seu par por",
        produtos: ["nikeAmarela"],
        ofertas: [UM_PAR],
      },
      {
        tipo: "cta",
        duracao: 2.8,
        titulo: "Garanta seu par",
        botao: "Comprar agora",
        ofertas: [UM_PAR],
      },
    ],
  },
  {
    id: "04-oferta-completa",
    locucao: [
      { fala: "gancho", em: 0 },
      { fala: "modelos", em: 2.97 },
      { fala: "umPar", em: 4.5 },
      { fala: "ouDupla", em: 7.11 },
    ],
    cenas: [
      { tipo: "vendedor", duracao: 2.28, titulo: "Promoção de ano novo" },
      { tipo: "produto", duracao: 1.02, produto: "messi" },
      { tipo: "produto", duracao: 1, produto: "cr7", movimento: "afasta" },
      { tipo: "produto", duracao: 1, produto: "pumaAmarela" },
      {
        tipo: "oferta",
        duracao: 1.81,
        titulo: "Leve um par",
        produtos: ["pumaAmarela"],
        ofertas: [UM_PAR],
      },
      {
        tipo: "vendedor",
        duracao: 2.86,
        titulo: "Ou monte sua dupla",
        oferta: DOIS_PARES,
      },
      {
        tipo: "oferta",
        duracao: 2.7,
        titulo: "Um par ou a dupla",
        produtos: ["messi", "cr7"],
        ofertas: [UM_PAR, DOIS_PARES],
        freteGratis: true,
      },
      {
        tipo: "cta",
        duracao: 2.3,
        titulo: "Aproveite agora",
        botao: "Escolha a sua",
        ofertas: [UM_PAR, DOIS_PARES],
        freteGratis: true,
      },
    ],
  },
];

import type { TipoTake } from "../compartilhado/tipos.ts";
import { rodar, um } from "./banco.ts";
import { criarTake, registrarMidia } from "./midia.ts";

type Corte = [
  nome: string,
  tipo: TipoTake,
  inicio: number,
  quadros: number,
  recorte?: [x: number, y: number, largura: number],
];
const V = "video/referencias";
/**
 * Os mesmos trechos e recortes das composições prontas (quadros a 30 fps, base
 * 720×1280). Fora deles há textos e marcas gravados na imagem original.
 */
const VIDEOS: [string, string, string, string, Corte[]][] = [
  [
    `${V}/soccer.mp4`,
    "Macro em fundo preto",
    "Nike",
    "Mercurial Vini Jr. laranja",
    [
      ["Lateral e par", "lateral", 5, 53],
      ["Cadarço", "cabedal", 59, 54],
      ["Lateral em macro", "lateral", 115, 47],
      ["Calcanhar", "calcanhar", 164, 44],
      ["Solado", "solado", 210, 68],
      ["Giro na mão", "giro", 281, 62],
      ["Par no gramado", "par", 346, 42],
    ],
  ],
  [
    `${V}/loop-mao.mp4`,
    "Loop na mão",
    "Nike",
    "Mercurial Vini Jr. laranja",
    [["Giro completo em loop", "giro", 0, 276, [50, 210, 600]]],
  ],
  [
    `${V}/puma.mp4`,
    "Par ao ar livre",
    "Puma",
    "Future amarela",
    [
      ["Par na mão", "par", 116, 40, [110, 300, 550]],
      ["Travas", "solado", 199, 35],
      ["Palmilha", "palmilha", 235, 38],
      ["Lateral com logo", "lateral", 274, 35],
      ["Solado", "solado", 310, 33],
      ["Par contra o céu", "par", 345, 69],
    ],
  ],
  [
    `${V}/sdm.mp4`,
    "Unboxing na mesa",
    "Puma",
    "Future amarela",
    [
      ["Abrindo a caixa", "caixa", 26, 33, [120, 0, 544]],
      ["Par na caixa", "caixa", 59, 63, [120, 0, 544]],
      ["Par fora da caixa", "par", 124, 38, [120, 0, 544]],
      ["Cadarço de perto", "cabedal", 164, 32, [60, 0, 544]],
      ["Apresentação", "giro", 200, 60, [90, 0, 544]],
      ["Cabedal", "cabedal", 330, 50, [150, 0, 544]],
      ["Lateral", "lateral", 560, 58, [0, 0, 544]],
      ["Lateral com logo", "lateral", 700, 42, [0, 0, 544]],
      ["Travas", "solado", 1073, 74, [60, 0, 544]],
    ],
  ],
  [
    `${V}/loop-vitrine.mp4`,
    "Par diante da prateleira",
    "adidas",
    "F50 Lamine Yamal",
    [
      ["Volta completa do par", "vitrine", 0, 192, [50, 160, 630]],
      ["Lateral do par", "lateral", 60, 72, [50, 160, 630]],
      ["Solas", "solado", 0, 30, [50, 160, 630]],
    ],
  ],
  [
    `${V}/linye.mp4`,
    "Review sobre as caixas",
    "Nike",
    "Mercurial Superfly vermelha",
    [
      ["Par visto de cima", "par", 10, 75],
      ["Cabedal", "cabedal", 216, 130],
      ["Solado", "solado", 482, 100],
      ["Calcanhar", "calcanhar", 688, 85],
      ["Par em quadro", "par", 799, 55],
    ],
  ],
  [
    `${V}/vini-preta.mp4`,
    "Estúdio claro",
    "Nike",
    "Mercurial Vini Jr. preta",
    [
      ["Cadarço", "cabedal", 8, 35],
      ["Calcanhar", "calcanhar", 48, 34],
      ["Palmilha", "palmilha", 82, 49],
      ["Lateral", "lateral", 131, 67],
      ["Giro até o solado", "giro", 198, 110],
      ["Solado iridescente", "solado", 308, 53],
    ],
  ],
  [
    `${V}/vini-par.mp4`,
    "Estúdio claro, final",
    "Nike",
    "Mercurial Vini Jr. preta",
    [["Par inteiro", "par", 0, 102]],
  ],
  [
    `${V}/mbappe-solado.mp4`,
    "Par pelo cano",
    "Nike",
    "Mercurial Mbappé roxa",
    [
      ["Calcanhares", "calcanhar", 4, 40],
      ["Solas e travas", "solado", 85, 100],
      ["Lateral do par", "lateral", 250, 110],
    ],
  ],
  [
    `${V}/mbappe-loja.mp4`,
    "Na loja",
    "Nike",
    "Mercurial Mbappé roxa",
    [
      ["Par diante das prateleiras", "vitrine", 0, 44],
      ["Solas do par", "solado", 52, 30],
      ["Lateral na mão", "giro", 205, 30],
      ["Solado", "solado", 245, 58],
      ["Calcanhar", "calcanhar", 326, 34],
      ["Lateral KM", "lateral", 364, 76],
      ["Textura do cabedal", "cabedal", 464, 64],
    ],
  ],
  [
    `${V}/escolha-um-seq.mp4`,
    "No gramado",
    "Nike",
    "Mercurial Superfly",
    [
      ["Vermelha na mão", "giro", 0, 119, [80, 268, 569]],
      ["Branca na mão", "giro", 121, 179, [80, 268, 569]],
    ],
  ],
  [
    `${V}/field-a.mp4`,
    "Diante das caixas",
    "Nike",
    "Mercurial Vapor 17 Vini Jr.",
    [
      ["Lateral", "lateral", 10, 80],
      ["Giro na mão", "giro", 130, 120],
      ["Lateral de perto", "lateral", 310, 80],
      ["Cabedal", "cabedal", 610, 100],
      ["Solado", "solado", 728, 120],
      ["Par na mão", "par", 1075, 24],
    ],
  ],
];
const FOTOS: [string, string, string][] = [
  ["nike-amarela.jpg", "Nike", "Mercurial amarela"],
  ["nike-amarela-lateral.jpg", "Nike", "Mercurial amarela"],
  ["puma-amarela.jpg", "Puma", "Future amarela"],
  ["messi.jpg", "adidas", "Messi El Último Tango"],
  ["cr7.jpg", "Nike", "Mercurial CR7 vermelha"],
  ["mbappe.jpg", "Nike", "Mercurial Mbappé roxa"],
  ["vini.jpg", "Nike", "Mercurial Vini Jr. preta"],
];
const TRILHAS = [
  ["06-macro-premium-organico", "Macro premium"],
  ["07-loop-na-mao-organico", "Loop na mão"],
  ["08-revelacao-organico", "Revelação"],
  ["09-unboxing-organico", "Unboxing"],
  ["10-vitrine-organico", "Vitrine"],
  ["11-review-rapido-v2-organico", "Review rápido"],
  ["12-escolha-um-organico", "Escolha um"],
  ["13-detalhes-premium-organico", "Detalhes premium"],
  ["14-vitrine-loja-organico", "Vitrine da loja"],
  ["15-solado-360-organico", "Solado 360"],
];

const inteiro = { zoom: 1, px: 0.5, py: 0.5 };
const enquadrar = (r?: [number, number, number]) => {
  if (!r) return inteiro;
  const [x, y, l] = r;
  const sobraX = 720 - l;
  const sobraY = 1280 - (l * 16) / 9;
  const f = (v: number, s: number) =>
    s > 0.5 ? Math.min(1, Math.max(0, v / s)) : 0.5;
  return { zoom: 720 / l, px: f(x, sobraX), py: f(y, sobraY) };
};

/** Cataloga a mídia da fábrica uma única vez, sem copiar nem mover arquivos. */
export const semear = async () => {
  const CHAVE = "fabrica-catalogada";
  if (um("SELECT 1 FROM ajustes WHERE chave = ?", CHAVE)) return;
  // Uma tentativa interrompida recomeça do zero, sem duplicar.
  rodar("DELETE FROM midias WHERE origem = 'fabrica'");
  for (const [arq, titulo] of TRILHAS) {
    const m = await registrarMidia(
      `/fabrica/sons/referencias/${arq}.wav`,
      titulo,
      "fabrica",
      null,
    );
    await criarTake(m.id, {
      nome: titulo,
      tipo: "trilha",
      marca: "",
      modelo: "",
      inicio: 0,
      duracao: m.duracao,
      ...inteiro,
    });
  }
  for (const [arq, marca, modelo] of FOTOS) {
    const m = await registrarMidia(
      `/fabrica/produtos/${arq}`,
      modelo,
      "fabrica",
      null,
    );
    await criarTake(m.id, {
      nome: `Foto ${modelo}`,
      tipo: "foto",
      marca,
      modelo,
      inicio: 0,
      duracao: 0,
      ...inteiro,
    });
  }
  for (const [arq, titulo, marca, modelo, cortes] of VIDEOS) {
    const m = await registrarMidia(`/fabrica/${arq}`, titulo, "fabrica", null);
    for (const [nome, tipo, inicio, quadros, recorte] of cortes)
      await criarTake(m.id, {
        nome,
        tipo,
        marca,
        modelo,
        inicio: inicio / 30,
        duracao: Math.min(quadros / 30, m.duracao - inicio / 30),
        ...enquadrar(recorte),
      });
  }
  rodar("INSERT INTO ajustes VALUES (?, ?)", CHAVE, new Date().toISOString());
};

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ajustarDuracao,
  duracaoTotal,
  encaixe,
  fotoLarga,
  gerarVariacoes,
  linhaDoTempo,
  resolver,
} from "../compartilhado/montagem.ts";
import { novoCriativo } from "../compartilhado/templates.ts";
import { DadosSchema, TEMPLATES_ID } from "../compartilhado/tipos.ts";
import type { Take, TipoTake } from "../compartilhado/tipos.ts";

const take = (id: string, tipo: TipoTake, duracao = 3): Take => ({
  ...{ id, nome: id, tipo, marca: "Nike", modelo: "X", inicio: 0, duracao },
  ...{ zoom: 1, px: 0.5, py: 0.5, mini: null, criadoEm: "" },
  midia: {
    ...{ id: `m${id}`, tipo: "video", nome: id, url: `/midia/${id}.mp4` },
    ...{ mini: null, largura: 720, altura: 1280, duracao, tamanho: 1 },
    origem: "importada",
  },
});
const A = [
  take("1", "lateral"),
  take("2", "solado"),
  take("3", "cabedal"),
  take("4", "par"),
];
const B = [take("5", "lateral"), take("6", "solado")];
const mapa = new Map([...A, ...B].map((t) => [t.id, t]));
const criar = (id: (typeof TEMPLATES_ID)[number]) =>
  novoCriativo(id, { nome: "A", takes: A }, { nome: "B", takes: B });
const opcoes = {
  quantidade: 3,
  ganchos: [],
  ctas: [],
  ordem: false,
  ritmo: false,
};

test("todo template nasce válido e com takes da biblioteca", () => {
  for (const id of TEMPLATES_ID) {
    const d = DadosSchema.parse(criar(id));
    assert.ok(d.takes.length >= 2, id);
    assert.equal(resolver(d, mapa).takes.length, d.takes.length);
  }
});

test("os takes encostam um no outro, sem quadro vazio", () => {
  const l = linhaDoTempo(criar("comparacao"));
  assert.ok(
    l.abertura <= l.takes[0].duracao && l.abertura <= l.takes[1].duracao,
  );
  let fim = l.abertura;
  for (const t of l.takes) {
    assert.equal(t.de, fim);
    fim += t.duracao;
  }
  assert.equal(l.ofertaDe, fim);
  assert.equal(l.total, fim + l.oferta);
});

test("a duração pedida é respeitada sem passar do material gravado", () => {
  const d = criar("anuncio");
  assert.ok(Math.abs(duracaoTotal(ajustarDuracao(d, 12, mapa)) - 12) < 0.05);
  const c = criar("comparacao");
  assert.ok(Math.abs(duracaoTotal(ajustarDuracao(c, 11, mapa)) - 11) < 0.1);
  const longo = ajustarDuracao(d, 120, mapa);
  assert.ok(longo.takes.every((t) => t.duracao <= 3.001));
  const curto = ajustarDuracao(d, 1, mapa);
  assert.ok(curto.takes.every((t) => t.duracao >= 0.499));
});

test("as variações são diferentes entre si e do original", () => {
  const d = criar("anuncio");
  const v = gerarVariacoes(
    d,
    { ...opcoes, ganchos: ["a", "b", "c"], ctas: ["x", "y"], ordem: true },
    mapa,
  );
  assert.equal(v.length, 3);
  assert.equal(new Set(v.map((x) => x.dados.textos.gancho)).size, 3);
  const muitas = gerarVariacoes(
    d,
    { ...opcoes, quantidade: 20, ordem: true, ritmo: true },
    mapa,
  );
  const chaves = muitas.map((x) =>
    JSON.stringify(x.dados.takes.map((t) => [t.uid, t.duracao])),
  );
  assert.equal(new Set(chaves).size, muitas.length);
  assert.equal(muitas.length, 11); // 4 ordens × 3 ritmos − original
});

test("sem opções para variar, não inventa cópias", () => {
  assert.equal(gerarVariacoes(criar("vitrine"), opcoes, mapa).length, 0);
});

test("a foto inteira cabe no quadro, e só a larga oferece a opção", () => {
  const foto = { largura: 1000, altura: 1000, zoom: 1, px: 0.5, py: 0.5 };
  assert.deepEqual(encaixe(foto, 1920), {
    ...{ left: 0, top: 420, width: 1080, height: 1080 },
  });
  // Na tela dividida, quem manda é a altura.
  assert.deepEqual(encaixe(foto, 956), {
    ...{ left: 62, top: 0, width: 956, height: 956 },
  });
  assert.ok(fotoLarga({ tipo: "imagem", largura: 1000, altura: 1000 }));
  assert.ok(!fotoLarga({ tipo: "imagem", largura: 1080, altura: 1920 }));
  assert.ok(!fotoLarga({ tipo: "video", largura: 1000, altura: 1000 }));
});

test("take removido da biblioteca impede o render, mas não a prévia", () => {
  const d = criar("review");
  const semUm = new Map([...mapa].filter(([id]) => id !== d.takes[0].takeId));
  assert.throws(() => resolver(d, semUm), /não está mais na biblioteca/);
  assert.equal(resolver(d, semUm, true).takes.length, d.takes.length - 1);
});

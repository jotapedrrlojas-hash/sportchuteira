import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import {
  gerarVariacoesImagem,
  IDS_IMAGEM,
  ImagemSchema,
  loteCraques,
  novaImagem,
  pendencia,
  PRODUTOS_LOTE,
} from "../compartilhado/imagens.ts";

const lote = loteCraques();
const p = (i: number) => ({ ...PRODUTOS_LOTE[i], uid: `p${i}` });
const opcoes = {
  quantidade: 3,
  titulos: [],
  ctas: [],
  produtos: [],
  arranjo: false,
  ordem: false,
};

test("o lote dos craques tem 12 peças válidas, três por template", () => {
  assert.equal(lote.length, 12);
  for (const { nome, dados } of lote) {
    ImagemSchema.parse(dados);
    assert.equal(pendencia(dados), null, nome);
    for (const x of dados.produtos)
      assert.ok(existsSync(`.${x.foto}`), `falta ${x.foto}`);
  }
  for (const t of IDS_IMAGEM)
    assert.equal(lote.filter((x) => x.dados.template === t).length, 3);
});

test("peça sem produto, sem preço ou com nome vazio não sai", () => {
  for (const t of IDS_IMAGEM) assert.ok(pendencia(novaImagem(t)));
  const semPreco = { ...p(0), centavos: null };
  assert.match(
    pendencia(novaImagem("individual", [semPreco]))!,
    /preço do par/,
  );
  assert.equal(pendencia(novaImagem("premium", [semPreco])), null);
  assert.ok(
    pendencia(novaImagem("premium", [semPreco], { mostrarPreco: true })),
  );
  assert.ok(
    pendencia(novaImagem("craques", [p(0), { ...p(1), craque: "", nome: "" }])),
  );
});

test("a dupla exige um total menor que a soma dos pares", () => {
  const dupla = (combo: number | null) =>
    pendencia(novaImagem("dupla", [p(1), p(3)], { combo }));
  assert.match(dupla(null)!, /dois pares/);
  assert.match(dupla(29980)!, /menor que a soma/);
  assert.equal(dupla(23981), null);
});

test("foto de fora do estúdio é recusada", () => {
  for (const foto of [
    "https://exemplo.com/a.jpg",
    "file:///c:/a.jpg",
    "/api/x",
    "/midia/../estudio.db",
  ])
    assert.ok(
      !ImagemSchema.safeParse(novaImagem("premium", [{ ...p(0), foto }]))
        .success,
      foto,
    );
});

test("variar o produto leva junto o preço dele", () => {
  const v = gerarVariacoesImagem(novaImagem("individual", [p(0)]), {
    ...opcoes,
    produtos: [p(3), p(4), p(5)],
  });
  assert.deepEqual(
    v.map((x) => x.dados.produtos[0].centavos),
    [14990, 14900, 45960],
  );
});

test("as variações são únicas e nunca trocam os produtos da dupla", () => {
  const d = novaImagem("dupla", [p(1), p(3)], { combo: 23981 });
  const v = gerarVariacoesImagem(d, {
    ...opcoes,
    quantidade: 20,
    titulos: ["a", "b"],
    ordem: true,
    arranjo: true,
  });
  assert.equal(v.length, 12); // 2 títulos × 2 ordens × 3 arranjos
  assert.equal(new Set(v.map((x) => JSON.stringify(x.dados))).size, 12);
  for (const x of v) {
    assert.equal(x.dados.combo, 23981);
    assert.deepEqual(x.dados.produtos.map((y) => y.uid).sort(), ["p1", "p3"]);
  }
  assert.equal(gerarVariacoesImagem(d, opcoes).length, 0);
});

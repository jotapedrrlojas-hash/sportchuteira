import assert from "node:assert/strict";
import { test } from "node:test";
import {
  conferirPeca,
  enderecoLoja,
  filtrarCatalogo,
  idDaLoja,
  SEM_FILTRO_CATALOGO,
  totalDoPedido,
} from "../compartilhado/catalogo.ts";
import type { ItemCatalogo, Regra } from "../compartilhado/catalogo.ts";
import { novaImagem, PRODUTOS_LOTE } from "../compartilhado/imagens.ts";
import { lerPagina } from "../servidor/loja.ts";

const DUPLA: Regra[] = [
  { q: 2, s: 15000, b: "fixed", v: 5999 },
  { q: 3, s: 30000, b: "fixed", v: 11999 },
];
const item = (
  id: string,
  centavos: number | null,
  extra: Partial<ItemCatalogo> = {},
): ItemCatalogo => ({
  ...{ id, nome: `Nike ${id}`, marca: "Nike", categoria: "Campo" },
  ...{ cor: "Preta e dourada", craques: [], centavos, de: null, varia: false },
  ...{ numeracoes: ["40"], fotos: [], regras: DUPLA, promocoes: [] },
  ...{ outroDesconto: false, lidoEm: "", ...extra },
});
const peca = (id: string, centavos: number | null) => ({
  ...PRODUTOS_LOTE[0],
  ...{ uid: id, nome: id, origem: enderecoLoja(id), centavos },
});
const loja =
  (...l: ItemCatalogo[]) =>
  (id: string) =>
    l.find((i) => i.id === id) ?? null;

test("o total segue a regra da loja: só o maior desconto, sem somar", () => {
  assert.equal(totalDoPedido([item("a", 14990), item("b", 14990)]), 23981);
  assert.equal(totalDoPedido(Array(3).fill(item("a", 14900))), 32701);
  assert.equal(totalDoPedido([item("a", 14990)]), 14990);
  assert.equal(totalDoPedido([item("a", 7000), item("b", 7000)]), 14000);
  // Só um dos dois participa: não há dois itens na promoção.
  assert.equal(
    totalDoPedido([item("a", 14990), item("b", 14990, { regras: [] })]),
    29980,
  );
  const fechado: Regra[] = [{ q: 2, s: 0, b: "bundle", v: 25000 }];
  assert.equal(
    totalDoPedido([
      item("a", 20000, { regras: fechado }),
      item("b", 15000, { regras: fechado }),
    ]),
    25000,
  );
});

test("preço diferente, esgotado ou fora da loja impede a peça", () => {
  const d = novaImagem("individual", [peca("a", 9900)]);
  const r = conferirPeca(d, loja(item("a", 14900)));
  assert.match(
    r.erros[0],
    /custa R\$\s149,00 na loja, e a peça mostra R\$\s99/,
  );
  assert.equal(r.corrigida.produtos[0].centavos, 14900);
  assert.equal(d.produtos[0].centavos, 9900, "a peça original não muda");
  assert.match(conferirPeca(d, loja(item("a", null))).erros[0], /esgotado/);
  assert.match(conferirPeca(d, loja()).erros[0], /não está mais na loja/);
  assert.deepEqual(conferirPeca(r.corrigida, loja(item("a", 14900))).erros, []);
});

test("a dupla só passa com o total que o carrinho cobra", () => {
  const d = (combo: number | null) =>
    novaImagem("dupla", [peca("a", 14990), peca("b", 14990)], { combo });
  const l = loja(item("a", 14990), item("b", 14990));
  assert.deepEqual(conferirPeca(d(23981), l).erros, []);
  for (const combo of [null, 19990, 23980, 29980]) {
    const r = conferirPeca(d(combo), l);
    assert.match(r.erros[0], /239,81 no carrinho/);
    assert.equal(r.corrigida.combo, 23981);
  }
  const sem = loja(item("a", 14990), item("b", 14990, { regras: [] }));
  const r = conferirPeca(d(23981), sem);
  assert.match(r.erros[0], /não dá desconto/);
  assert.equal(r.corrigida.combo, null);
  const outro = loja(
    item("a", 14990),
    item("b", 14990, { outroDesconto: true }),
  );
  assert.match(conferirPeca(d(23981), outro).erros[0], /não sabe calcular/);
  const digitada = novaImagem(
    "dupla",
    [peca("a", 14990), { ...peca("b", 14990), origem: "take:1" }],
    { combo: 100 },
  );
  assert.match(conferirPeca(digitada, l).erros[0], /escolhidos no catálogo/);
});

test("busca e filtros se combinam e ignoram acento", () => {
  const l = [
    item("a", 1, { nome: "Nike Vapor", craques: ["Mbappé"] }),
    item("b", 1, { nome: "Puma Future", marca: "Puma", cor: "Azul" }),
    item("c", null, { nome: "Nike Phantom" }),
  ];
  const ids = (f: object) =>
    filtrarCatalogo(l, { ...SEM_FILTRO_CATALOGO, ...f }).map((i) => i.id);
  assert.deepEqual(ids({}), ["a", "b"]);
  assert.deepEqual(ids({ disponiveis: false }), ["a", "b", "c"]);
  assert.deepEqual(ids({ busca: "MBAPPE dourada" }), ["a"]);
  assert.deepEqual(ids({ craque: "Mbappé" }), ["a"]);
  assert.deepEqual(ids({ cor: "Azul", marca: "Puma" }), ["b"]);
  assert.deepEqual(ids({ cor: "Azul", marca: "Nike" }), []);
  assert.deepEqual(ids({ modelo: "Nike Vapor", categoria: "Campo" }), ["a"]);
});

const pagina = (numeros: string, ofertas = "", ficha = "x") =>
  `<script type="application/ld+json">{"@type":"Product","name":"Nike &amp; X","sku":"${ficha}","category":"Campo","brand":{"name":"Nike"}}</script>` +
  `<img src="/img/720/menu/capa.jpg"><div class="gallery"><img src="/img/720/fotos/x/1.jpg"><img src="/img/240/fotos/x/1.jpg"><img src="/img/720/fotos/x/2.jpg"></div>` +
  `<h1 class="pdp-title">Nike</h1><p class="product-color">Cor: <strong>Preta &amp; azul</strong></p><p class="was"><span>De <del>R$ 1.299,90</del></span></p><p class="big-price">R$ 149,00</p>` +
  `<section class="pdp-offers">${ofertas}</section><form id="comprar">${numeros}</form><img src="/img/720/fotos/outro/1.jpg">`;
const num = (n: number, cents: number | null) =>
  `<label class="size-option${cents ? "" : " is-out"}"><input type="radio" name="variante" value="${n}|Preta"${cents ? ` data-cents="${cents}"` : " disabled"}><span>${n}</span></label>`;

test("a página do produto é lida sem adivinhar nada", () => {
  const volume = `<div data-volume="${JSON.stringify(DUPLA).replaceAll('"', "&quot;")}"></div>`;
  const f = lerPagina(
    "x",
    pagina(num(38, null) + num(39, 15900) + num(40, 14900), volume),
  );
  assert.deepEqual(
    [f.centavos, f.de, f.varia, f.cor, f.numeracoes],
    [14900, 129990, true, "Preta & azul", ["39", "40"]],
  );
  assert.deepEqual(f.fotos, ["fotos/x/1.jpg", "fotos/x/2.jpg"]);
  assert.deepEqual(f.regras, DUPLA);
  assert.equal(f.outroDesconto, false);
  assert.equal(lerPagina("x", pagina(num(38, null))).centavos, null);
  const texto = "<ul><li>Na compra de 1 item, ganhe 10% de desconto</li></ul>";
  assert.equal(
    lerPagina("x", pagina(num(40, 14900), texto)).outroDesconto,
    true,
  );
  assert.throws(() => lerPagina("x", "<html></html>"), /ficha do produto/);
  assert.throws(
    () => lerPagina("x", pagina(num(40, 14900), "", "y")),
    /ficha do produto/,
  );
});

test("só endereço de produto da loja conta como produto da loja", () => {
  assert.equal(idDaLoja(PRODUTOS_LOTE[0].origem)?.startsWith("campo-"), true);
  assert.equal(idDaLoja("take:1"), null);
  assert.equal(idDaLoja("https://outra.com/produto/x"), null);
});

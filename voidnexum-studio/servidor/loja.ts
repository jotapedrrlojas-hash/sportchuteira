import type { ItemCatalogo, Regra } from "../compartilhado/catalogo.ts";
import { LOJA } from "../compartilhado/catalogo.ts";

/** Falha de rede ou da loja: não diz nada sobre o produto. */
export class LojaForaDoAr extends Error {}

/** Só leitura: o estúdio apenas abre páginas públicas da loja, sem login nem carrinho. */
export const buscar = async (caminho: string, tentativas = 3) => {
  for (let n = 1; ; n++) {
    let motivo = "A loja não respondeu.";
    let espera = n * 1500;
    try {
      const r = await fetch(LOJA + caminho, {
        headers: { "User-Agent": "EstudioDeCriativos/1.0 (somente leitura)" },
        signal: AbortSignal.timeout(30_000),
      });
      // O corpo ainda pode falhar no meio: é lido aqui dentro.
      if (r.ok || r.status === 404)
        return { status: r.status, corpo: Buffer.from(await r.arrayBuffer()) };
      motivo = `A loja respondeu com erro ${r.status}.`;
      if (r.status === 429)
        espera = (Number(r.headers.get("retry-after")) || 20) * 1000;
      else if (r.status < 500) n = tentativas;
    } catch {
      /* rede ou tempo esgotado: tenta de novo */
    }
    if (n >= tentativas) throw new LojaForaDoAr(motivo);
    await new Promise((ok) => setTimeout(ok, Math.min(espera, 60_000)));
  }
};
export const pagina = async (caminho: string, tentativas?: number) => {
  const { status, corpo } = await buscar(caminho, tentativas);
  return status === 404 ? null : corpo.toString("utf8");
};

const ENTIDADES: Record<string, string> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " },
};
const limpo = (s: string) =>
  s
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#?\w+);/g, (t, k: string) => ENTIDADES[k] ?? t)
    .replace(/\s+/g, " ")
    .trim();
const emCentavos = (s: string) => {
  const n = Number(s.replace(/[^\d,]/g, "").replace(",", "."));
  return n > 0 ? Math.round(n * 100) : null;
};
const quantos = (s: string, r: RegExp) => [...s.matchAll(r)].length;

/** Lê a página do produto. Lança quando o formato não é o esperado, para nunca gravar preço adivinhado. */
export const lerPagina = (
  id: string,
  html: string,
): Omit<ItemCatalogo, "craques"> => {
  const ruim = (o: string) => new Error(`Página de ${id} sem ${o}.`);
  const ficha = [
    ...html.matchAll(
      /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ]
    .map(
      (m) =>
        JSON.parse(m[1]) as {
          "@type"?: string;
          name?: string;
          sku?: string;
          category?: string;
          brand?: { name?: string };
        },
    )
    .find((x) => x["@type"] === "Product");
  if (!ficha?.name || ficha.sku !== id) throw ruim("ficha do produto");

  // Blocos da própria página: produtos relacionados, mais abaixo, ficam de fora.
  const galeria = html.indexOf('class="gallery"');
  const inicio = html.indexOf('class="pdp-title"');
  const compra = html.indexOf('id="comprar"');
  const fim = html.indexOf("</form>", compra);
  if (galeria < 0 || inicio < galeria || compra < inicio || fim < 0)
    throw ruim("área de compra");
  const topo = html.slice(inicio, compra);
  const formulario = html.slice(compra, fim);

  const opcoes = [
    ...formulario.matchAll(/<label class="size-option([^"]*)"><input([^>]*)>/g),
  ].map(([, classe, attrs]) => {
    const valor = limpo(/value="([^"]*)"/.exec(attrs)?.[1] ?? "");
    return {
      numero: valor.split("|")[0],
      cor: valor.split("|").slice(1).join("|"),
      centavos: Number(/data-cents="(\d+)"/.exec(attrs)?.[1] ?? 0),
      aVenda: !/is-out/.test(classe) && !/\sdisabled/.test(attrs),
    };
  });
  const grande = emCentavos(
    limpo(/<p class="big-price">([\s\S]*?)<\/p>/.exec(topo)?.[1] ?? ""),
  );
  // Um produto sem numeração (combo com expositor, por exemplo) só tem o preço da página.
  const aVenda = opcoes.filter((o) => o.aVenda);
  if (aVenda.some((o) => !o.centavos)) throw ruim("preço por numeração");
  const disponivel = opcoes.length
    ? aVenda.length > 0
    : /schema\.org\/InStock/.test(html);
  const precos = aVenda.map((o) => o.centavos);
  const centavos = !disponivel
    ? null
    : precos.length
      ? Math.min(...precos)
      : grande;
  if (disponivel && !centavos) throw ruim("preço");

  const ofertas = /<section class="pdp-offers"[\s\S]*?<\/section>/.exec(
    topo,
  )?.[0];
  const regras = JSON.parse(
    (/data-volume="([^"]*)"/.exec(ofertas ?? "")?.[1] ?? "[]").replaceAll(
      "&quot;",
      '"',
    ),
  ) as Regra[];
  if (
    regras.some(
      (r) =>
        !["fixed", "percent", "bundle"].includes(r.b) ||
        ![r.q, r.s, r.v].every(Number.isInteger),
    )
  )
    throw ruim("regra de desconto conhecida");
  const lista = [...(ofertas ?? "").matchAll(/<li>([\s\S]*?)<\/li>/g)].map(
    (m) => limpo(m[1]),
  );
  // Descontos descritos só em texto: os que não têm par nas regras em números.
  const emTexto =
    quantos(ofertas ?? "", /class="offer-card offer-card--bundle/g) +
    lista.filter((t) => /de desconto|^Leve .* por R\$/.test(t)).length;
  const emNumeros = regras.filter((r) => r.b === "bundle" || r.q < 2).length;

  const fotos = [
    ...html
      .slice(galeria, inicio)
      .matchAll(/src="\/img\/\d+\/([A-Za-z0-9][\w./-]*)"/g),
  ].map((m) => m[1]);
  return {
    id,
    nome: ficha.name,
    marca: ficha.brand?.name ?? "",
    categoria: ficha.category ?? "",
    cor:
      limpo(
        /class="product-color">[^<]*<strong>([\s\S]*?)<\/strong>/.exec(
          topo,
        )?.[1] ?? "",
      ) || [...new Set(opcoes.map((o) => o.cor))].join(" / "),
    centavos,
    de: disponivel
      ? emCentavos(
          limpo(
            /<p class="was">[\s\S]*?<del>([\s\S]*?)<\/del>/.exec(topo)?.[1] ??
              "",
          ),
        )
      : null,
    varia: new Set(precos).size > 1,
    numeracoes: [...new Set(aVenda.map((o) => o.numero))],
    fotos: [...new Set(fotos)],
    regras,
    promocoes: [
      ...[
        ...(ofertas ?? "").matchAll(
          /offer-card--gift[\s\S]*?<p class="offer-title">[\s\S]*?<\/p><p>([\s\S]*?)<\/p>/g,
        ),
      ].map((m) => limpo(m[1])),
      ...lista,
    ],
    outroDesconto: emTexto > emNumeros,
    lidoEm: new Date().toISOString(),
  };
};

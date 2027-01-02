import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  conferirPeca,
  fotoDaLoja,
  idDaLoja,
  LOJA,
  totalDoPedido,
} from "../compartilhado/catalogo.ts";
import type {
  EstadoCatalogo,
  ItemCatalogo,
} from "../compartilhado/catalogo.ts";
import type { DadosImagem } from "../compartilhado/imagens.ts";
import type { Dados } from "../compartilhado/tipos.ts";
import { agora, novoId, rodar, todos, transacao, um } from "./banco.ts";
import { PASTAS } from "./caminhos.ts";
import { avisar } from "./eventos.ts";
import { buscar, lerPagina, LojaForaDoAr, pagina } from "./loja.ts";
import { ErroUsuario } from "./midia.ts";

type Ficha = Omit<ItemCatalogo, "craques">;

const guardado = um("SELECT valor FROM ajustes WHERE chave = 'catalogo'");
export let estado: EstadoCatalogo = {
  ...{ situacao: "nunca", feitos: 0, total: 0, erro: null },
  ...{ terminouEm: null, falhas: 0, versao: 0 },
  ...(guardado
    ? (JSON.parse(guardado.valor as string) as Partial<EstadoCatalogo>)
    : {}),
};
// Fechar o estúdio no meio não deixa a sincronização "em andamento" para sempre.
if (estado.situacao === "lendo")
  estado.situacao = estado.terminouEm ? "pronto" : "nunca";

const publicar = (e: Partial<EstadoCatalogo>, gravar = false) => {
  estado = { ...estado, ...e };
  if (gravar)
    rodar(
      "INSERT INTO ajustes (chave, valor) VALUES ('catalogo', ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor",
      JSON.stringify(estado),
    );
  avisar("catalogo", estado);
};

const deLinha = (l: { dados?: unknown; craques?: unknown }) =>
  ({
    ...(JSON.parse(l.dados as string) as Ficha),
    craques: JSON.parse(l.craques as string) as string[],
  }) satisfies ItemCatalogo;
export const listarCatalogo = () =>
  todos("SELECT dados, craques FROM catalogo ORDER BY ordem").map(deLinha);
const guardadoDe = (id: string) => {
  const l = um("SELECT dados, craques FROM catalogo WHERE id = ?", id);
  return l ? deLinha(l) : null;
};
/** Só a tabela do catálogo é gravada: imagens, criativos e fila nunca mudam aqui. */
const gravar = (f: Ficha) =>
  rodar(
    "INSERT INTO catalogo (id, dados) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET dados = excluded.dados",
    f.id,
    JSON.stringify(f),
  );

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ler = async (id: string, tentativas?: number) => {
  if (!ID.test(id)) return null;
  const html = await pagina(`/produto/${id}`, tentativas);
  return html === null ? null : lerPagina(id, html);
};

const emParalelo = async <T>(
  lista: T[],
  quantos: number,
  f: (x: T) => Promise<void>,
) => {
  const resto = [...lista];
  await Promise.all(
    Array.from({ length: quantos }, async () => {
      for (let x = resto.shift(); x !== undefined; x = resto.shift())
        await f(x);
    }),
  );
};
const exigir = async (caminho: string) => {
  const t = await pagina(caminho);
  if (t === null) throw new LojaForaDoAr(`A loja não tem ${caminho}.`);
  return t;
};

/** Quem é de quem, pelas páginas "Compre por craque" da loja. */
const lerCraques = async (mapa: string) => {
  const de = new Map<string, string[]>();
  const slugs = [...mapa.matchAll(/\/craques\/([a-z0-9-]+)<\/loc>/g)];
  if (!slugs.length) return de;
  const indice = await exigir("/craques");
  for (const [, slug] of slugs) {
    const cartao = indice.slice(indice.indexOf(`href="/craques/${slug}"`));
    const nome = /class="craque-body">[\s\S]*?<b>([^<]+)<\/b>/.exec(
      cartao,
    )?.[1];
    if (!nome) continue;
    for (let p = 1; p <= 20; p++) {
      const html = await exigir(`/craques/${slug}?pagina=${p}`);
      const ids = html
        .split("data-card>")
        .slice(1)
        .map((c) => /href="\/produto\/([a-z0-9-]+)"/.exec(c)?.[1])
        .filter((x) => x !== undefined);
      for (const id of ids)
        de.set(id, [...new Set([...(de.get(id) ?? []), nome])]);
      if (!html.includes(`pagina=${p + 1}"`)) break;
    }
  }
  return de;
};

/** Preço de tudo que é chuteira à venda, em poucas páginas: diz o que mudou sem abrir produto por produto. */
const lerPrecos = async () => {
  const precos = new Map<string, number>();
  for (let p = 1; p <= 200; p++) {
    const r = JSON.parse(await exigir(`/combo/chuteiras?pagina=${p}`)) as {
      mais: boolean;
      itens: { slug: string; preco: number }[];
    };
    for (const i of r.itens) precos.set(i.slug, i.preco);
    if (!r.mais) break;
  }
  return precos;
};
const CHUTEIRAS = new Set(["Campo", "Society", "Futsal", "Trava mista"]);
const regrasDe = (f: Ficha) =>
  JSON.stringify([f.regras, f.promocoes, f.outroDesconto]);

const MUDOU =
  "As páginas da loja mudaram de formato, e o estúdio não consegue mais ler os preços com segurança.";

const sincronizar = async (completa: boolean) => {
  const mapa = await exigir("/sitemap.xml");
  const ids = [
    ...new Set(
      [...mapa.matchAll(/\/produto\/([a-z0-9-]+)<\/loc>/g)].map((m) => m[1]),
    ),
  ];
  const antes = new Map(listarCatalogo().map((i) => [i.id, i]));
  // Um mapa pela metade apagaria produtos bons da lista.
  if (!ids.length || ids.length < antes.size / 2)
    throw new LojaForaDoAr("A loja devolveu uma lista incompleta de produtos.");
  const craques = await lerCraques(mapa);

  let fila = ids;
  if (!completa && antes.size) {
    const precos = await lerPrecos();
    const conhecidas = ids.filter((id) => antes.has(id));
    // Uma chuteira conferida serve de amostra: se a promoção dela mudou, a de todas pode ter mudado.
    const amostra = conhecidas.find((id) =>
      CHUTEIRAS.has(antes.get(id)!.categoria),
    );
    const nova = amostra ? await ler(amostra) : null;
    if (!nova || regrasDe(nova) === regrasDe(antes.get(amostra!)!))
      fila = ids.filter((id) => {
        const a = antes.get(id);
        return (
          !a ||
          !CHUTEIRAS.has(a.categoria) ||
          (precos.get(id) ?? null) !== a.centavos
        );
      });
  }

  let feitos = 0;
  let falhas = 0;
  let seguidas = 0;
  let ultima: unknown;
  const sumiram = new Set([...antes.keys()].filter((id) => !ids.includes(id)));
  publicar({ total: fila.length });
  await emParalelo(fila, 5, async (id) => {
    if (seguidas >= 15)
      throw new LojaForaDoAr(
        ultima instanceof LojaForaDoAr
          ? "A loja parou de responder no meio da leitura."
          : MUDOU,
      );
    try {
      const f = await ler(id);
      if (f) gravar(f);
      else sumiram.add(id);
      seguidas = 0;
    } catch (e) {
      // Fica o dado anterior; nada é adivinhado.
      falhas++;
      seguidas++;
      ultima = e;
      console.error(`Catálogo: ${(e as Error).message}`);
    }
    if (++feitos % 10 === 0) publicar({ feitos });
  });
  transacao(() => {
    for (const id of sumiram) rodar("DELETE FROM catalogo WHERE id = ?", id);
    ids.forEach((id, ordem) =>
      rodar(
        "UPDATE catalogo SET ordem = ?, craques = ? WHERE id = ?",
        ordem,
        JSON.stringify(craques.get(id) ?? []),
        id,
      ),
    );
  });
  return { feitos, falhas };
};

export const iniciarSincronizacao = (completa: boolean) => {
  if (estado.situacao === "lendo") return;
  publicar({ situacao: "lendo", feitos: 0, total: 0, erro: null });
  void sincronizar(completa).then(
    (r) =>
      publicar(
        {
          ...r,
          situacao: "pronto",
          terminouEm: agora(),
          versao: estado.versao + 1,
        },
        true,
      ),
    (e: unknown) => {
      if (!(e instanceof LojaForaDoAr)) console.error(e);
      publicar(
        {
          situacao: "erro",
          erro:
            e instanceof LojaForaDoAr
              ? e.message
              : "Não consegui ler o catálogo. Veja o terminal do estúdio.",
          versao: estado.versao + 1,
        },
        true,
      );
    },
  );
};
/** Na abertura, atualiza sozinho um catálogo que já existe e passou de 12 horas. */
export const atualizarSeVelho = () => {
  if (
    estado.terminouEm &&
    Date.now() - Date.parse(estado.terminouEm) > 12 * 3_600_000
  )
    iniciarSincronizacao(false);
};

/** Leitura na hora, direto da loja. Vale por um minuto, para um lote não abrir a mesma página várias vezes. */
const recentes = new Map<string, { em: number; item: Promise<Ficha | null> }>();
const lerAgora = async (id: string): Promise<ItemCatalogo | null> => {
  const r = recentes.get(id);
  const item = r && Date.now() - r.em < 60_000 ? r.item : ler(id, 2);
  if (item !== r?.item) recentes.set(id, { em: Date.now(), item });
  try {
    const f = await item;
    if (!f) return null;
    const antigo = guardadoDe(id);
    if (antigo) gravar(f);
    return { ...f, craques: antigo?.craques ?? [] };
  } catch (e) {
    recentes.delete(id);
    if (!(e instanceof LojaForaDoAr)) {
      console.error(e);
      throw new ErroUsuario(MUDOU, 502);
    }
    throw new ErroUsuario(
      "Não consegui confirmar o preço na loja agora. Confira a internet e tente de novo.",
      503,
    );
  }
};

const caminhoFoto = (foto: string) =>
  `loja-${createHash("sha256").update(foto).digest("hex").slice(0, 20)}.webp`;
/** Copia a foto para o estúdio: a peça não depende da loja nem muda se a foto for trocada lá. */
export const baixarFoto = async (foto: string) => {
  const nome = caminhoFoto(foto);
  const destino = path.join(PASTAS.midias, nome);
  if (!existsSync(destino)) {
    const r = await buscar(fotoDaLoja(foto, 1000).slice(LOJA.length), 2).catch(
      () => null,
    );
    if (!r || r.status === 404)
      throw new ErroUsuario("Não consegui baixar a foto da loja.", 503);
    if (
      r.corpo.toString("latin1", 0, 4) + r.corpo.toString("latin1", 8, 12) !==
      "RIFFWEBP"
    )
      throw new ErroUsuario("A loja devolveu uma foto inválida.", 502);
    const tmp = path.join(PASTAS.tmp, `${novoId()}.webp`);
    await writeFile(tmp, r.corpo);
    await rename(tmp, destino);
  }
  return { url: `/midia/${nome}`, arquivo: destino };
};

export const abrirItem = async (id: string) => {
  const item = await lerAgora(id);
  if (!item) throw new ErroUsuario("Este produto não está mais na loja.", 404);
  return item;
};

const lerVarios = async (ids: string[]) => {
  const unicos = [...new Set(ids)];
  const lidos = new Map<string, ItemCatalogo | null>();
  await emParalelo(unicos, 5, async (id) => {
    lidos.set(id, await lerAgora(id));
  });
  return lidos;
};

export const conferirImagens = async (lista: DadosImagem[]) => {
  const lidos = await lerVarios(
    lista.flatMap((d) => d.produtos.flatMap((p) => idDaLoja(p.origem) ?? [])),
  );
  return lista.map((d) => conferirPeca(d, (id) => lidos.get(id) ?? null));
};
/** Barra a exportação enquanto a peça e a loja não disserem a mesma coisa. */
export const exigirLoja = async (
  lista: { nome: string; dados: DadosImagem }[],
) => {
  const r = await conferirImagens(lista.map((i) => i.dados));
  r.forEach((c, i) => {
    if (c.erros.length)
      throw new ErroUsuario(`${lista[i].nome}: ${c.erros[0]}`, 409);
  });
};

/** Preços de 1, 2 e 3 pares do mesmo produto, só onde há desconto de verdade. */
export const linhasDoVideo = (item: ItemCatalogo) => {
  if (!item.centavos)
    throw new ErroUsuario("Este produto está esgotado na loja.", 409);
  const de = (pares: number) => ({
    rotulo: pares === 1 ? "1 par" : `${pares} pares`,
    pares,
    centavos: totalDoPedido(Array<ItemCatalogo>(pares).fill(item)),
  });
  return [1, 2, 3]
    .map(de)
    .filter(
      (l) =>
        l.pares === 1 ||
        (!item.outroDesconto && l.centavos < l.pares * item.centavos!),
    );
};
export const exigirLojaNoVideo = async (d: Dados) => {
  const { loja, linhas, ativa, etiqueta } = d.oferta;
  if (!loja || !(ativa || etiqueta)) return;
  const certas = linhasDoVideo(await abrirItem(loja));
  for (const l of linhas) {
    const certa = certas.find((c) => c.pares === l.pares);
    if (certa?.centavos !== l.centavos)
      throw new ErroUsuario(
        `O preço “${l.rotulo}” não bate com a loja. Puxe os preços de novo no editor.`,
        409,
      );
  }
};

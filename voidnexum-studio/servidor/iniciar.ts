import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";
import {
  gerarVariacoesImagem,
  IDS_FORMATO,
  ImagemSchema,
  loteCraques,
  pendencia,
  VariacoesImagemSchema,
} from "../compartilhado/imagens.ts";
import type { DadosImagem, Imagem } from "../compartilhado/imagens.ts";
import {
  gerarVariacoes,
  linhaDoTempo,
  resolver,
} from "../compartilhado/montagem.ts";
import {
  CorteSchema,
  DadosSchema,
  VariacoesSchema,
} from "../compartilhado/tipos.ts";
import type { Criativo, Dados } from "../compartilhado/tipos.ts";
import {
  agora,
  atualizar,
  buscarCriativo,
  buscarImagem,
  buscarTrabalho,
  inserir,
  listarCriativos,
  listarImagens,
  listarTakes,
  listarTemplates,
  listarTrabalhos,
  mapaTakes,
  novoId,
  rodar,
  todos,
  transacao,
  um,
} from "./banco.ts";
import { arquivoDaUrl, PASTAS } from "./caminhos.ts";
import { ouvir } from "./eventos.ts";
import {
  cancelar,
  caminhoRender,
  enfileirar,
  enfileirarImagem,
  excluir,
  iniciarFila,
  repetir,
} from "./fila.ts";
import {
  criarTake,
  ErroUsuario,
  importar,
  lerTrecho,
  refazerMini,
  removerTake,
  validarCorte,
} from "./midia.ts";
import {
  abrirItem,
  atualizarSeVelho,
  baixarFoto,
  conferirImagens,
  estado as estadoCatalogo,
  exigirLoja,
  exigirLojaNoVideo,
  iniciarSincronizacao,
  linhasDoVideo,
  listarCatalogo,
} from "./catalogo.ts";
import { motor, preparar } from "./pacote.ts";
import {
  conectar,
  desconectar,
  estadoLoja,
  iniciarLoja,
  listarEnvios,
  mandarParaLoja,
} from "./painel-loja.ts";
import { semear } from "./semear.ts";

const PORTA = Number(process.env.PORTA ?? process.env.PORT ?? 3200);

const MIMES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
};

const servirArquivo = (
  req: IncomingMessage,
  res: ServerResponse,
  pasta: string,
  relativo: string,
  extra: Record<string, string> = {},
) => {
  const alvo = path.resolve(pasta, relativo);
  if (
    !alvo.startsWith(pasta + path.sep) ||
    !existsSync(alvo) ||
    !statSync(alvo).isFile()
  )
    throw new ErroUsuario("Arquivo não encontrado.", 404);
  const { size, mtimeMs } = statSync(alvo);
  const cab: Record<string, string | number> = {
    "Content-Type":
      MIMES[path.extname(alvo).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    ETag: `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`,
    ...extra,
  };
  if (!req.headers.range && req.headers["if-none-match"] === cab.ETag) {
    res.writeHead(304, cab).end();
    return;
  }
  let de = 0;
  let ate = size - 1;
  let status = 200;
  const faixa = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (faixa && (faixa[1] || faixa[2])) {
    if (faixa[1]) {
      de = Number(faixa[1]);
      if (faixa[2]) ate = Math.min(ate, Number(faixa[2]));
    } else de = Math.max(0, size - Number(faixa[2]));
    if (de > ate) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
      return;
    }
    status = 206;
    cab["Content-Range"] = `bytes ${de}-${ate}/${size}`;
  }
  cab["Content-Length"] = size ? ate - de + 1 : 0;
  res.writeHead(status, cab);
  if (req.method === "HEAD" || !size) {
    res.end();
    return;
  }
  const fluxo = lerTrecho(alvo, de, ate);
  fluxo.on("error", () => res.destroy());
  res.on("close", () => fluxo.destroy());
  fluxo.pipe(res);
};

const lerJson = async (req: IncomingMessage) => {
  const partes: Buffer[] = [];
  let n = 0;
  for await (const p of req as AsyncIterable<Buffer>) {
    n += p.length;
    if (n > 2_000_000) throw new ErroUsuario("Pedido grande demais.", 413);
    partes.push(p);
  }
  try {
    return JSON.parse(
      Buffer.concat(partes).toString("utf8") || "{}",
    ) as unknown;
  } catch {
    throw new ErroUsuario("JSON inválido.");
  }
};
const nome = z.string().trim().min(1).max(100);

const acharCriativo = (id: string) => {
  const c = buscarCriativo(id);
  if (!c) throw new ErroUsuario("Criativo não encontrado.", 404);
  return c;
};
const gravarCriativo = (
  n: string,
  dados: Dados,
  lote: string | null = null,
) => {
  const id = novoId();
  const t = agora();
  inserir("criativos", {
    id,
    nome: n,
    lote,
    dados: JSON.stringify(dados),
    criadoEm: t,
    atualizadoEm: t,
  });
  return id;
};
/** Resolve e confere antes de entrar na fila; o erro aparece na hora, não no render. */
const propsParaFila = (d: Dados) => {
  if (!d.takes.length)
    throw new ErroUsuario("Escolha pelo menos um take antes de renderizar.");
  if (
    (d.oferta.ativa || d.oferta.etiqueta) &&
    d.oferta.linhas.some((l) => !l.centavos)
  )
    throw new ErroUsuario("Há um preço zerado na oferta. Preencha ou retire.");
  if (linhaDoTempo(d).total > 30 * 180)
    throw new ErroUsuario("O limite é de 3 minutos por vídeo.");
  try {
    return resolver(d, mapaTakes());
  } catch (e) {
    throw new ErroUsuario((e as Error).message, 409);
  }
};

const acharImagem = (id: string) => {
  const i = buscarImagem(id);
  if (!i) throw new ErroUsuario("Imagem não encontrada.", 404);
  return i;
};
const gravarImagem = (
  n: string,
  dados: DadosImagem,
  lote: string | null = null,
) => {
  const id = novoId();
  const t = agora();
  inserir("imagens", {
    ...{ id, nome: n, lote, dados: JSON.stringify(dados) },
    ...{ criadoEm: t, atualizadoEm: t },
  });
  return id;
};
const conferirImagem = (i: Pick<Imagem, "nome" | "dados">) => {
  const falta = pendencia(i.dados);
  if (falta) throw new ErroUsuario(`${i.nome}: ${falta}`);
  for (const p of i.dados.produtos) {
    const arquivo = arquivoDaUrl(p.foto);
    if (!arquivo || !existsSync(arquivo))
      throw new ErroUsuario(
        `${i.nome}: a foto de ${p.nome} não está mais no estúdio.`,
        409,
      );
  }
};
const FormatosSchema = z
  .array(z.enum(IDS_FORMATO))
  .min(1)
  .transform((l) => [...new Set(l)]);
const exportarImagem = (i: Imagem, formatos: z.infer<typeof FormatosSchema>) =>
  formatos.map(
    (formato) =>
      buscarTrabalho(
        enfileirarImagem(`${i.nome} ${formato}`, { ...i.dados, formato }, i.id),
      )!,
  );

type Rota = (c: {
  req: IncomingMessage;
  res: ServerResponse;
  id: string;
  url: URL;
}) => unknown;
const ROTAS: Record<string, Rota> = {
  "GET /api/eventos": ({ res }) => {
    ouvir(res);
    return res;
  },
  "GET /api/tudo": () => ({
    motor,
    takes: listarTakes(),
    criativos: listarCriativos(),
    templates: listarTemplates(),
    imagens: listarImagens(),
    trabalhos: listarTrabalhos(),
    catalogo: estadoCatalogo,
    loja: estadoLoja,
    envios: listarEnvios(),
  }),

  // Fábrica de Criativos no painel da loja. A chave entra aqui e nunca volta para o navegador.
  "POST /api/loja/conectar": async ({ req }) => {
    const { codigo } = z
      .object({ codigo: z.string().max(3000) })
      .parse(await lerJson(req));
    await conectar(codigo);
    return { loja: estadoLoja, envios: listarEnvios() };
  },
  "POST /api/loja/desconectar": () => {
    desconectar();
    return { loja: estadoLoja, envios: listarEnvios() };
  },
  "POST /api/trabalhos/:id/loja": ({ id }) => {
    mandarParaLoja(id);
    return { trabalho: buscarTrabalho(id), envios: listarEnvios() };
  },

  // Catálogo da loja: só leitura. Nenhuma rota daqui escreve no site.
  "GET /api/catalogo": () => ({ itens: listarCatalogo() }),
  "POST /api/catalogo/sincronizar": async ({ req }) => {
    const { completa } = z
      .object({ completa: z.boolean().default(false) })
      .parse(await lerJson(req));
    iniciarSincronizacao(completa);
    return { catalogo: estadoCatalogo };
  },
  /** Relê o produto na loja e copia a foto escolhida para o estúdio. */
  "POST /api/catalogo/:id/usar": async ({ req, id }) => {
    const { foto } = z
      .object({ foto: z.number().int().min(0).default(0) })
      .parse(await lerJson(req));
    const item = await abrirItem(id);
    if (!item.centavos)
      throw new ErroUsuario("Este produto está esgotado na loja.", 409);
    const caminho = item.fotos[foto];
    if (!caminho)
      throw new ErroUsuario("Este produto não tem essa foto na loja.", 409);
    return { item, foto: (await baixarFoto(caminho)).url };
  },
  "POST /api/catalogo/:id/precos": async ({ id }) => ({
    linhas: linhasDoVideo(await abrirItem(id)),
  }),
  /** Leva as fotos do produto para a Biblioteca, para usar nos vídeos. */
  "POST /api/catalogo/:id/biblioteca": async ({ id }) => {
    const item = await abrirItem(id);
    let novas = 0;
    for (const [i, f] of item.fotos.entries()) {
      const { arquivo } = await baixarFoto(f);
      try {
        await importar(
          createReadStream(arquivo),
          `${item.nome} ${item.cor} ${i + 1}`.slice(0, 80) + ".webp",
          {
            tipo: "foto",
            marca: item.marca.slice(0, 40),
            modelo: item.nome.slice(0, 80),
          },
        );
        novas++;
      } catch (e) {
        // 409: esta foto já está na biblioteca.
        if (!(e instanceof ErroUsuario && e.status === 409)) throw e;
      }
    }
    return { novas, takes: listarTakes() };
  },
  "POST /api/motor/refazer": async () => {
    if (motor.estado === "erro" && (await preparar())) await iniciarFila(base);
    return { motor };
  },

  "POST /api/importar": async ({ req, url }) => {
    const q = z
      .object({
        arquivo: z.string().min(1).max(260),
        marca: CorteSchema.shape.marca,
        modelo: CorteSchema.shape.modelo,
        tipo: CorteSchema.shape.tipo,
      })
      .parse(Object.fromEntries(url.searchParams));
    const id = await importar(req, q.arquivo, q);
    return { take: mapaTakes().get(id) };
  },
  "POST /api/takes/:id/cortes": async ({ req, id }) => {
    const origem = mapaTakes().get(id);
    if (!origem) throw new ErroUsuario("Take não encontrado.", 404);
    const f = validarCorte(CorteSchema.parse(await lerJson(req)), origem.midia);
    // Lê a lista só depois de gravar: na mesma linha ela viria sem o corte novo.
    const novo = await criarTake(origem.midia.id, f);
    return { take: mapaTakes().get(novo) };
  },
  "PUT /api/takes/:id": async ({ req, id }) => {
    const t = mapaTakes().get(id);
    if (!t) throw new ErroUsuario("Take não encontrado.", 404);
    const f = validarCorte(CorteSchema.parse(await lerJson(req)), t.midia);
    atualizar("takes", id, f);
    if (f.inicio !== t.inicio || f.duracao !== t.duracao) await refazerMini(id);
    return { take: mapaTakes().get(id) };
  },
  "DELETE /api/takes/:id": async ({ id }) => {
    const usado = listarCriativos().filter(
      (c) =>
        c.dados.trilha.takeId === id ||
        c.dados.takes.some((t) => t.takeId === id),
    );
    if (usado.length)
      throw new ErroUsuario(
        `Este take é usado em: ${usado
          .slice(0, 3)
          .map((c) => c.nome)
          .join(
            ", ",
          )}${usado.length > 3 ? " e outros" : ""}. Troque o take nesses criativos antes de remover.`,
        409,
      );
    const t = mapaTakes().get(id);
    const emImagem =
      t &&
      listarImagens().find((i) =>
        i.dados.produtos.some((p) => p.foto === t.midia.url),
      );
    if (
      emImagem &&
      listarTakes().filter((x) => x.midia.id === t.midia.id).length === 1
    )
      throw new ErroUsuario(
        `Esta foto é usada na imagem “${emImagem.nome}”. Troque a foto antes de remover.`,
        409,
      );
    const pendente =
      t &&
      todos(
        "SELECT props FROM trabalhos WHERE status IN ('fila','processando')",
      ).some((p) => (p.props as string).includes(JSON.stringify(t.midia.url)));
    if (pendente)
      throw new ErroUsuario("Há um render na fila usando esta mídia.", 409);
    await removerTake(id);
    return { ok: true };
  },

  "POST /api/criativos": async ({ req }) => {
    const c = z.object({ nome, dados: DadosSchema }).parse(await lerJson(req));
    return { criativo: buscarCriativo(gravarCriativo(c.nome, c.dados)) };
  },
  "PUT /api/criativos/:id": async ({ req, id }) => {
    acharCriativo(id);
    const c = z.object({ nome, dados: DadosSchema }).parse(await lerJson(req));
    atualizar("criativos", id, {
      nome: c.nome,
      dados: JSON.stringify(c.dados),
      atualizadoEm: agora(),
    });
    return { criativo: buscarCriativo(id) };
  },
  "POST /api/criativos/:id/duplicar": ({ id }) => {
    const c = acharCriativo(id);
    return {
      criativo: buscarCriativo(
        gravarCriativo(`${c.nome} (cópia)`.slice(0, 100), c.dados),
      ),
    };
  },
  "DELETE /api/criativos/:id": ({ id }) => {
    acharCriativo(id);
    rodar("DELETE FROM criativos WHERE id = ?", id);
    return { ok: true };
  },
  "POST /api/criativos/:id/variacoes": async ({ req, id }) => {
    const c = acharCriativo(id);
    const { renderizar, ...o } = VariacoesSchema.extend({
      renderizar: z.boolean(),
    }).parse(await lerJson(req));
    const lista = gerarVariacoes(c.dados, o, mapaTakes());
    if (lista.length < o.quantidade)
      throw new ErroUsuario(
        `Estas opções só rendem ${lista.length} variação(ões) diferente(s). Acrescente ganchos ou CTAs, ou ligue ordem e ritmo.`,
      );
    const props = lista.map((v) =>
      renderizar ? propsParaFila(v.dados) : null,
    );
    if (renderizar) await exigirLojaNoVideo(c.dados);
    const lote = novoId();
    const criativos = transacao(() =>
      lista.map(
        (v, i) =>
          buscarCriativo(
            gravarCriativo(`${c.nome.slice(0, 90)} · V${i + 1}`, v.dados, lote),
          ) as Criativo,
      ),
    );
    if (renderizar)
      criativos.forEach((x, i) =>
        enfileirar(x.nome, "criativo", props[i], x.id),
      );
    return { lote, criativos };
  },

  "POST /api/templates": async ({ req }) => {
    const t = z.object({ nome, dados: DadosSchema }).parse(await lerJson(req));
    inserir("templates", {
      id: novoId(),
      nome: t.nome,
      dados: JSON.stringify(t.dados),
      criadoEm: agora(),
    });
    return { templates: listarTemplates() };
  },
  "DELETE /api/templates/:id": ({ id }) => {
    rodar("DELETE FROM templates WHERE id = ?", id);
    return { templates: listarTemplates() };
  },

  "POST /api/imagens": async ({ req }) => {
    const c = z.object({ nome, dados: ImagemSchema }).parse(await lerJson(req));
    return { imagem: buscarImagem(gravarImagem(c.nome, c.dados)) };
  },
  /** Diz o que difere da loja e devolve a peça com os preços certos, sem gravar. */
  "POST /api/imagens/conferir": async ({ req }) => {
    const { dados } = z
      .object({ dados: ImagemSchema })
      .parse(await lerJson(req));
    return (await conferirImagens([dados]))[0];
  },
  "POST /api/imagens/lote-craques": async () => {
    const pecas = loteCraques();
    // Nasce com o preço de agora. Sem a loja, nasce igual e a exportação confere depois.
    const certas = await conferirImagens(pecas.map((x) => x.dados)).catch(
      () => null,
    );
    const lote = novoId();
    return {
      lote,
      imagens: transacao(() =>
        pecas.map(
          (x, i) =>
            buscarImagem(
              gravarImagem(x.nome, certas?.[i].corrigida ?? x.dados, lote),
            )!,
        ),
      ),
    };
  },
  "PUT /api/imagens/:id": async ({ req, id }) => {
    acharImagem(id);
    const c = z.object({ nome, dados: ImagemSchema }).parse(await lerJson(req));
    atualizar("imagens", id, {
      nome: c.nome,
      dados: JSON.stringify(c.dados),
      atualizadoEm: agora(),
    });
    return { imagem: buscarImagem(id) };
  },
  "POST /api/imagens/:id/duplicar": ({ id }) => {
    const i = acharImagem(id);
    return {
      imagem: buscarImagem(
        gravarImagem(`${i.nome} (cópia)`.slice(0, 100), i.dados),
      ),
    };
  },
  "DELETE /api/imagens/:id": ({ id }) => {
    acharImagem(id);
    rodar("DELETE FROM imagens WHERE id = ?", id);
    return { ok: true };
  },
  "POST /api/imagens/:id/variacoes": async ({ req, id }) => {
    const base = acharImagem(id);
    const { formatos, ...o } = VariacoesImagemSchema.extend({
      formatos: z.array(z.enum(IDS_FORMATO)),
    }).parse(await lerJson(req));
    const lista = gerarVariacoesImagem(base.dados, o);
    if (lista.length < o.quantidade)
      throw new ErroUsuario(
        `Estas opções só rendem ${lista.length} variação(ões) diferente(s). Acrescente títulos, CTAs ou produtos.`,
      );
    const nomes = lista.map((_, i) => `${base.nome.slice(0, 90)} · V${i + 1}`);
    if (formatos.length) {
      const pecas = lista.map((v, i) => ({ nome: nomes[i], dados: v.dados }));
      pecas.forEach(conferirImagem);
      await exigirLoja(pecas);
    }
    const lote = novoId();
    const imagens = transacao(() =>
      lista.map((v, i) => buscarImagem(gravarImagem(nomes[i], v.dados, lote))!),
    );
    for (const i of imagens) exportarImagem(i, [...new Set(formatos)]);
    return { lote, imagens };
  },
  /** Exporta uma ou várias: confere todas antes, para não deixar lote pela metade. */
  "POST /api/imagens/exportar": async ({ req }) => {
    const { ids, formatos } = z
      .object({
        ids: z.array(z.string()).min(1).max(100),
        formatos: FormatosSchema,
      })
      .parse(await lerJson(req));
    const lista = [...new Set(ids)].map(acharImagem);
    lista.forEach(conferirImagem);
    await exigirLoja(lista);
    return { trabalhos: lista.flatMap((i) => exportarImagem(i, formatos)) };
  },

  "POST /api/trabalhos": async ({ req }) => {
    const p = z
      .union([
        z.object({ criativoId: z.string() }),
        z.object({ composicao: z.string().regex(/^[0-9]{2}-[a-z0-9-]+$/) }),
      ])
      .parse(await lerJson(req));
    if ("composicao" in p)
      return {
        trabalho: buscarTrabalho(
          enfileirar(p.composicao, p.composicao, {}, null),
        ),
      };
    const c = acharCriativo(p.criativoId);
    await exigirLojaNoVideo(c.dados);
    return {
      trabalho: buscarTrabalho(
        enfileirar(c.nome, "criativo", propsParaFila(c.dados), c.id),
      ),
    };
  },
  "POST /api/trabalhos/:id/cancelar": ({ id }) => {
    cancelar(id);
    return { trabalho: buscarTrabalho(id) };
  },
  "POST /api/trabalhos/:id/repetir": async ({ id }) => {
    const t = um(
      "SELECT nome, tipo, composicao, props FROM trabalhos WHERE id = ?",
      id,
    );
    // O pedido pode ser antigo: o preço é conferido de novo.
    if (t?.tipo === "imagem")
      await exigirLoja([
        {
          nome: t.nome as string,
          dados: JSON.parse(t.props as string) as DadosImagem,
        },
      ]);
    else if (t?.composicao === "criativo")
      await exigirLojaNoVideo(JSON.parse(t.props as string) as Dados);
    repetir(id);
    return { trabalho: buscarTrabalho(id) };
  },
  "POST /api/trabalhos/:id/aprovacao": async ({ req, id }) => {
    const { aprovacao } = z
      .object({ aprovacao: z.enum(["pendente", "aprovado", "reprovado"]) })
      .parse(await lerJson(req));
    if (buscarTrabalho(id)?.status !== "concluido")
      throw new ErroUsuario("Só dá para aprovar o que já foi exportado.", 409);
    atualizar("trabalhos", id, { aprovacao });
    return { trabalho: buscarTrabalho(id) };
  },
  "DELETE /api/trabalhos/:id": async ({ id }) => {
    await excluir(id);
    return { ok: true };
  },
  "GET /api/trabalhos/:id/arquivo": ({ req, res, id, url }) => {
    const t = um("SELECT nome, status, tipo FROM trabalhos WHERE id = ?", id);
    if (t?.status !== "concluido")
      throw new ErroUsuario("Este arquivo ainda não está pronto.", 404);
    const arquivo = path.basename(
      caminhoRender(id, t.tipo as "video" | "imagem"),
    );
    const limpo =
      (t.nome as string)
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase() || "criativo";
    servirArquivo(
      req,
      res,
      PASTAS.renders,
      arquivo,
      url.searchParams.has("baixar")
        ? {
            "Content-Disposition": `attachment; filename="${limpo}-${id.slice(0, 4)}${path.extname(arquivo)}"`,
          }
        : {},
    );
    return res;
  },
};

// O endereço antigo dos vídeos continua valendo.
ROTAS["GET /api/trabalhos/:id/video"] = ROTAS["GET /api/trabalhos/:id/arquivo"];

const ESTATICOS: [string, string][] = [
  ["/midia/", PASTAS.midias],
  ["/mini/", PASTAS.minis],
  ["/pacote/public/", PASTAS.fabrica],
  ["/fabrica/", PASTAS.fabrica],
  ["/pacote/", PASTAS.pacote],
];

const base = `http://127.0.0.1:${PORTA}`;
// 3201 é o servidor de desenvolvimento do Vite.
const LOCAIS = new Set(
  [PORTA, 3201].flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]),
);

const atender = async (req: IncomingMessage, res: ServerResponse) => {
  // Só este computador: barra outro site tentando comandar o estúdio pelo navegador.
  const origem = req.headers.origin;
  if (
    !LOCAIS.has(req.headers.host ?? "") ||
    (origem && !LOCAIS.has(origem.replace(/^http:\/\//, "")))
  )
    throw new ErroUsuario("Acesso permitido só neste computador.", 403);
  const url = new URL(req.url ?? "/", base);
  const caminho = decodeURIComponent(url.pathname);

  if (caminho.startsWith("/api/")) {
    const partes = caminho.split("/");
    const direto = ROTAS[`${req.method} ${caminho}`];
    const id = partes[3] ?? "";
    const rota =
      direto ??
      ROTAS[
        `${req.method} ${[...partes.slice(0, 3), ":id", ...partes.slice(4)].join("/")}`
      ];
    if (!rota) throw new ErroUsuario("Rota não encontrada.", 404);
    const r = await rota({ req, res, id, url });
    if (r !== res) {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(r));
    }
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD")
    throw new ErroUsuario("Método não aceito.", 405);
  for (const [prefixo, pasta] of ESTATICOS)
    if (caminho.startsWith(prefixo))
      return servirArquivo(
        req,
        res,
        pasta,
        caminho.slice(prefixo.length) || "index.html",
      );
  servirArquivo(req, res, PASTAS.dist, caminho.slice(1) || "index.html");
};

const servidor = createServer((req, res) => {
  atender(req, res).catch((e: unknown) => {
    const zod = e instanceof z.ZodError;
    const status =
      e instanceof ErroUsuario
        ? e.status
        : zod || e instanceof URIError
          ? 400
          : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) return void res.destroy();
    const erro = zod
      ? `Campo inválido: ${e.issues[0].path.join(" › ") || "pedido"}.`
      : status === 500
        ? "Erro interno. Veja o terminal do estúdio."
        : (e as Error).message;
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify({ erro }));
    if (!req.complete) req.resume();
  });
});
servidor.requestTimeout = 0;

if (!existsSync(path.join(PASTAS.dist, "index.html"))) {
  console.log("Montando o painel pela primeira vez…");
  const { build } = await import("vite");
  await build({
    configFile: path.join(PASTAS.dist, "../vite.config.ts"),
    logLevel: "warn",
  });
}
servidor.on("error", (e: NodeJS.ErrnoException) => {
  console.error(
    e.code === "EADDRINUSE"
      ? `A porta ${PORTA} já está em uso: o estúdio pode estar aberto em outra janela.`
      : e,
  );
  process.exit(1);
});
// A porta vem antes da fila: duas instâncias nunca processam o mesmo banco.
servidor.listen(PORTA, "127.0.0.1", async () => {
  console.log(`VOIDNEXUM Studio em ${base}`);
  // Importação cortada por uma queda: libera o arquivo para ser importado de novo.
  rodar(
    "DELETE FROM midias WHERE origem = 'importada' AND id NOT IN (SELECT midiaId FROM takes)",
  );
  try {
    await semear();
  } catch (e) {
    console.error("Não consegui catalogar a mídia da fábrica:", e);
  }
  void iniciarLoja();
  await iniciarFila(base);
  atualizarSeVelho();
  console.log(
    motor.estado === "pronto"
      ? "Motor de renderização pronto."
      : `Motor com erro: ${motor.erro}`,
  );
});

import { existsSync } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  makeCancelSignal,
  openBrowser,
  renderMedia,
  renderStill,
  selectComposition,
} from "@remotion/renderer";
import { FORMATOS } from "../compartilhado/imagens.ts";
import type { Formato, PropsImagem } from "../compartilhado/imagens.ts";
import type { PropsCriativo } from "../compartilhado/tipos.ts";
import {
  agora,
  atualizar,
  buscarTrabalho,
  inserir,
  novoId,
  rodar,
  um,
} from "./banco.ts";
import { arquivoDaUrl, PASTAS } from "./caminhos.ts";
import { avisar } from "./eventos.ts";
import { ErroUsuario, miniatura } from "./midia.ts";
import { motor, preparar } from "./pacote.ts";

let servidor = "";
let atual: { id: string; cancelar: () => void } | null = null;

const publicar = (id: string) => avisar("trabalho", buscarTrabalho(id));
const mudar = (id: string, dados: Parameters<typeof atualizar>[2]) => {
  atualizar("trabalhos", id, dados);
  publicar(id);
};
type Tipo = "video" | "imagem";
const extensao = (tipo: Tipo) => (tipo === "imagem" ? "png" : "mp4");
export const caminhoRender = (id: string, tipo: Tipo = "video") =>
  path.join(PASTAS.renders, `${id}.${extensao(tipo)}`);

/** Guarda uma cópia das propriedades: editar o criativo depois não muda o que está na fila. */
export const enfileirar = (
  nome: string,
  composicao: string,
  props: unknown,
  criativoId: string | null,
) => {
  const id = novoId();
  inserir("trabalhos", {
    id,
    nome,
    composicao,
    criativoId,
    props: JSON.stringify(props),
    criadoEm: agora(),
  });
  publicar(id);
  void girar();
  return id;
};

/** Um PNG por formato, na mesma fila dos vídeos. */
export const enfileirarImagem = (
  nome: string,
  props: PropsImagem,
  imagemId: string,
) => {
  const id = novoId();
  inserir("trabalhos", {
    ...{ id, nome, composicao: "imagem", tipo: "imagem", imagemId },
    formato: props.formato,
    props: JSON.stringify(props),
    criadoEm: agora(),
  });
  publicar(id);
  void girar();
  return id;
};

const conferirMidias = (urls: (string | null | undefined)[]) => {
  for (const url of urls) {
    if (!url) continue;
    const arquivo = arquivoDaUrl(url);
    if (!arquivo || !existsSync(arquivo))
      throw new Error(`Arquivo de mídia não encontrado: ${path.basename(url)}`);
  }
};

/** Confere assinatura e medidas no próprio arquivo, não no que foi pedido. */
const medirPng = async (arquivo: string) => {
  const f = await open(arquivo);
  try {
    const { buffer } = await f.read(Buffer.alloc(24), 0, 24, 0);
    if (buffer.toString("latin1", 1, 4) !== "PNG")
      throw new Error("O arquivo gerado não é um PNG.");
    return `${buffer.readUInt32BE(16)}x${buffer.readUInt32BE(20)}`;
  } finally {
    await f.close();
  }
};

let navegador: ReturnType<typeof openBrowser> | null = null;
/** Um navegador só enquanto houver imagens seguidas: abrir outro a cada PNG leva mais que o PNG. */
const abrirNavegador = () => (navegador ??= openBrowser("chrome"));
const fecharNavegador = async () => {
  const n = navegador;
  navegador = null;
  await n?.then((b) => b.close({ silent: true })).catch(() => {});
};

type Abertura = {
  serveUrl: string;
  inputProps: Record<string, unknown>;
  logLevel: "error";
};
const exportarPng = async (
  id: string,
  comum: Abertura,
  parcial: string,
  cancelSignal: ReturnType<typeof makeCancelSignal>["cancelSignal"],
  cancelado: () => boolean,
) => {
  const { formato, produtos } = comum.inputProps as unknown as PropsImagem;
  conferirMidias(produtos.map((p) => p.foto));
  const puppeteerInstance = await abrirNavegador();
  const c = await selectComposition({
    ...comum,
    puppeteerInstance,
    id: "imagem",
  });
  if (cancelado()) throw new Error("cancelado");
  mudar(id, { etapa: "Gerando o PNG", totalQuadros: 1 });
  await renderStill({
    ...comum,
    puppeteerInstance,
    composition: c,
    output: parcial,
    imageFormat: "png",
    overwrite: true,
    cancelSignal,
  });
  const medida = await medirPng(parcial);
  const f = FORMATOS[formato as Formato];
  if (medida !== `${f.largura}x${f.altura}`)
    throw new Error(`O PNG saiu com ${medida}, e não ${formato}.`);
  const { size } = await stat(parcial);
  const mini = await miniatura(parcial, 0, `r-${id}`);
  await rename(parcial, caminhoRender(id, "imagem"));
  mudar(id, {
    status: "concluido",
    etapa: "Pronto",
    progresso: 1,
    quadros: 1,
    arquivo: `${id}.png`,
    tamanho: size,
    mini: `${mini}?v=${Date.now()}`,
    aprovacao: "pendente",
    terminadoEm: agora(),
  });
};

const renderizar = async (
  id: string,
  composicao: string,
  props: string,
  tipo: Tipo,
) => {
  const { cancelSignal, cancel } = makeCancelSignal();
  let cancelado = false;
  atual = {
    id,
    cancelar: () => {
      cancelado = true;
      cancel();
    },
  };
  const parcial = path.join(PASTAS.tmp, `${id}.${extensao(tipo)}`);
  rodar("UPDATE trabalhos SET tentativas = tentativas + 1 WHERE id = ?", id);
  mudar(id, {
    status: "processando",
    etapa: "Abrindo a composição",
    progresso: 0,
    quadros: 0,
    erro: null,
    iniciadoEm: agora(),
    terminadoEm: null,
  });
  try {
    const inputProps = JSON.parse(props) as Record<string, unknown>;
    await rm(parcial, { force: true });
    const comum = {
      serveUrl: `${servidor}/pacote/`,
      inputProps,
      logLevel: "error" as const,
    };
    if (tipo === "imagem") {
      await exportarPng(id, comum, parcial, cancelSignal, () => cancelado);
      return;
    }
    const v = inputProps as Partial<PropsCriativo>;
    conferirMidias([...(v.takes ?? []).map((t) => t.url), v.trilha?.url]);
    const c = await selectComposition({ ...comum, id: composicao });
    if (cancelado) throw new Error("cancelado");
    mudar(id, { etapa: "Renderizando", totalQuadros: c.durationInFrames });
    let ultimo = 0;
    await renderMedia({
      ...comum,
      composition: c,
      codec: "h264",
      crf: 17,
      pixelFormat: "yuv420p",
      colorSpace: "bt709",
      audioBitrate: "192k",
      imageFormat: "jpeg",
      outputLocation: parcial,
      overwrite: true,
      cancelSignal,
      onProgress: ({ progress, renderedFrames, stitchStage }) => {
        if (cancelado || (Date.now() - ultimo < 400 && progress < 1)) return;
        ultimo = Date.now();
        mudar(id, {
          // 100% só depois do arquivo conferido e no lugar.
          progresso: Math.min(progress, 0.99),
          quadros: renderedFrames,
          etapa:
            renderedFrames < c.durationInFrames
              ? "Renderizando"
              : stitchStage === "muxing"
                ? "Juntando áudio e vídeo"
                : "Codificando",
        });
      },
    });
    const { size } = await stat(parcial);
    if (!size) throw new Error("O arquivo saiu vazio.");
    const duracao = c.durationInFrames / c.fps;
    const mini = await miniatura(parcial, Math.min(1, duracao / 2), `r-${id}`);
    await rename(parcial, caminhoRender(id));
    mudar(id, {
      status: "concluido",
      etapa: "Pronto",
      progresso: 1,
      quadros: c.durationInFrames,
      arquivo: `${id}.mp4`,
      tamanho: size,
      duracao,
      mini: `${mini}?v=${Date.now()}`,
      aprovacao: "pendente",
      terminadoEm: agora(),
    });
  } catch (e) {
    await rm(parcial, { force: true }).catch(() => {});
    // Depois de uma falha, a próxima imagem começa com um navegador limpo.
    if (tipo === "imagem") await fecharNavegador();
    const erro = e instanceof Error ? e.message : String(e);
    mudar(
      id,
      cancelado
        ? { status: "cancelado", etapa: "Cancelado", terminadoEm: agora() }
        : {
            status: "erro",
            etapa: "Falhou",
            erro: erro.slice(0, 4000),
            terminadoEm: agora(),
          },
    );
  } finally {
    atual = null;
  }
};

let girando = false;
/** Um trabalho por vez: o Remotion já usa vários núcleos dentro de cada render. */
const girar = async () => {
  if (girando || !servidor || motor.estado !== "pronto") return;
  girando = true;
  try {
    for (;;) {
      const t = um(
        "SELECT id, composicao, props, tipo FROM trabalhos WHERE status = 'fila' ORDER BY ordem LIMIT 1",
      );
      if (!t) break;
      // O MP4 abre o próprio navegador; este ficaria só ocupando memória.
      if (t.tipo !== "imagem") await fecharNavegador();
      await renderizar(
        t.id as string,
        t.composicao as string,
        t.props as string,
        t.tipo as Tipo,
      );
    }
  } finally {
    await fecharNavegador();
    girando = false;
  }
};

export const cancelar = (id: string) => {
  const t = buscarTrabalho(id);
  if (!t) throw new ErroUsuario("Trabalho não encontrado.", 404);
  if (atual?.id === id) {
    mudar(id, { etapa: "Cancelando" });
    atual.cancelar();
  } else if (t.status === "fila")
    mudar(id, {
      status: "cancelado",
      etapa: "Cancelado",
      terminadoEm: agora(),
    });
  else throw new ErroUsuario("Este trabalho já terminou.", 409);
};

export const repetir = (id: string) => {
  const t = buscarTrabalho(id);
  if (!t) throw new ErroUsuario("Trabalho não encontrado.", 404);
  if (t.status !== "erro" && t.status !== "cancelado")
    throw new ErroUsuario(
      "Só dá para repetir trabalhos com erro ou cancelados.",
      409,
    );
  mudar(id, {
    status: "fila",
    etapa: "Na fila",
    progresso: 0,
    quadros: 0,
    erro: null,
    iniciadoEm: null,
    terminadoEm: null,
  });
  void girar();
};

/** Tira do histórico. O arquivo vai para a lixeira do estúdio, não é apagado. */
export const excluir = async (id: string) => {
  const t = buscarTrabalho(id);
  if (!t) throw new ErroUsuario("Trabalho não encontrado.", 404);
  if (t.status === "fila" || t.status === "processando")
    throw new ErroUsuario("Cancele o trabalho antes de excluir.", 409);
  const arquivo = caminhoRender(id, t.tipo);
  if (existsSync(arquivo))
    await rename(
      arquivo,
      path.join(PASTAS.lixeira, path.basename(arquivo)),
    ).catch(() => {
      throw new ErroUsuario(
        "O arquivo está aberto em algum lugar. Feche e tente de novo.",
        409,
      );
    });
  rodar("DELETE FROM trabalhos WHERE id = ?", id);
};

/** Devolve à fila o que estava no meio quando o servidor parou e começa a processar. */
export const iniciarFila = async (url: string) => {
  servidor = url;
  const r = rodar(
    "UPDATE trabalhos SET status = 'fila', etapa = 'Retomado após reinício', progresso = 0, quadros = 0 WHERE status = 'processando'",
  );
  if (r.changes)
    console.log(`${r.changes} trabalho(s) retomado(s) após o reinício.`);
  if (await preparar()) void girar();
};

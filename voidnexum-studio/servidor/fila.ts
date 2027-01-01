import { existsSync } from "node:fs";
import { rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  makeCancelSignal,
  renderMedia,
  selectComposition,
} from "@remotion/renderer";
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
export const caminhoRender = (id: string) =>
  path.join(PASTAS.renders, `${id}.mp4`);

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

const conferirMidias = (p: Partial<PropsCriativo>) => {
  for (const url of [...(p.takes ?? []).map((t) => t.url), p.trilha?.url]) {
    if (!url) continue;
    const arquivo = arquivoDaUrl(url);
    if (!arquivo || !existsSync(arquivo))
      throw new Error(`Arquivo de mídia não encontrado: ${path.basename(url)}`);
  }
};

const renderizar = async (id: string, composicao: string, props: string) => {
  const { cancelSignal, cancel } = makeCancelSignal();
  let cancelado = false;
  atual = {
    id,
    cancelar: () => {
      cancelado = true;
      cancel();
    },
  };
  const parcial = path.join(PASTAS.tmp, `${id}.mp4`);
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
    conferirMidias(inputProps as Partial<PropsCriativo>);
    await rm(parcial, { force: true });
    const comum = {
      serveUrl: `${servidor}/pacote/`,
      inputProps,
      logLevel: "error" as const,
    };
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
/** Um vídeo por vez: o Remotion já usa vários núcleos dentro de cada render. */
const girar = async () => {
  if (girando || !servidor || motor.estado !== "pronto") return;
  girando = true;
  try {
    for (;;) {
      const t = um(
        "SELECT id, composicao, props FROM trabalhos WHERE status = 'fila' ORDER BY ordem LIMIT 1",
      );
      if (!t) break;
      await renderizar(
        t.id as string,
        t.composicao as string,
        t.props as string,
      );
    }
  } finally {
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

/** Tira do histórico. O MP4 vai para a lixeira do estúdio, não é apagado. */
export const excluir = async (id: string) => {
  const t = buscarTrabalho(id);
  if (!t) throw new ErroUsuario("Trabalho não encontrado.", 404);
  if (t.status === "fila" || t.status === "processando")
    throw new ErroUsuario("Cancele o trabalho antes de excluir.", 409);
  const arquivo = caminhoRender(id);
  if (existsSync(arquivo))
    await rename(arquivo, path.join(PASTAS.lixeira, `${id}.mp4`)).catch(() => {
      throw new ErroUsuario(
        "O vídeo está aberto em algum lugar. Feche e tente de novo.",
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

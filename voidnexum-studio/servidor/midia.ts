import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { open, readdir, copyFile, rename, rm, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { RenderInternals } from "@remotion/renderer";
import type { Midia, TipoTake } from "../compartilhado/tipos.ts";
import { agora, atualizar, inserir, novoId, rodar, um } from "./banco.ts";
import { arquivoDaUrl, PASTAS } from "./caminhos.ts";

export class ErroUsuario extends Error {
  status: number;
  constructor(mensagem: string, status = 400) {
    super(mensagem);
    this.status = status;
  }
}

const EXTENSOES: Record<string, Midia["tipo"]> = {
  ".mp4": "video",
  ".mov": "video",
  ".m4v": "video",
  ".webm": "video",
  ".mkv": "video",
  ".jpg": "imagem",
  ".jpeg": "imagem",
  ".png": "imagem",
  ".webp": "imagem",
  ".wav": "audio",
  ".mp3": "audio",
  ".m4a": "audio",
  ".aac": "audio",
};
/** Foto salva da web costuma vir com a extensão trocada (WebP como .jpg): vale o conteúdo. */
const extensaoReal = async (arquivo: string) => {
  const f = await open(arquivo);
  try {
    const b = Buffer.alloc(12);
    await f.read(b, 0, 12, 0);
    if (b.readUIntBE(0, 3) === 0xffd8ff) return ".jpg";
    if (b.readUInt32BE(0) === 0x89504e47) return ".png";
    if (b.toString("latin1", 0, 4) + b.toString("latin1", 8) === "RIFFWEBP")
      return ".webp";
    return null;
  } finally {
    await f.close();
  }
};
const LIMITE = 2 * 1024 ** 3;

const ff = (bin: "ffmpeg" | "ffprobe", args: string[]) =>
  RenderInternals.callFf({
    bin,
    args,
    indent: false,
    logLevel: "error",
    binariesDirectory: null,
    cancelSignal: undefined,
  });

type Sonda = {
  video: string | null;
  audio: boolean;
  pixel: string;
  largura: number;
  altura: number;
  duracao: number;
};
/** O ffprobe embutido no Remotion não lê WebP: as medidas vêm do cabeçalho do arquivo. */
const sondarWebp = async (arquivo: string): Promise<Sonda> => {
  const f = await open(arquivo);
  try {
    const b = Buffer.alloc(30);
    await f.read(b, 0, 30, 0);
    const { size } = await f.stat();
    const bloco = b.toString("latin1", 12, 16);
    const bits = b.readUInt32LE(21);
    const [largura, altura] =
      b.readUInt32LE(4) + 8 > size
        ? [0, 0] // download interrompido
        : bloco === "VP8X"
          ? [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]
          : bloco === "VP8L"
            ? [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
            : bloco === "VP8 "
              ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]
              : [0, 0];
    return {
      ...{ video: "webp", audio: false, pixel: "", duracao: 0 },
      ...{ largura, altura },
    };
  } finally {
    await f.close();
  }
};
export const sondar = async (arquivo: string): Promise<Sonda> => {
  if (path.extname(arquivo).toLowerCase() === ".webp")
    return sondarWebp(arquivo);
  const { stdout } = await ff("ffprobe", [
    ...["-v", "error", "-show_streams", "-show_format", "-of", "json", arquivo],
  ]);
  const j = JSON.parse(String(stdout)) as {
    format?: { duration?: string };
    streams?: {
      codec_type: string;
      codec_name: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      duration?: string;
      side_data_list?: { rotation?: number }[];
    }[];
  };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const giro = v?.side_data_list?.find((d) => d.rotation)?.rotation ?? 0;
  const deitado = Math.abs(giro) % 180 === 90;
  return {
    video: v?.codec_name ?? null,
    audio: !!j.streams?.some((s) => s.codec_type === "audio"),
    pixel: v?.pix_fmt ?? "",
    largura: (deitado ? v?.height : v?.width) ?? 0,
    altura: (deitado ? v?.width : v?.height) ?? 0,
    duracao: Number(v?.duration ?? j.format?.duration ?? 0) || 0,
  };
};

export const miniatura = async (
  arquivo: string,
  segundo: number,
  nome: string,
) => {
  const saida = path.join(PASTAS.minis, `${nome}.jpg`);
  await ff("ffmpeg", [
    ...["-y", "-loglevel", "error"],
    ...(segundo > 0 ? ["-ss", segundo.toFixed(3)] : []),
    ...["-i", arquivo, "-frames:v", "1", "-vf", "scale=360:-2"],
    ...["-q:v", "4", saida],
  ]);
  if (!existsSync(saida)) throw new Error("A miniatura não foi gerada.");
  return `/mini/${nome}.jpg`;
};

export type Ficha = {
  nome: string;
  tipo: TipoTake;
  marca: string;
  modelo: string;
  inicio: number;
  duracao: number;
  zoom: number;
  px: number;
  py: number;
};

export const criarTake = async (midiaId: string, f: Ficha) => {
  const m = um(
    "SELECT url,tipo,duracao,mini FROM midias WHERE id = ?",
    midiaId,
  );
  if (!m) throw new ErroUsuario("Mídia não encontrada.", 404);
  const id = novoId();
  let mini = m.mini as string | null;
  if (m.tipo === "video")
    mini = await miniatura(
      arquivoDaUrl(m.url as string)!,
      Math.min(f.inicio + f.duracao / 2, (m.duracao as number) - 0.1),
      `t-${id}`,
    );
  const { nome, tipo, marca, modelo, inicio, duracao, zoom, px, py } = f;
  inserir("takes", {
    ...{ id, midiaId, nome, tipo, marca, modelo, inicio, duracao },
    ...{ zoom, px, py, mini, criadoEm: agora() },
  });
  return id;
};

/** Confere se o corte cabe na mídia antes de gravar. */
export const validarCorte = (f: Ficha, m: Pick<Midia, "tipo" | "duracao">) => {
  if (m.tipo === "imagem") return { ...f, inicio: 0, duracao: 0 };
  if (f.duracao < 0.3)
    throw new ErroUsuario("O corte precisa de pelo menos 0,3 s.");
  if (f.inicio + f.duracao > m.duracao + 0.05)
    throw new ErroUsuario("O corte passa do fim do vídeo.");
  return f;
};

export const registrarMidia = async (
  url: string,
  nome: string,
  origem: Midia["origem"],
  hash: string | null,
  sonda?: Sonda,
) => {
  const arquivo = arquivoDaUrl(url)!;
  const tipo = EXTENSOES[path.extname(arquivo).toLowerCase()];
  const s = sonda ?? (await sondar(arquivo));
  const id = novoId();
  inserir("midias", {
    id,
    tipo,
    nome,
    url,
    mini:
      tipo !== "imagem"
        ? null
        : s.video === "webp"
          ? url // o ffmpeg embutido também não lê WebP; o arquivo serve de miniatura
          : await miniatura(arquivo, 0, `m-${id}`),
    largura: s.largura,
    altura: s.altura,
    duracao: tipo === "imagem" ? 0 : s.duracao,
    tamanho: (await stat(arquivo)).size,
    origem,
    hash,
    criadoEm: agora(),
  });
  return { id, tipo, duracao: tipo === "imagem" ? 0 : s.duracao };
};

/** Recebe o arquivo em fluxo, valida com o ffprobe e converte só se precisar. */
export const importar = async (
  corpo: Readable,
  nomeOriginal: string,
  ficha: Pick<Ficha, "tipo" | "marca" | "modelo">,
) => {
  let ext = path.extname(nomeOriginal).toLowerCase();
  const tipo = EXTENSOES[ext];
  if (!tipo)
    throw new ErroUsuario(
      `Formato ${ext || "desconhecido"} não é aceito.`,
      415,
    );
  const chave = novoId();
  let tmp = path.join(PASTAS.tmp, `${chave}${ext}`);
  const resumo = createHash("sha256");
  let recebido = 0;
  let destino: string | null = null;
  try {
    await pipeline(
      corpo,
      async function* (fonte: AsyncIterable<Buffer>) {
        for await (const parte of fonte) {
          recebido += parte.length;
          if (recebido > LIMITE)
            throw new ErroUsuario("O arquivo passa de 2 GB.", 413);
          resumo.update(parte);
          yield parte;
        }
      },
      createWriteStream(tmp),
    );
    const hash = resumo.digest("hex");
    const repetida = um("SELECT nome FROM midias WHERE hash = ?", hash);
    if (repetida)
      throw new ErroUsuario(
        `Este arquivo já está na biblioteca como “${repetida.nome}”.`,
        409,
      );
    const real = tipo === "imagem" ? await extensaoReal(tmp) : null;
    if (real && real !== ext) {
      const certo = path.join(PASTAS.tmp, `${chave}${real}`);
      await rename(tmp, certo);
      tmp = certo;
      ext = real;
    }
    const s = await sondar(tmp).catch(() => null);
    const valido =
      s &&
      (tipo === "audio"
        ? s.audio && s.duracao > 0
        : s.video && s.largura > 0 && (tipo === "imagem" || s.duracao >= 0.3));
    if (!valido)
      throw new ErroUsuario(
        "O arquivo está corrompido ou não é uma mídia válida.",
      );

    const pronto =
      tipo !== "video" ||
      (ext === ".mp4" &&
        s.video === "h264" &&
        s.pixel === "yuv420p" &&
        Math.min(s.largura, s.altura) <= 1080);
    const arquivo = `${chave}${pronto ? ext : ".mp4"}`;
    destino = path.join(PASTAS.midias, arquivo);
    if (pronto) await rename(tmp, destino);
    else {
      // O navegador não toca HEVC, 4K pesado etc.: converte e guarda o original.
      const fator = Math.min(1, 1080 / Math.min(s.largura, s.altura));
      const par = (n: number) => Math.round((n * fator) / 2) * 2;
      await ff("ffmpeg", [
        ...["-y", "-loglevel", "error", "-i", tmp, "-map", "0:v:0", "-an"],
        ...["-vf", `scale=${par(s.largura)}:${par(s.altura)}`, "-r", "30"],
        ...["-c:v", "libx264", "-crf", "15", "-preset", "fast"],
        ...["-pix_fmt", "yuv420p", "-movflags", "+faststart", destino],
      ]);
      await rename(tmp, path.join(PASTAS.originais, `${chave}${ext}`));
    }
    const nome =
      path.basename(nomeOriginal, path.extname(nomeOriginal)).slice(0, 80) ||
      "Sem nome";
    const m = await registrarMidia(
      `/midia/${arquivo}`,
      nome,
      "importada",
      hash,
      pronto ? s : undefined,
    );
    return await criarTake(m.id, {
      nome,
      ...ficha,
      tipo: tipo === "audio" ? "trilha" : ficha.tipo,
      inicio: 0,
      duracao: m.duracao,
      zoom: 1,
      px: 0.5,
      py: 0.5,
    });
  } catch (e) {
    await rm(tmp, { force: true });
    if (destino) {
      // Sem take, a mídia ficaria invisível e barraria uma nova tentativa.
      rodar(
        "DELETE FROM midias WHERE url = ?",
        `/midia/${path.basename(destino)}`,
      );
      await rm(destino, { force: true });
      await rm(path.join(PASTAS.originais, `${chave}${ext}`), { force: true });
    }
    throw e;
  }
};

export const refazerMini = async (takeId: string) => {
  const t = um(
    "SELECT t.inicio, t.duracao, m.url, m.tipo, m.duracao AS total FROM takes t JOIN midias m ON m.id = t.midiaId WHERE t.id = ?",
    takeId,
  );
  if (t?.tipo !== "video") return;
  const meio = (t.inicio as number) + (t.duracao as number) / 2;
  await miniatura(
    arquivoDaUrl(t.url as string)!,
    Math.min(meio, (t.total as number) - 0.1),
    `t-${takeId}`,
  );
  atualizar("takes", takeId, { mini: `/mini/t-${takeId}.jpg?v=${Date.now()}` });
};

/** Tira o take da biblioteca. O arquivo importado vai para a lixeira, nunca é apagado. */
export const removerTake = async (id: string) => {
  const t = um(
    "SELECT t.midiaId, m.url, m.origem FROM takes t JOIN midias m ON m.id = t.midiaId WHERE t.id = ?",
    id,
  );
  if (!t) throw new ErroUsuario("Take não encontrado.", 404);
  const irmaos = um(
    "SELECT COUNT(*) AS n FROM takes WHERE midiaId = ?",
    t.midiaId,
  );
  const ultimo = irmaos?.n === 1;
  if (ultimo && t.origem === "importada") {
    const arquivo = arquivoDaUrl(t.url as string)!;
    const destino = path.join(PASTAS.lixeira, path.basename(arquivo));
    if (existsSync(arquivo))
      await rename(arquivo, destino).catch(async () => {
        // No Windows o arquivo pode estar aberto na prévia: copia e segue.
        await copyFile(arquivo, destino);
        await rm(arquivo, { force: true }).catch(() => {});
      });
    // O original de um vídeo convertido acompanha a mídia.
    const chave = path.parse(arquivo).name;
    for (const nome of await readdir(PASTAS.originais))
      if (path.parse(nome).name === chave)
        await rename(
          path.join(PASTAS.originais, nome),
          path.join(PASTAS.lixeira, `original-${nome}`),
        );
  }

  rodar("DELETE FROM takes WHERE id = ?", id);
  if (ultimo) rodar("DELETE FROM midias WHERE id = ?", t.midiaId);
};

export const lerTrecho = (arquivo: string, de: number, ate: number) =>
  createReadStream(arquivo, { start: de, end: ate });

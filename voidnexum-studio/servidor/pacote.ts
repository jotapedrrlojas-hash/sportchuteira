import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import type { Motor } from "../compartilhado/tipos.ts";
import { PASTAS, RAIZ } from "./caminhos.ts";
import { avisar } from "./eventos.ts";

export const motor: Motor = { estado: "preparando", progresso: 0, erro: null };
const mudar = (m: Partial<Motor>) => {
  Object.assign(motor, m);
  avisar("motor", motor);
};

const assinatura = () => {
  const h = createHash("sha256");
  for (const pasta of ["src", "compartilhado"])
    for (const f of (
      readdirSync(path.join(RAIZ, pasta), { recursive: true }) as string[]
    ).sort())
      if (/\.tsx?$/.test(f))
        h.update(f).update(readFileSync(path.join(RAIZ, pasta, f)));
  return h
    .update(readFileSync(path.join(RAIZ, "package-lock.json")))
    .digest("hex");
};

/** Empacota as composições uma vez e só refaz quando o código muda. */
export const preparar = async () => {
  try {
    const marca = path.join(PASTAS.pacote, "assinatura.txt");
    const atual = assinatura();
    if (existsSync(marca) && readFileSync(marca, "utf8") === atual) {
      mudar({ estado: "pronto", progresso: 1, erro: null });
      return true;
    }
    mudar({ estado: "preparando", progresso: 0, erro: null });
    const vazio = path.join(PASTAS.tmp, "sem-publico");
    mkdirSync(vazio, { recursive: true });
    await bundle({
      entryPoint: path.join(RAIZ, "src/index.ts"),
      rootDir: RAIZ,
      outDir: PASTAS.pacote,
      // A mídia é servida por /pacote/public → pasta fabrica, sem duplicar.
      publicDir: vazio,
      publicPath: "/pacote/",
      onProgress: (p) => mudar({ progresso: p / 100 }),
    });
    writeFileSync(marca, atual);
    mudar({ estado: "pronto", progresso: 1 });
    return true;
  } catch (e) {
    mudar({ estado: "erro", erro: e instanceof Error ? e.message : String(e) });
    return false;
  }
};

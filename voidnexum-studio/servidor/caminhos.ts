import { mkdirSync } from "node:fs";
import path from "node:path";

export const RAIZ = path.resolve(import.meta.dirname, "..");
export const DADOS = path.resolve(
  process.env.VOIDNEXUM_DADOS ?? path.join(RAIZ, "dados"),
);
export const PASTAS = {
  fabrica: path.join(RAIZ, "fabrica"),
  dist: path.join(RAIZ, "dist"),
  midias: path.join(DADOS, "midias"),
  originais: path.join(DADOS, "originais"),
  minis: path.join(DADOS, "minis"),
  renders: path.join(DADOS, "renders"),
  lixeira: path.join(DADOS, "lixeira"),
  tmp: path.join(DADOS, "tmp"),
  pacote: path.join(DADOS, "pacote"),
};
for (const p of [
  "midias",
  "originais",
  "minis",
  "renders",
  "lixeira",
  "tmp",
] as const)
  mkdirSync(PASTAS[p], { recursive: true });

/** Converte uma URL de mídia (/midia/x ou /fabrica/x) no arquivo em disco. */
export const arquivoDaUrl = (url: string): string | null => {
  const [, base, resto] = /^\/(midia|fabrica)\/(.+)$/.exec(url) ?? [];
  if (!base) return null;
  const pasta = base === "midia" ? PASTAS.midias : PASTAS.fabrica;
  const alvo = path.resolve(pasta, resto);
  return alvo.startsWith(pasta + path.sep) ? alvo : null;
};

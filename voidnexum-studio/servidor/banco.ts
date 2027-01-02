import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import type { DadosImagem, Imagem } from "../compartilhado/imagens.ts";
import type {
  Criativo,
  Dados,
  Midia,
  Take,
  TemplateSalvo,
  Trabalho,
} from "../compartilhado/tipos.ts";
import { DADOS } from "./caminhos.ts";

export const db = new DatabaseSync(path.join(DADOS, "estudio.db"));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 4000;
CREATE TABLE IF NOT EXISTS midias (
  id TEXT PRIMARY KEY, tipo TEXT NOT NULL, nome TEXT NOT NULL, url TEXT NOT NULL UNIQUE,
  mini TEXT, largura INTEGER NOT NULL, altura INTEGER NOT NULL, duracao REAL NOT NULL,
  tamanho INTEGER NOT NULL, origem TEXT NOT NULL, hash TEXT, criadoEm TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS takes (
  id TEXT PRIMARY KEY, midiaId TEXT NOT NULL REFERENCES midias(id) ON DELETE CASCADE,
  nome TEXT NOT NULL, tipo TEXT NOT NULL, marca TEXT NOT NULL, modelo TEXT NOT NULL,
  inicio REAL NOT NULL, duracao REAL NOT NULL, zoom REAL NOT NULL, px REAL NOT NULL, py REAL NOT NULL,
  mini TEXT, criadoEm TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS criativos (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, lote TEXT, dados TEXT NOT NULL,
  criadoEm TEXT NOT NULL, atualizadoEm TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, dados TEXT NOT NULL, criadoEm TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trabalhos (
  ordem INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, nome TEXT NOT NULL,
  composicao TEXT NOT NULL, criativoId TEXT REFERENCES criativos(id) ON DELETE SET NULL,
  props TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'fila', etapa TEXT NOT NULL DEFAULT 'Na fila',
  progresso REAL NOT NULL DEFAULT 0, quadros INTEGER NOT NULL DEFAULT 0, totalQuadros INTEGER NOT NULL DEFAULT 0,
  tentativas INTEGER NOT NULL DEFAULT 0, erro TEXT, arquivo TEXT, tamanho INTEGER, duracao REAL, mini TEXT,
  aprovacao TEXT NOT NULL DEFAULT 'pendente', criadoEm TEXT NOT NULL, iniciadoEm TEXT, terminadoEm TEXT
);
CREATE INDEX IF NOT EXISTS trabalhos_status ON trabalhos(status, ordem);
CREATE TABLE IF NOT EXISTS ajustes (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS imagens (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, lote TEXT, dados TEXT NOT NULL,
  criadoEm TEXT NOT NULL, atualizadoEm TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS catalogo (
  id TEXT PRIMARY KEY, dados TEXT NOT NULL, craques TEXT NOT NULL DEFAULT '[]', ordem INTEGER NOT NULL DEFAULT 0
);
`);
/** Colunas novas em bancos que já existem. Só acrescenta: nada é refeito nem apagado. */
const colunas = new Set(
  db
    .prepare("PRAGMA table_info(trabalhos)")
    .all()
    .map((c) => c.name),
);
for (const [nome, tipo] of [
  ["tipo", "TEXT NOT NULL DEFAULT 'video'"],
  ["formato", "TEXT"],
  ["imagemId", "TEXT REFERENCES imagens(id) ON DELETE SET NULL"],
])
  if (!colunas.has(nome))
    db.exec(`ALTER TABLE trabalhos ADD COLUMN ${nome} ${tipo}`);

type Linha = Record<string, SQLInputValue>;
export const todos = (sql: string, ...p: SQLInputValue[]) =>
  db.prepare(sql).all(...p) as Linha[];
export const um = (sql: string, ...p: SQLInputValue[]) =>
  db.prepare(sql).get(...p) as Linha | undefined;
export const rodar = (sql: string, ...p: SQLInputValue[]) =>
  db.prepare(sql).run(...p);

export const inserir = (tabela: string, dados: Linha) => {
  const k = Object.keys(dados);
  rodar(
    `INSERT INTO ${tabela} (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`,
    ...Object.values(dados),
  );
};
export const atualizar = (tabela: string, id: string, dados: Linha) => {
  const k = Object.keys(dados);
  rodar(
    `UPDATE ${tabela} SET ${k.map((x) => `${x} = ?`).join(", ")} WHERE id = ?`,
    ...Object.values(dados),
    id,
  );
};
export const transacao = <T>(fn: () => T): T => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
};

export const agora = () => new Date().toISOString();
export const novoId = () =>
  crypto.randomUUID().replaceAll("-", "").slice(0, 16);

export const listarTakes = (): Take[] => {
  const midias = new Map(
    todos(
      "SELECT id,tipo,nome,url,mini,largura,altura,duracao,tamanho,origem FROM midias",
    ).map((m) => [m.id as string, { ...m } as unknown as Midia]),
  );
  return todos("SELECT * FROM takes ORDER BY criadoEm DESC, rowid DESC").map(
    ({ midiaId, ...t }) =>
      ({ ...t, midia: midias.get(midiaId as string)! }) as unknown as Take,
  );
};
export const mapaTakes = () => new Map(listarTakes().map((t) => [t.id, t]));

const comDados = <T>(l: Linha) =>
  ({ ...l, dados: JSON.parse(l.dados as string) as Dados }) as T;
export const listarCriativos = () =>
  todos("SELECT * FROM criativos ORDER BY atualizadoEm DESC, rowid DESC").map(
    (l) => comDados<Criativo>(l),
  );
export const buscarCriativo = (id: string) => {
  const l = um("SELECT * FROM criativos WHERE id = ?", id);
  return l ? comDados<Criativo>(l) : null;
};
const comImagem = (l: Linha) =>
  ({
    ...l,
    dados: JSON.parse(l.dados as string) as DadosImagem,
  }) as unknown as Imagem;
export const listarImagens = () =>
  todos("SELECT * FROM imagens ORDER BY criadoEm DESC, rowid DESC").map(
    comImagem,
  );
export const buscarImagem = (id: string) => {
  const l = um("SELECT * FROM imagens WHERE id = ?", id);
  return l ? comImagem(l) : null;
};
export const listarTemplates = () =>
  todos("SELECT * FROM templates ORDER BY criadoEm DESC").map((l) =>
    comDados<TemplateSalvo>(l),
  );

const CAMPOS =
  "id,nome,composicao,tipo,formato,criativoId,imagemId,status,etapa,progresso,quadros,totalQuadros,tentativas,erro,tamanho,duracao,mini,aprovacao,criadoEm,iniciadoEm,terminadoEm";
export const listarTrabalhos = () =>
  todos(`SELECT ${CAMPOS} FROM trabalhos ORDER BY ordem DESC`).map(
    (l) => ({ ...l }) as unknown as Trabalho,
  );
export const buscarTrabalho = (id: string) => {
  const l = um(`SELECT ${CAMPOS} FROM trabalhos WHERE id = ?`, id);
  return l ? ({ ...l } as unknown as Trabalho) : null;
};

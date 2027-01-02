import { existsSync, openAsBlob, readFileSync } from "node:fs";
import path from "node:path";
import { lerCodigo } from "../compartilhado/conexao.ts";
import type {
  Conexao,
  EnvioLoja,
  EstadoLoja,
} from "../compartilhado/conexao.ts";
import { ALTURA, LARGURA } from "../compartilhado/tipos.ts";
import type { Trabalho } from "../compartilhado/tipos.ts";
import {
  agora,
  atualizar,
  buscarTrabalho,
  db,
  listarTrabalhos,
  rodar,
  todos,
  transacao,
  um,
} from "./banco.ts";
import { PASTAS, RAIZ } from "./caminhos.ts";
import { avisar } from "./eventos.ts";
import { caminhoRender } from "./fila.ts";
import { ErroUsuario } from "./midia.ts";
import { motor } from "./pacote.ts";
import { abrir, guardar } from "./segredo.ts";

/**
 * Fábrica de Criativos no painel da loja. Toda conversa começa aqui, por HTTPS: a loja nunca chama este computador,
 * e o estúdio continua funcionando inteiro sem internet ou sem a loja.
 */
db.exec(`CREATE TABLE IF NOT EXISTS envios (
  trabalhoId TEXT PRIMARY KEY, lote TEXT, loteNome TEXT, ultimo TEXT, decisao TEXT NOT NULL DEFAULT 'pendente',
  previa INTEGER NOT NULL DEFAULT 0, arquivo INTEGER NOT NULL DEFAULT 0, reenviar INTEGER NOT NULL DEFAULT 0,
  removida INTEGER NOT NULL DEFAULT 0, erro TEXT, falhas INTEGER NOT NULL DEFAULT 0, tentarEm INTEGER NOT NULL DEFAULT 0
)`);
type Envio = {
  trabalhoId: string;
  lote: string | null;
  loteNome: string | null;
  ultimo: string | null;
  decisao: string;
  previa: number;
  arquivo: number;
  reenviar: number;
  removida: number;
  erro: string | null;
  falhas: number;
  tentarEm: number;
};
const envios = () => todos("SELECT * FROM envios") as unknown as Envio[];
const mudarEnvio = (id: string, e: Partial<Envio>) => {
  const k = Object.keys(e) as (keyof Envio)[];
  rodar(
    `UPDATE envios SET ${k.map((x) => `${x} = ?`).join(", ")} WHERE trabalhoId = ?`,
    ...k.map((x) => e[x] as string | number | null),
    id,
  );
};

type Guardada = {
  url: string;
  apikey: string;
  segredo: string;
  nome: string;
  desde: string;
  cursor: number;
};
const lerGuardada = () => {
  const l = um("SELECT valor FROM ajustes WHERE chave = 'loja'");
  return l ? (JSON.parse(l.valor as string) as Guardada) : null;
};
const gravarGuardada = (g: Guardada) =>
  rodar(
    "INSERT INTO ajustes (chave, valor) VALUES ('loja', ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor",
    JSON.stringify(g),
  );

let conexao: Conexao | null = null;
/** Muda a cada conexão ou desconexão: o que ainda estava no ar para a anterior é descartado. */
let vez = 0;
export const estadoLoja: EstadoLoja = {
  situacao: lerGuardada() ? "conectando" : "desligado",
  nome: lerGuardada()?.nome ?? null,
  erro: null,
  sincronizadoEm: null,
  enviando: 0,
};
let enviandoId: string | null = null;
export const listarEnvios = (): EnvioLoja[] =>
  envios().map((e) => ({
    id: e.trabalhoId,
    situacao: e.removida
      ? "removida"
      : e.arquivo && e.previa
        ? "enviado"
        : enviandoId === e.trabalhoId
          ? "enviando"
          : e.erro
            ? "erro"
            : "esperando",
    erro: e.erro,
  }));
let publicado = "";
const publicar = () => {
  const dados = { loja: estadoLoja, envios: listarEnvios() };
  const t = JSON.stringify(dados);
  if (t === publicado) return;
  publicado = t;
  avisar("loja", dados);
};
const mudarEstado = (e: Partial<EstadoLoja>) => {
  Object.assign(estadoLoja, e);
  publicar();
};

class SemRede extends Error {}
class Recusado extends Error {}

const chamar = async <T>(
  c: Conexao,
  acao: string,
  dados: unknown = {},
): Promise<T> => {
  const r = await fetch(`${c.url}/rest/v1/rpc/sc_estudio`, {
    method: "POST",
    headers: { apikey: c.apikey, "Content-Type": "application/json" },
    body: JSON.stringify({ chave: c.chave, acao, dados }),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw new SemRede("Sem conexão com a loja.");
  });
  const j = (await r.json().catch(() => null)) as {
    code?: string;
    message?: string;
  } | null;
  if (r.ok) return j as T;
  if (j?.code === "42501")
    throw new Recusado(
      "O painel da loja desconectou este estúdio. Gere um código novo para voltar.",
    );
  if (j?.code === "P0001" && j.message) throw new Error(j.message);
  if (r.status === 404 || j?.code === "PGRST202")
    throw new Error(
      "A loja ainda não tem a Fábrica de Criativos (migração 084 pendente).",
    );
  if (r.status >= 500 || r.status === 429)
    throw new SemRede("A loja está instável agora.");
  throw new Error(`A loja recusou os dados (erro ${r.status}).`);
};

const VERSAO = (
  JSON.parse(readFileSync(path.join(RAIZ, "package.json"), "utf8")) as {
    version?: string;
  }
).version;

/** Primeira linha, sem nenhum caminho deste computador. */
export const erroSemCaminhos = (erro: string) =>
  erro
    .split("\n")[0]
    .replace(/file:\/\/\S+/g, "…")
    .replace(/\b[A-Za-z]:[\\/][^"'<>|]*/g, "…")
    .replace(/(^|[\s"'(])\/(?:Users|home|root|tmp|var)\/\S*/g, "$1…")
    .slice(0, 200);

/** Lote de origem; sem lote, os formatos da mesma imagem ficam juntos. Vale o nome de quando a peça entrou. */
const loteDe = (t: Trabalho) => {
  const [tabela, origem] = t.imagemId
    ? ["imagens", t.imagemId]
    : ["criativos", t.criativoId];
  const o = origem
    ? um(`SELECT id, nome, lote FROM ${tabela} WHERE id = ?`, origem)
    : undefined;
  if (!o) return { lote: null, loteNome: null };
  if (!o.lote)
    return t.imagemId
      ? { lote: o.id as string, loteNome: o.nome as string }
      : { lote: null, loteNome: null };
  const nomes = todos(
    `SELECT nome FROM ${tabela} WHERE lote = ? ORDER BY criadoEm`,
    o.lote as string,
  ).map((x) => (x.nome as string).replace(/ · V\d+$/, ""));
  return {
    lote: o.lote as string,
    loteNome:
      new Set(nomes).size === 1
        ? nomes[0]
        : `${nomes[0].slice(0, 180)} e outros`,
  };
};

const DECISAO = {
  pendente: "pendente",
  aprovado: "aprovado",
  reprovado: "rejeitado",
} as const;
const NO_ESTUDIO: Record<string, Trabalho["aprovacao"]> = {
  pendente: "pendente",
  aprovado: "aprovado",
  rejeitado: "reprovado",
};

const ficha = (t: Trabalho, e: Envio) => ({
  id: t.id,
  nome: t.nome.trim().slice(0, 200) || "Sem nome",
  tipo: t.tipo,
  formato: t.formato ?? `${LARGURA}x${ALTURA}`,
  lote: e.lote,
  lote_nome: e.loteNome?.slice(0, 200) ?? null,
  status: t.status,
  etapa: t.etapa.slice(0, 80),
  progresso: Math.round(t.progresso * 100) / 100,
  erro: t.erro ? erroSemCaminhos(t.erro) : null,
  duracao: t.duracao,
  criado_em: t.criadoEm,
});

const incluir = (t: Trabalho) => {
  const { lote, loteNome } = loteDe(t);
  rodar(
    "INSERT OR IGNORE INTO envios (trabalhoId, lote, loteNome) VALUES (?, ?, ?)",
    t.id,
    lote,
    loteNome,
  );
};

type Resposta = {
  nome: string;
  cursor: number;
  mudancas: { id: string; decisao: string; removida: boolean }[];
};
let ultimaConversa = 0;

const sincronizar = async (c: Conexao) => {
  const minha = vez;
  const g = lerGuardada()!;
  const trabalhos = new Map(listarTrabalhos().map((t) => [t.id, t]));
  // Entra sozinho só o que nasceu depois da conexão; o histórico antigo vai quando alguém pede.
  const conhecidos = new Set(envios().map((e) => e.trabalhoId));
  for (const t of trabalhos.values())
    if (t.criadoEm >= g.desde && !conhecidos.has(t.id)) incluir(t);

  const pecas: { corpo: object; id: string; texto: string; decisao: string }[] =
    [];
  for (const e of envios()) {
    if (e.removida) continue;
    const t = trabalhos.get(e.trabalhoId);
    if (!t) {
      // Excluída aqui antes de chegar inteira: no painel ela não pode ficar "produzindo" ou "recebendo" para sempre.
      const antes = e.ultimo ? (JSON.parse(e.ultimo) as Partial<Trabalho>) : {};
      if (
        antes.status === "fila" ||
        antes.status === "processando" ||
        (antes.status === "concluido" && !e.arquivo)
      )
        pecas.push({
          ...{ id: e.trabalhoId, texto: "", decisao: e.decisao },
          corpo: { ...antes, status: "cancelado", etapa: "Cancelado" },
        });
      else rodar("DELETE FROM envios WHERE trabalhoId = ?", e.trabalhoId);
      continue;
    }
    const f = ficha(t, e);
    const texto = JSON.stringify(f);
    const decisao = DECISAO[t.aprovacao];
    const decidiu = decisao !== e.decisao && t.status === "concluido";
    if (texto === e.ultimo && !decidiu) continue;
    pecas.push({
      ...{ id: t.id, texto, decisao: decidiu ? decisao : e.decisao },
      corpo: {
        ...f,
        ...(decidiu ? { decisao } : {}),
        ...(e.reenviar ? { reenviar: true } : {}),
      },
    });
  }
  const parte = pecas.slice(0, 50);
  if (!parte.length && Date.now() - ultimaConversa < 25_000) return;
  const r = await chamar<Resposta>(c, "sincronizar", {
    ...{ cursor: g.cursor, versao: VERSAO, motor: motor.estado },
    pecas: parte.map((p) => p.corpo),
  });
  if (minha !== vez) return;
  ultimaConversa = Date.now();
  const mudaram: string[] = [];
  transacao(() => {
    for (const p of parte)
      if (p.texto)
        mudarEnvio(p.id, {
          ...{ ultimo: p.texto, decisao: p.decisao, reenviar: 0 },
        });
      else rodar("DELETE FROM envios WHERE trabalhoId = ?", p.id);
    for (const m of r.mudancas) {
      const e = um("SELECT decisao FROM envios WHERE trabalhoId = ?", m.id);
      const t = buscarTrabalho(m.id);
      if (!e || !t) continue;
      if (m.removida) {
        mudarEnvio(m.id, { removida: 1, erro: null });
        continue;
      }
      // Decidido aqui enquanto a resposta vinha: a decisão local segue na próxima volta.
      if (DECISAO[t.aprovacao] === e.decisao) {
        atualizar("trabalhos", m.id, { aprovacao: NO_ESTUDIO[m.decisao] });
        mudaram.push(m.id);
      }
      mudarEnvio(m.id, { decisao: m.decisao });
    }
    gravarGuardada({ ...g, cursor: r.cursor, nome: r.nome });
  });
  for (const id of mudaram) avisar("trabalho", buscarTrabalho(id));
  mudarEstado({
    ...{ situacao: "online", erro: null, nome: r.nome },
    sincronizadoEm: agora(),
  });
};

const MAXIMO = 50 * 1024 * 1024;
const enviarUm = async (
  c: Conexao,
  t: Trabalho,
  tipo: "previa" | "arquivo",
) => {
  const caminho =
    tipo === "arquivo"
      ? caminhoRender(t.id, t.tipo)
      : path.join(PASTAS.minis, path.basename((t.mini ?? "").split("?")[0]));
  if (!existsSync(caminho))
    throw new Error("O arquivo não está mais neste computador.");
  const corpo = await openAsBlob(caminho, {
    type:
      tipo === "previa"
        ? "image/jpeg"
        : t.tipo === "video"
          ? "video/mp4"
          : "image/png",
  });
  if (corpo.size > MAXIMO)
    throw new Error(
      "Arquivo acima de 50 MB, o limite da loja. Baixe por aqui.",
    );
  const { chave } = await chamar<{ chave: string }>(c, "enviar", {
    ...{ id: t.id, tipo, tamanho: corpo.size },
  });
  if (!/^[0-9a-f-]{36}\/[0-9a-f]{64}\.(png|jpg|mp4)$/.test(chave))
    throw new Error("A loja respondeu um endereço inesperado.");
  const r = await fetch(`${c.url}/storage/v1/object/criativos/${chave}`, {
    method: "POST",
    headers: { apikey: c.apikey, "x-upsert": "false" },
    body: corpo,
    redirect: "error",
    signal: AbortSignal.timeout(600_000),
  }).catch(() => {
    throw new SemRede("A conexão caiu no meio do envio.");
  });
  await r.body?.cancel();
  if (!r.ok) throw new Error(`A loja recusou o arquivo (erro ${r.status}).`);
  await chamar(c, "enviado", { id: t.id, chave });
};

/** Prévias primeiro, depois os arquivos, um por vez: não disputa a internet nem o render. */
let enviando = false;
const enviarPendentes = async (c: Conexao) => {
  if (enviando) return;
  enviando = true;
  const minha = vez;
  try {
    for (;;) {
      const fila = envios()
        .filter(
          (e) =>
            e.ultimo &&
            !e.removida &&
            !e.reenviar &&
            !(e.previa && e.arquivo) &&
            (JSON.parse(e.ultimo) as Trabalho).status === "concluido",
        )
        .sort((a, b) => a.previa - b.previa);
      estadoLoja.enviando = fila.length;
      const e = fila.find((x) => x.tentarEm <= Date.now());
      const t = e && buscarTrabalho(e.trabalhoId);
      if (!e || !t || minha !== vez) break;
      enviandoId = t.id;
      publicar();
      const tipo = e.previa ? "arquivo" : "previa";
      try {
        await enviarUm(c, t, tipo);
        if (minha === vez)
          mudarEnvio(t.id, { [tipo]: 1, erro: null, falhas: 0, tentarEm: 0 });
      } catch (x) {
        if (x instanceof Recusado || minha !== vez) throw x;
        const falhas = e.falhas + 1;
        mudarEnvio(t.id, {
          ...{ falhas, erro: (x as Error).message },
          tentarEm: Date.now() + Math.min(3600, 30 * 2 ** falhas) * 1000,
        });
        if (x instanceof SemRede) throw x;
      }
    }
  } finally {
    enviando = false;
    enviandoId = null;
    publicar();
  }
};

const falhou = (e: unknown, minha: number) => {
  if (minha !== vez) return;
  const erro = e instanceof Error ? e.message : String(e);
  if (e instanceof Recusado) conexao = null;
  mudarEstado({
    situacao: e instanceof Recusado ? "recusado" : "offline",
    erro,
  });
};

/** Intervalo entre conversas; os testes encurtam. */
const PASSO = Number(process.env.VOIDNEXUM_PASSO) || 4000;
let seguidas = 0;
const girar = async () => {
  const c = conexao;
  const minha = vez;
  if (c)
    try {
      await sincronizar(c);
      seguidas = 0;
      // O envio segue em paralelo: um vídeo subindo não congela o progresso no painel.
      void enviarPendentes(c).catch((e: unknown) => falhou(e, minha));
      publicar();
    } catch (e) {
      seguidas++;
      falhou(e, minha);
    }
  // Sem a loja, espera cada vez mais: 8 s, 16 s… até 1 minuto.
  setTimeout(
    () => void girar(),
    Math.min(60_000, PASSO * 2 ** Math.min(seguidas, 4)),
  ).unref();
};

export const iniciarLoja = async () => {
  const g = lerGuardada();
  if (g)
    try {
      conexao = {
        ...{ url: g.url, apikey: g.apikey },
        chave: await abrir(g.segredo),
      };
    } catch {
      mudarEstado({
        situacao: "recusado",
        erro: "Não consegui abrir a chave guardada neste computador. Gere um código novo no painel da loja.",
      });
    }
  void girar();
};

export const conectar = async (codigo: string) => {
  let c: Conexao;
  try {
    c = lerCodigo(codigo);
  } catch (e) {
    throw new ErroUsuario((e as Error).message);
  }
  const r = await chamar<Resposta>(c, "sincronizar", {
    ...{ versao: VERSAO, motor: motor.estado },
  }).catch((e: unknown) => {
    throw new ErroUsuario(
      e instanceof Recusado
        ? "Este código foi desligado ou já não vale. Gere outro no painel da loja."
        : (e as Error).message,
      502,
    );
  });
  const segredo = await guardar(c.chave).catch((e: Error) => {
    throw new ErroUsuario(e.message, 500);
  });
  vez++;
  transacao(() => {
    rodar("DELETE FROM envios");
    gravarGuardada({
      ...{ url: c.url, apikey: c.apikey, segredo, nome: r.nome },
      ...{ desde: agora(), cursor: r.cursor },
    });
  });
  conexao = c;
  seguidas = 0;
  mudarEstado({
    ...{ situacao: "online", nome: r.nome, erro: null, enviando: 0 },
    sincronizadoEm: agora(),
  });
};

export const desconectar = () => {
  vez++;
  conexao = null;
  rodar("DELETE FROM ajustes WHERE chave = 'loja'");
  rodar("DELETE FROM envios");
  mudarEstado({
    ...{ situacao: "desligado", nome: null, erro: null },
    ...{ sincronizadoEm: null, enviando: 0 },
  });
};

/** Manda uma exportação antiga, tenta de novo agora ou devolve ao painel uma que foi removida lá. */
export const mandarParaLoja = (id: string) => {
  if (!conexao)
    throw new ErroUsuario("Conecte o estúdio à loja primeiro.", 409);
  const t = buscarTrabalho(id);
  if (!t) throw new ErroUsuario("Trabalho não encontrado.", 404);
  incluir(t);
  const e = um("SELECT removida FROM envios WHERE trabalhoId = ?", id)!;
  mudarEnvio(id, {
    ...{ erro: null, falhas: 0, tentarEm: 0 },
    ...(e.removida
      ? { removida: 0, reenviar: 1, previa: 0, arquivo: 0, ultimo: null }
      : {}),
  });
  publicar();
};

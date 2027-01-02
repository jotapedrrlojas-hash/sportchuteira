/** O que o código de conexão carrega. A chave é um segredo: nunca sai do servidor do estúdio. */
export type Conexao = { url: string; apikey: string; chave: string };

/** Só o Supabase da loja, por HTTPS. O endereço local existe para os testes. */
const SUPABASE = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/;
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}(\/local-supabase)?$/;

/** Lê o código gerado em Marketing › Fábrica de Criativos, no painel da loja. */
export const lerCodigo = (codigo: string): Conexao => {
  let c: Partial<Record<"u" | "k" | "s", unknown>> = {};
  const [, corpo] =
    /^SCF1\.([A-Za-z0-9_-]{20,2000})$/.exec(codigo.trim()) ?? [];
  try {
    c = JSON.parse(
      atob((corpo ?? "").replaceAll("-", "+").replaceAll("_", "/")),
    ) as typeof c;
  } catch {
    /* cai na conferência abaixo */
  }
  const { u, k, s } = c;
  if (
    typeof u !== "string" ||
    typeof k !== "string" ||
    !/^[\w.-]{1,500}$/.test(k) ||
    typeof s !== "string" ||
    !/^[0-9a-f]{64}$/.test(s)
  )
    throw new Error(
      "Este código não é válido. Copie de novo no painel da loja.",
    );
  if (!SUPABASE.test(u) && !LOCAL.test(u))
    throw new Error("O endereço deste código não é da loja.");
  return { url: u, apikey: k, chave: s };
};

export type EstadoLoja = {
  /** desligado: nunca conectou. recusado: o painel desconectou este estúdio. */
  situacao: "desligado" | "conectando" | "online" | "offline" | "recusado";
  nome: string | null;
  erro: string | null;
  sincronizadoEm: string | null;
  enviando: number;
};
/** Situação de cada exportação na loja. Sem registro: só existe neste computador. */
export type EnvioLoja = {
  id: string;
  situacao: "esperando" | "enviando" | "enviado" | "erro" | "removida";
  erro: string | null;
};

/**
 * Conexões da loja com o banco (pg.Pool), preparadas para a Vercel.
 *
 * O pooler do Supabase tem um limite de clientes. Cada instância da Vercel tem o seu pool, e uma instância suspensa
 * não roda os timers do pg: as conexões ociosas ficavam presas e, com várias instâncias, o pooler recusava as novas
 * (XX000) e a loja respondia 503. Por isso:
 * - attachDatabasePool fecha as conexões ociosas antes de a instância ser suspensa;
 * - conexão recusada por lotação é tentada de novo, com espera curta. Só a CONEXÃO é repetida, nunca uma consulta
 *   já enviada: nenhum pedido ou pagamento pode ser gravado duas vezes por isso.
 */
import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

const ESPERAS_MS = [150, 400, 900];
/** Recusas passageiras ao CONECTAR: pooler lotado (XX000), banco lotado (53300) ou rede. */
const PASSAGEIROS = new Set(['XX000', '53300', 'ECONNRESET', 'ECONNREFUSED']);

/** Motivo seguro para o log: nunca a mensagem inteira (pode conter usuário e endereço). */
export function motivoConexao(error) {
  const m = String(error?.message ?? '');
  if (/max ?clients|EMAXCONN|too many (clients|connections)|remaining connection slots/i.test(m)) return 'LIMITE_DE_CONEXOES';
  return /^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO';
}

export function criarPool(options, { Pool = pg.Pool, esperas = ESPERAS_MS, log = console.error, attach = attachDatabasePool } = {}) {
  class PoolComEspera extends Pool {
    // pool.query também passa por aqui (com callback).
    connect(cb) {
      const abrir = async () => {
        for (let i = 0; ; i += 1) {
          try { return await super.connect(); } catch (error) {
            if (!PASSAGEIROS.has(error?.code) || i >= esperas.length) { log('banco.conexao', motivoConexao(error)); throw error; }
            await new Promise((ok) => setTimeout(ok, esperas[i] * (0.75 + Math.random() / 2)));
          }
        }
      };
      if (typeof cb !== 'function') return abrir();
      abrir().then((client) => cb(undefined, client, client.release), (error) => cb(error, undefined, () => {}));
      return undefined;
    }
  }
  const pool = new PoolComEspera({ max: 3, idleTimeoutMillis: 5000, ...options });
  attach(pool);
  return pool;
}

/** Aviso para o log quando a DATABASE_URL usa o pooler do Supabase em modo sessão (5432), que aceita bem menos clientes. */
export function avisoPorta(url) {
  return /\.pooler\.supabase\.com$/i.test(url.hostname) && (url.port || '5432') !== '6543'
    ? `DATABASE_URL na porta ${url.port || '5432'} (modo sessão): use o Transaction pooler, porta 6543.` : null;
}

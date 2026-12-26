/**
 * Remetente dos códigos de "Entrar / Minha conta" (migração 077), separado do Gmail do marketing.
 *
 * - Conta do login conectada: os códigos saem só por ela. O marketing nunca usa esta conexão (recuperacao-email.mjs abre só a dele).
 * - Ainda não conectada (ou sem a 077): os códigos seguem pelo Gmail do marketing, como antes.
 * - Conta do login conectada mas com falha certa (autorização vencida, limite ou bloqueio): o código sai pela RESERVA, o Gmail do
 *   marketing, com teto próprio e baixo. Se o Gmail não respondeu, o código pode ter saído: não tenta de novo.
 */
import { GMAIL_REMETENTE, ErroGmail, montarMime, abrirConexaoGmail, marcarGmailExpirado } from './gmail.mjs';

/** Teto dos códigos em 24 h, somando todos os remetentes. Não usa a cota de 100 da recuperação por e-mail. */
export const LIMITE_CODIGOS_DIA = 200;
/** Teto da reserva em 24 h: um problema no login não pode gastar a conta do marketing. */
export const LIMITE_RESERVA_DIA = 50;

/** O que já existe no banco. identidade: a tabela do marketing guarda qual conta foi conectada (refazer a 059 tira essas colunas). */
export async function esquemaConexoes(db) {
  return (await db.query(`SELECT to_regclass('sports.gmail_conexao') IS NOT NULL AS marketing, to_regclass('sports.gmail_conexao_login') IS NOT NULL AS login,
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'sports' AND table_name = 'gmail_conexao' AND column_name = 'conta_id') AS identidade`)).rows[0];
}
/** Conexões sem segredos: { migrado, login, marketing }. Cada uma é null ou { situacao, conta_id, conta_email, conectado_em, ... }. */
export async function lerConexoes(db) {
  const t = await esquemaConexoes(db);
  const ler = async (tabela, colunas) => (await db.query(`SELECT situacao, conectado_em${colunas} FROM sports.${tabela} WHERE singleton`)).rows[0] ?? null;
  return { migrado: t.login,
    marketing: t.marketing ? await ler('gmail_conexao', t.identidade ? ', conta_id, conta_email' : '') : null,
    login: t.login ? await ler('gmail_conexao_login', ', conta_id, conta_email, falha_codigo, falha_em') : null };
}

/** gmail: cliente do marketing. gmailLogin: cliente do login (null = sem chaves). */
export function createRemetenteLogin({ db, gmail = null, gmailLogin = null, limiteReserva = LIMITE_RESERVA_DIA, log = console.error }) {
  /** Ordem de tentativa. "separado" continua valendo com a conta vencida: o que muda é usar a reserva, com teto. */
  async function rotas() {
    const { migrado, login, marketing } = await lerConexoes(db);
    const separado = ['conectado', 'expirado'].includes(login?.situacao);
    const atual = gmail && marketing?.situacao === 'conectado';
    const lista = separado ? [...(gmailLogin && login.situacao === 'conectado' ? ['login'] : []), ...(atual ? ['reserva'] : [])] : atual ? ['marketing'] : [];
    return { migrado, separado, lista };
  }
  const usadosReserva = async () => (await db.query("SELECT count(*)::int AS n FROM sports.conta_codigos WHERE remetente = 'reserva' AND criado_em > now() - interval '24 hours'")).rows[0].n;

  /** Existe por onde mandar um código agora? */
  async function disponivel() {
    const { lista } = await rotas();
    return lista.length > 0 && (lista[0] !== 'reserva' || await usadosReserva() < limiteReserva);
  }

  const registrarFalha = (codigo) => db.query(codigo ? 'UPDATE sports.gmail_conexao_login SET falha_codigo = $1, falha_em = now() WHERE singleton'
    : 'UPDATE sports.gmail_conexao_login SET falha_codigo = $1, falha_em = NULL WHERE singleton AND falha_codigo IS NOT NULL', [codigo])
    .catch(() => log('conta.remetente', 'REGISTRO_FALHOU'));

  /** Uma tentativa por uma conexão. Lança ErroGmail. */
  async function tentar(rota, mensagem) {
    const uso = rota === 'login' ? 'login' : 'marketing';
    const cliente = uso === 'login' ? gmailLogin : gmail;
    let conexao;
    try {
      conexao = await abrirConexaoGmail(db, cliente, uso);
      await cliente.enviar(conexao.acesso, montarMime({ ...mensagem, de: conexao.email ?? GMAIL_REMETENTE, transacional: true }));
    } catch (e) {
      const erro = e instanceof ErroGmail ? e : new ErroGmail('ERRO_INTERNO');
      if (conexao) await marcarGmailExpirado(db, erro.codigo, conexao.cifrado, uso);
      // Só o que é da conta (parar): endereço recusado não é problema do remetente.
      if (uso === 'login' && (erro.parar || erro.resultado === 'incerto')) await registrarFalha(erro.codigo);
      throw erro;
    }
    if (uso === 'login') await registrarFalha(null);
  }

  /** Envia o código `id` (sports.conta_codigos). Devolve a rota usada ou lança o último ErroGmail. */
  async function enviarCodigo(id, mensagem) {
    const { migrado, lista } = await rotas();
    let ultimo = new ErroGmail('AUTORIZACAO_EXPIRADA', { parar: true });
    for (const rota of lista) {
      if (rota === 'reserva' && await usadosReserva() >= limiteReserva) { log('conta.remetente', 'RESERVA_ESGOTADA'); break; }
      if (migrado) await db.query('UPDATE sports.conta_codigos SET remetente = $2 WHERE id = $1', [id, rota]);
      try { await tentar(rota, mensagem); return rota; } catch (e) {
        ultimo = e;
        log('conta.codigo.envio', rota, e.codigo);
        if (e.resultado !== 'falhou' || !e.parar) break;
      }
    }
    throw ultimo;
  }

  return { disponivel, enviarCodigo, testar: (mensagem) => tentar('login', mensagem) };
}

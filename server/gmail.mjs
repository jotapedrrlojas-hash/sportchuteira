/**
 * Gmail (só envio): OAuth 2.0 de servidor web com o escopo gmail.send e envio por users.messages.send.
 * Com este escopo a loja NÃO lê a caixa de entrada. Depois da migração 077, a conexão pede também "openid email", só para saber
 * qual conta autorizou e impedir que o login e o marketing usem a mesma.
 *
 * Documentação: developers.google.com/identity/protocols/oauth2/web-server,
 * developers.google.com/identity/openid-connect/openid-connect, developers.google.com/workspace/gmail/api/guides/sending e .../guides/handle-errors.
 *
 * Segredos: GMAIL_OAUTH_CLIENT_ID e GMAIL_OAUTH_CLIENT_SECRET ficam só na Vercel. O token de atualização vai para o banco
 * cifrado (AES-256-GCM) com uma chave derivada do client secret: se o secret for trocado, basta conectar de novo.
 * Nenhum erro daqui leva token, código ou resposta do Google para o log ou para o painel.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export const GMAIL_REMETENTE = 'sportschuteirasofc@gmail.com';
export const GMAIL_ESCOPO = 'https://www.googleapis.com/auth/gmail.send';
const ESCOPOS_IDENTIDADE = ['openid', 'email', 'https://www.googleapis.com/auth/userinfo.email'];
const AUTORIZAR = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOGAR = 'https://oauth2.googleapis.com/revoke';
const ENVIAR = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/** { clientId, clientSecret } ou { faltam: [nomes das variáveis] } (sem valores). */
export function gmailConfig(env = process.env, prefixo = 'GMAIL_OAUTH') {
  const [nomeId, nomeSecret] = [prefixo + '_CLIENT_ID', prefixo + '_CLIENT_SECRET'];
  const clientId = env[nomeId]?.trim() ?? '';
  const clientSecret = env[nomeSecret]?.trim() ?? '';
  const faltam = [];
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) faltam.push(nomeId);
  if (clientSecret.length < 16) faltam.push(nomeSecret);
  return faltam.length ? { faltam } : { clientId, clientSecret };
}
/**
 * Cliente OAuth do login: o próprio (GMAIL_LOGIN_OAUTH_*) ou, sem nenhuma das duas variáveis, o mesmo do marketing.
 * App "Pessoal" no Google Cloud só aceita a conta que o criou: nesse caso o login precisa do próprio.
 */
export function gmailLoginConfig(env = process.env) {
  if (!env.GMAIL_LOGIN_OAUTH_CLIENT_ID?.trim() && !env.GMAIL_LOGIN_OAUTH_CLIENT_SECRET?.trim()) return gmailConfig(env);
  return gmailConfig(env, 'GMAIL_LOGIN_OAUTH');
}

/** codigo: curto e sem dados. resultado: 'falhou' (com certeza não saiu) ou 'incerto'. parar: não adianta tentar os próximos. */
export class ErroGmail extends Error {
  constructor(codigo, { resultado = 'falhou', parar = false } = {}) {
    super(codigo);
    this.codigo = codigo; this.resultado = resultado; this.parar = parar;
  }
}

const ascii = (s) => /^[\x20-\x7e]*$/.test(s);
/** Cabeçalho com acentos (RFC 2047), em pedaços de até 75 caracteres. Quebras de linha nunca passam. */
export function cabecalhoMime(valor) {
  const texto = String(valor).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (ascii(texto) && !texto.includes('=?')) return texto;
  const partes = [];
  let atual = '';
  for (const ch of texto) {
    if (Buffer.byteLength(atual + ch) > 42) { partes.push(atual); atual = ''; }
    atual += ch;
  }
  if (atual) partes.push(atual);
  return partes.map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n ');
}
const b64linhas = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');

/**
 * Mensagem MIME com UM destinatário, texto + HTML e descadastro de um clique (RFC 8058).
 * transacional: aviso pedido pela própria pessoa (código de entrada na conta), sem descadastro. Ofertas nunca usam.
 */
export function montarMime({ para, assunto, texto, html, linkDescadastro, transacional = false, de = GMAIL_REMETENTE, nome = 'SportsChuteiras' }) {
  // Sem vírgula, espaço, aspas ou <>: um endereço só, sem chance de virar dois destinatários.
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$/i.test(para ?? '')) throw new ErroGmail('DESTINATARIO_INVALIDO');
  if (!transacional && !/^https?:\/\/[^\s<>]+$/.test(linkDescadastro ?? '')) throw new ErroGmail('SEM_DESCADASTRO');
  const limite = 'sc_' + randomBytes(12).toString('hex');
  const parte = (tipo, corpo) => `--${limite}\r\nContent-Type: ${tipo}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64linhas(corpo)}\r\n`;
  return [
    `From: ${cabecalhoMime(nome)} <${de}>`, `To: ${para}`, `Subject: ${cabecalhoMime(assunto)}`,
    ...(transacional ? ['Auto-Submitted: auto-generated'] : [`List-Unsubscribe: <${linkDescadastro}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click']),
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${limite}"`, '',
    parte('text/plain', texto) + parte('text/html', html) + `--${limite}--`, '',
  ].join('\r\n');
}

/** Tabela de cada conexão. São independentes: conta, token, situação e falhas de uma não mexem na outra. */
export const CONEXOES = { marketing: 'gmail_conexao', login: 'gmail_conexao_login' };

/** Só marca a conexão que falhou: não derruba uma reconexão feita no meio do envio. */
export async function marcarGmailExpirado(db, codigo, cifrado, uso = 'marketing') {
  if (codigo === 'AUTORIZACAO_EXPIRADA') await db.query(`UPDATE sports.${CONEXOES[uso]} SET situacao = 'expirado' WHERE singleton AND token_cifrado = $1`, [cifrado]);
}
/** Token de acesso da conta conectada no painel, só para esta requisição (não fica guardado). email: só na conexão do login. */
export async function abrirConexaoGmail(db, gmail, uso = 'marketing') {
  const { rows: [c] } = await db.query(`SELECT token_cifrado, situacao${uso === 'login' ? ', conta_email' : ''} FROM sports.${CONEXOES[uso]} WHERE singleton`);
  if (!gmail || !c?.token_cifrado || c.situacao !== 'conectado') throw new ErroGmail('AUTORIZACAO_EXPIRADA', { parar: true });
  try { return { cifrado: c.token_cifrado, acesso: await gmail.acesso(gmail.decifrar(c.token_cifrado)), email: c.conta_email ?? null }; }
  catch (e) { await marcarGmailExpirado(db, e.codigo, c.token_cifrado, uso); throw e; }
}

const emailComparavel = (e) => {
  const [nome, dominio = ''] = String(e ?? '').trim().toLowerCase().split('@');
  return /^(gmail|googlemail)\.com$/.test(dominio) ? nome.split('+')[0].replaceAll('.', '') + '@gmail.com' : nome + '@' + dominio;
};
/** a, b: { id, email }. O "sub" do Google é único por conta e não muda; o e-mail cobre quando só um lado tem o "sub". */
export const mesmaConta = (a, b) => Boolean((a?.id && b?.id && a.id === b.id) || (a?.email && b?.email && emailComparavel(a.email) === emailComparavel(b.email)));

/** Conta do id_token. Ele chega direto do Google por HTTPS, em troca do client secret: basta conferir emissor, cliente e e-mail. */
function contaDoIdToken(idToken, clientId) {
  try {
    const p = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    const ok = ['https://accounts.google.com', 'accounts.google.com'].includes(p.iss) && p.aud === clientId && [true, 'true'].includes(p.email_verified)
      && typeof p.sub === 'string' && p.sub && p.sub.length <= 255 && typeof p.email === 'string' && /^[^@\s<>,"]{1,64}@[a-z0-9.-]{1,180}$/i.test(p.email);
    return ok ? { id: p.sub, email: p.email.toLowerCase() } : null;
  } catch { return null; }
}

/** redirectUri: precisa ser idêntico ao cadastrado no Google Cloud. uso: 'marketing' ou 'login'. fetchImpl: falso nos testes. */
export function createGmail({ clientId, clientSecret, redirectUri, uso = 'marketing', fetchImpl = fetch, tempoMs = 8000 }) {
  // Chave diferente por uso: o token de uma conexão não abre na outra.
  const chave = Buffer.from(hkdfSync('sha256', clientSecret, 'sportschuteiras', uso === 'login' ? 'gmail:login:v1' : 'gmail:token:v1', 32));
  const post = (url, campos) => fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(campos).toString(), redirect: 'error', signal: AbortSignal.timeout(tempoMs) });

  async function pedirToken(campos) {
    let r; let corpo;
    try {
      r = await post(TOKEN, { client_id: clientId, client_secret: clientSecret, ...campos });
      corpo = await r.json().catch(() => null);
    } catch { throw new ErroGmail('GOOGLE_SEM_RESPOSTA', { parar: true }); }
    if (r.ok && corpo?.access_token) return corpo;
    const erro = corpo?.error;
    if (erro === 'invalid_grant') throw new ErroGmail('AUTORIZACAO_EXPIRADA', { parar: true });
    if (['invalid_client', 'deleted_client', 'unauthorized_client'].includes(erro)) throw new ErroGmail('CLIENTE_INVALIDO', { parar: true });
    if (erro === 'redirect_uri_mismatch') throw new ErroGmail('REDIRECIONAMENTO_DIFERENTE', { parar: true });
    throw new ErroGmail('GOOGLE_RECUSOU', { parar: true });
  }

  const api = {
    redirectUri, clientId,
    /** identidade: pede também qual conta autorizou (openid + e-mail), para o login e o marketing não usarem a mesma. */
    urlAutorizacao(estado, { identidade = false } = {}) {
      const u = new URL(AUTORIZAR);
      u.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: identidade ? 'openid email ' + GMAIL_ESCOPO : GMAIL_ESCOPO,
        access_type: 'offline', ...(uso === 'login' ? { prompt: 'select_account consent' } : { prompt: 'consent', login_hint: GMAIL_REMETENTE }), state: estado }).toString();
      return u.toString();
    },
    /**
     * Troca o código por { refresh, conta: { id, email } | null }. Recusa se o Google conceder mais do que enviar (e dizer qual é a conta).
     * podeRevogar(conta): revogar derruba TODA a autorização daquela conta neste cliente OAuth, inclusive a da outra conexão.
     */
    async trocarCodigo(code, { podeRevogar = () => true } = {}) {
      const t = await pedirToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      const conta = contaDoIdToken(t.id_token, clientId);
      const escopos = String(t.scope ?? '').trim().split(/\s+/);
      if (!escopos.includes(GMAIL_ESCOPO) || !escopos.every((e) => e === GMAIL_ESCOPO || ESCOPOS_IDENTIDADE.includes(e))) {
        if (await podeRevogar(conta)) await api.revogar(t.refresh_token || t.access_token);
        throw new ErroGmail('ESCOPO_DIFERENTE', { parar: true });
      }
      if (!t.refresh_token) throw new ErroGmail('SEM_TOKEN_DE_ATUALIZACAO', { parar: true });
      return { refresh: t.refresh_token, conta };
    },
    async acesso(refreshToken) { return (await pedirToken({ grant_type: 'refresh_token', refresh_token: refreshToken })).access_token; },
    async revogar(token) { try { return (await post(REVOGAR, { token })).ok; } catch { return false; } },
    cifrar(token) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', chave, iv);
      const corpo = Buffer.concat([c.update(token, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), corpo]).toString('base64');
    },
    decifrar(texto) {
      try {
        const b = Buffer.from(texto, 'base64');
        const d = createDecipheriv('aes-256-gcm', chave, b.subarray(0, 12), { authTagLength: 16 });
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
      } catch { throw new ErroGmail('AUTORIZACAO_EXPIRADA', { parar: true }); } // client secret trocado: conectar de novo
    },
    /** Envia UMA mensagem. Devolve o ID do Gmail ou lança ErroGmail. Nunca repete sozinho. */
    async enviar(accessToken, mime) {
      let r;
      try {
        r = await fetchImpl(ENVIAR, { method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ raw: Buffer.from(mime, 'utf8').toString('base64url') }), redirect: 'error', signal: AbortSignal.timeout(tempoMs) });
      } catch { throw new ErroGmail('SEM_RESPOSTA', { resultado: 'incerto' }); } // pode ter saído: não reenviar
      if (r.ok) {
        const j = await r.json().catch(() => null);
        return String(j?.id ?? '').slice(0, 100) || null;
      }
      if (r.status >= 500) throw new ErroGmail('GMAIL_' + r.status, { resultado: 'incerto' });
      if (r.status === 401) throw new ErroGmail('AUTORIZACAO_EXPIRADA', { parar: true });
      if (r.status === 429) throw new ErroGmail('LIMITE_DO_GMAIL', { parar: true });
      if (r.status === 403) {
        const motivo = (await r.json().catch(() => null))?.error?.errors?.[0]?.reason;
        throw new ErroGmail(/limitExceeded$/i.test(motivo ?? '') ? 'LIMITE_DO_GMAIL' : 'SEM_PERMISSAO', { parar: true });
      }
      throw new ErroGmail('RECUSADO_' + r.status);
    },
  };
  return api;
}

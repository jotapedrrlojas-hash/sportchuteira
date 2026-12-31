/**
 * Conta do cliente ("Entrar / Minha conta"), migrações 074 e 080. Login OPCIONAL e sem senha: código de 6 números por e-mail.
 * Vale também para quem ainda não comprou (080). Telas em conta-telas.mjs, banco em conta-dados.mjs.
 *
 *   GET  /minha-conta                          entrar (e-mail → código) ou o resumo da conta
 *   GET  /minha-conta/pedidos | /pedido/:n     pedidos do e-mail logado; /pedido/:n/comprar-novamente refaz o carrinho
 *   GET  /minha-conta/favoritos | enderecos | cupons | trocas | atendimento | configuracoes
 *   POST /minha-conta/codigo | entrar | sair   código, sessão e saída
 *   GET  /previa-conta/:token                  rascunho do painel (Área do cliente)
 *
 * Segurança:
 * - Posse do e-mail é a única prova aceita. CPF, telefone e número de pedido nunca liberam nada. Pedidos antigos só aparecem
 *   depois do código, porque toda consulta filtra pelo e-mail da sessão (e pela loja).
 * - A resposta de "pedir código" é a mesma para qualquer e-mail e sai antes de a loja procurar a compra (nem o tempo denuncia).
 * - E-mail sem compra nem cadastro tem uma cota diária própria (metade do total): ninguém usa a loja para disparar mensagens em
 *   massa, nem esgota os códigos de quem já é cliente.
 * - O código vale 10 minutos, 5 tentativas e um uso, só no navegador que pediu. No banco ficam apenas hashes.
 * - Sem a 074, sem um Gmail conectado ou com LOGIN_CLIENTE=desligado, a entrada some e a loja segue como antes. Sem a 080,
 *   continuam o login de quem já comprou, os pedidos e o endereço único.
 */
import express from 'express';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { limitar } from './limite-banco.mjs';
import { esc } from './store-markup.mjs';
import { createRemetenteLogin, LIMITE_CODIGOS_DIA } from './remetente-login.mjs';
import { parseBuyer, juntarNoCarrinho } from './loja-checkout.mjs';
import { decryptCpf } from './cpf-cripto.mjs';
import { savedCoupon, saveCoupon, normalizeCoupon } from './cupom-salvo.mjs';
import { shippingOptions } from './store-config.mjs';
import { createContaDados, TIPOS_SOLICITACAO, PEDIDOS_PAGOS } from './conta-dados.mjs';
import * as tela from './conta-telas.mjs';
import { moduloLigado } from '../admin-web/conta-textos.mjs';

export { situacaoPagamento } from './conta-telas.mjs';

const MIN = 60_000;
export const CODIGO_MINUTOS = 10;
export const CODIGO_TENTATIVAS = 5;
export const SESSAO_DIAS = 30;
export const REENVIO_SEGUNDOS = 45;
const CODIGOS_POR_EMAIL_HORA = 5;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/;
const hash = (s) => createHash('sha256').update(s).digest('hex');
const novoToken = () => randomBytes(32).toString('base64url');
const codigoErro = (e) => (/^[A-Z0-9_]{1,40}$/.test(e?.code ?? '') ? e.code : 'SEM_CODIGO');
const linha = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const texto = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** ***.456.789-** : o suficiente para o cliente reconhecer, sem revelar o documento. */
export const mascararCpf = (d) => String(d).replace(/^\d{3}(\d{3})(\d{3})\d{2}$/, '•••.$1.$2-••');

export function montarEmailCodigo(codigo) {
  const aviso = `Ele vale por ${CODIGO_MINUTOS} minutos e só funciona no aparelho em que você pediu.`;
  const seguranca = 'Não compartilhe este código: a loja nunca pede por telefone ou WhatsApp. Se não foi você quem pediu, ignore este e-mail.';
  return {
    assunto: 'Seu código para entrar na SportsChuteiras',
    texto: `Seu código para entrar na SportsChuteiras é: ${codigo}\n\n${aviso}\n\n${seguranca}\n`,
    html: '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
      '<body style="margin:0;padding:0;background:#f2f5fa"><div style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:Arial,Helvetica,sans-serif">' +
      '<div style="background:#05070d;border-radius:14px 14px 0 0;padding:20px 24px;color:#ffffff;font-size:20px;font-weight:bold">SportsChuteiras<div style="font-size:12px;font-weight:normal;color:#b9c4d8;margin-top:4px">O futebol começa nos seus pés.</div></div>' +
      '<div style="background:#ffffff;border-radius:0 0 14px 14px;padding:24px;color:#1b2333;font-size:16px;line-height:1.55">' +
      `<p style="margin:0 0 12px">Seu código para entrar na sua conta:</p><p style="margin:0 0 16px;font-size:34px;font-weight:bold;letter-spacing:8px">${esc(codigo)}</p>` +
      `<p style="margin:0 0 12px">${esc(aviso)}</p><p style="margin:0;font-size:13px;color:#5b667a">${esc(seguranca)}</p></div></div></body></html>`,
  };
}

/**
 * gmail / gmailLogin: clientes de gmail.mjs do marketing e do login (null = sem chaves); a escolha é de remetente-login.mjs. origem: APP_ORIGIN.
 * cpfKey: só para mostrar o CPF mascarado. loja: identificador da marca (migração 080). segundoPlano: recebe a promessa do envio (waitUntil na Vercel).
 */
export function createContaCliente({ db, gmail = null, gmailLogin = null, limiteReserva, origem, ligado = true, cpfKey = null, limiteDia = LIMITE_CODIGOS_DIA, limites = {},
  loja = 'sportschuteiras', reenvioSegundos = REENVIO_SEGUNDOS, segundoPlano = waitUntil, log = console.error }) {
  const lim = { pedirIp: 15, pedirIpDia: 60, pedirEmail: CODIGOS_POR_EMAIL_HORA, entrarIp: 30, escrever: 60, solicitar: 6, novosDia: Math.ceil(limiteDia / 2), ...limites };
  const seguro = origem.startsWith('https:');
  const remetente = createRemetenteLogin({ db, gmail, gmailLogin, limiteReserva, log });
  const SESSAO = (seguro ? '__Host-' : '') + 'sc_conta';
  const DESAFIO = (seguro ? '__Host-' : '') + 'sc_conta_codigo';
  const PEDIU = (seguro ? '__Host-' : '') + 'sc_conta_email';

  // ---------- cookies ----------
  const lerCookie = (req, nome) => {
    const parte = req.headers.cookie?.split(';').map((s) => s.trim()).find((s) => s.startsWith(nome + '='));
    const v = parte?.slice(nome.length + 1) ?? '';
    return TOKEN.test(v) ? v : '';
  };
  const gravarCookie = (res, nome, valor, segundos) => res.append('Set-Cookie',
    `${nome}=${valor}; Path=/; Max-Age=${segundos}; HttpOnly; SameSite=Lax${seguro ? '; Secure' : ''}`);

  // E-mail digitado e a hora do pedido: só para mostrar na tela do código e no reenvio deste navegador. Não prova nada.
  const lerPedido = (req) => {
    const parte = req.headers.cookie?.split(';').map((s) => s.trim()).find((s) => s.startsWith(PEDIU + '='));
    const [e, em] = (parte?.slice(PEDIU.length + 1) ?? '').split('.');
    const email = /^[A-Za-z0-9_-]{4,400}$/.test(e ?? '') ? Buffer.from(e, 'base64url').toString('utf8') : '';
    return EMAIL.test(email) && email === email.trim().toLowerCase() ? { email, espera: Math.max(0, Math.min(reenvioSegundos, Math.ceil(reenvioSegundos - (Date.now() - Number(em)) / 1000)) || 0) } : { email: '', espera: 0 };
  };

  // ---------- disponibilidade (conferida no máximo uma vez por minuto) ----------
  let estado = { em: 0, valor: null };
  /** { tabelas, area, envio }: tabelas = migração 074; area = migração 080; envio = há uma conta conectada para mandar o código. */
  async function situacao() {
    if (!ligado) return { tabelas: false, area: false, envio: false };
    if (!estado.valor || Date.now() - estado.em > MIN) {
      const valor = (async () => {
        const { rows: [t] } = await db.query("SELECT to_regclass('sports.conta_dados') IS NOT NULL AS conta, to_regclass('sports.conta_solicitacoes') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'sports' AND table_name = 'conta_sessoes' AND column_name = 'loja') AS area");
        if (!t.conta) return { tabelas: false, area: false, envio: false };
        return { tabelas: true, area: t.area, envio: await remetente.disponivel() };
      })().catch((e) => { log('conta.situacao', codigoErro(e)); return { tabelas: false, area: false, envio: false }; });
      estado = { em: Date.now(), valor };
    }
    return estado.valor;
  }
  const area = async () => (await situacao()).area;
  const dados = createContaDados({ db, loja, area });
  /** Texto do cabeçalho: 'logado', 'entrar' ou null (entrada escondida). Só olha se há cookie; quem valida é a página. */
  async function cabecalho(req) {
    const s = await situacao();
    if (!s.tabelas) return null;
    return lerCookie(req, SESSAO) ? 'logado' : s.envio ? 'entrar' : null;
  }

  // ---------- sessão ----------
  async function sessao(req) {
    const token = lerCookie(req, SESSAO);
    if (!token || !(await situacao()).tabelas) return null;
    const { rows: [s] } = await db.query(`SELECT email FROM sports.conta_sessoes WHERE token_hash = $1 AND expira_em > now()${(await area()) ? ' AND loja = $2' : ''}`, (await area()) ? [hash(token), loja] : [hash(token)]);
    return s ? { email: s.email, token } : null;
  }
  /** Quem está logado é o dono deste pedido (mesmo e-mail confirmado por código e mesma loja)? Usado pelo checkout para retomar a cobrança em outro aparelho. */
  async function donoDoPedido(req, id) {
    try {
      const s = await sessao(req);
      return Boolean(s && await dados.ehDono(s.email, id));
    } catch (e) { log('conta.dono', codigoErro(e)); return false; }
  }

  // ---------- código ----------
  /** Roda depois da resposta; nada aqui chega ao navegador. cadastro: aceita e-mail sem compra (migração 080 e módulo ligado). */
  async function enviarCodigo(email, desafio, cadastro) {
    try {
      const codigo = String(randomInt(1_000_000)).padStart(6, '0');
      await db.query("DELETE FROM sports.conta_codigos WHERE criado_em < now() - interval '48 hours'");
      const comArea = await area();
      const COMPROU = '(EXISTS (SELECT 1 FROM sports.order_private_details d WHERE lower(btrim(d.buyer_email)) = $1) OR EXISTS (SELECT 1 FROM sports.customers k WHERE k.email = $1))';
      const NO_DIA = "SELECT count(*) FROM sports.conta_codigos x WHERE x.criado_em > now() - interval '24 hours'";
      const base = [email, hash(desafio), hash(desafio + ':' + codigo), CODIGO_MINUTOS, limiteDia];
      const { rows: [c] } = comArea ? await db.query(
        `INSERT INTO sports.conta_codigos (email, desafio_hash, codigo_hash, expira_em, loja, novo)
         SELECT $1, $2, $3, now() + make_interval(mins => $4), $6, NOT k.conhecido
         FROM (SELECT ${COMPROU} OR EXISTS (SELECT 1 FROM sports.conta_perfis p WHERE p.loja = $6 AND p.email = $1) AS conhecido) k
         WHERE (${NO_DIA}) < $5 AND (k.conhecido OR ($7 AND (${NO_DIA} AND x.novo) < $8))
         RETURNING id`, [...base, loja, cadastro, lim.novosDia]) : await db.query(
        `INSERT INTO sports.conta_codigos (email, desafio_hash, codigo_hash, expira_em)
         SELECT $1, $2, $3, now() + make_interval(mins => $4) WHERE ${COMPROU} AND (${NO_DIA}) < $5 RETURNING id`, base);
      if (!c) return;
      try { await remetente.enviarCodigo(c.id, { ...montarEmailCodigo(codigo), para: email }); } catch (e) {
        estado = { em: 0, valor: null }; // confere de novo se ainda há por onde enviar
        // Com certeza não saiu: devolve a vaga no limite do dia. "Incerto" continua valendo (o e-mail pode ter chegado).
        if (e.resultado !== 'incerto') await db.query('DELETE FROM sports.conta_codigos WHERE id = $1', [c.id]);
      }
    } catch (e) { log('conta.codigo', codigoErro(e)); }
  }
  /** Conta a tentativa e consome o código numa operação só (dois envios ao mesmo tempo não usam o mesmo código). */
  async function conferirCodigo(desafio, codigo) {
    if (!desafio || !/^\d{6}$/.test(codigo)) return null;
    const { rows: [c] } = await db.query(
      `UPDATE sports.conta_codigos SET tentativas = tentativas + 1, usado_em = CASE WHEN codigo_hash = $2 THEN now() END
       WHERE desafio_hash = $1 AND usado_em IS NULL AND expira_em > now() AND tentativas < $3
       RETURNING email, usado_em IS NOT NULL AS ok`, [hash(desafio), hash(desafio + ':' + codigo), CODIGO_TENTATIVAS]);
    return c?.ok ? c.email : null;
  }

  // ---------- finalização da compra ----------
  const cepComTraco = (v) => String(v ?? '').replace(/^(\d{5})(\d{3})$/, '$1-$2');
  /** Dados para preencher a entrega, com revisão do cliente. Uma falha aqui nunca atrapalha a compra: devolve vazio. */
  async function comprador(req) {
    try {
      const s = await sessao(req);
      if (!s) return {};
      const { salvo: _, id: _id, apelido: _a, principal: _p, ...d } = (await dados.dadosDe(s.email)) ?? {};
      return { ...d, ...(d.cep ? { cep: cepComTraco(d.cep) } : {}), email: s.email, daConta: true, enderecosHref: (await area()) ? '/minha-conta/enderecos' : '/minha-conta/configuracoes#dados' };
    } catch (e) { log('conta.comprador', codigoErro(e)); return {}; }
  }
  async function cpfMascarado(email) {
    if (!cpfKey) return '';
    const c = await dados.cpfCifrado(email);
    try { return c ? mascararCpf(decryptCpf(c, cpfKey)) : ''; } catch { return ''; }
  }

  /**
   * Rotas da conta. render: (res, opções do layout, status) => página da loja; thumb: miniatura do produto; cartoes: (slugs) => { html, slugs } dos
   * produtos publicados; cfg: configuração publicada (painel → Área do cliente); cfgPreview: (token) => rascunho; capa: (cfg) => <img> do banner da entrada;
   * retomar: a página do pedido (checkout) está no ar.
   */
  function rotas({ render, thumb = () => '', cartoes = async () => ({ html: '', slugs: [] }), cfg: lerCfg = async () => ({}), cfgPreview = async () => null, capa = async () => '', retomar = false, fretes = shippingOptions }) {
    const router = express.Router();
    const form = express.urlencoded({ extended: false, limit: '8kb', parameterLimit: 16 });
    const cfgDe = () => lerCfg().catch(() => ({}));
    const pagina = (res, corpo, status, { titulo, login = false }) => {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      return render(res, { title: titulo, description: login ? 'Entre ou crie sua conta na SportsChuteiras.' : 'Seus pedidos e dados na SportsChuteiras.', robots: 'noindex,nofollow', semPopup: true, medicao: false,
        minimal: login, bodyClass: 'page-conta' + (login ? ' page-conta--login' : ''), extraCss: ['/assets/conta.css'], scripts: ['/assets/conta.js'], body: corpo }, status);
    };
    const mostrarCodigo = async (req, res, extra = {}, status = 200) => {
      const cfg = await cfgDe();
      return pagina(res, tela.telaCodigo({ ...lerPedido(req), minutos: CODIGO_MINUTOS, cadastro: (await area()) && moduloLigado(cfg, 'cadastro'), capa: await capa(cfg), ...extra }), status, { titulo: 'Entrar', login: true });
    };
    const mostrarEmail = async (req, res, extra = {}, status = 200) => {
      const cfg = await cfgDe();
      return pagina(res, tela.telaEmail({ cfg, email: lerPedido(req).email, capa: await capa(cfg), ...extra }), status, { titulo: 'Entrar', login: true });
    };
    const mostrarFora = async (res) => pagina(res, tela.telaIndisponivel({ capa: await capa(await cfgDe()) }), 503, { titulo: 'Entrar', login: true });
    const rota = (fn) => async (req, res) => {
      try { await fn(req, res); } catch (e) {
        log('conta', codigoErro(e));
        if (!res.headersSent) await mostrarFora(res);
      }
    };
    // Mesmo endereço da loja no cabeçalho Origin: junto com SameSite=Lax, barra envio de formulário por outro site (CSRF).
    const mesmaOrigem = (req, res, next) => (req.get('origin') === origem ? next() : res.status(403).type('text').send('Envie o formulário pela loja.'));
    const MUITAS = 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';
    const limite = (nome, limit, windowMs, mostrar, extra = {}) => limitar(nome, { windowMs, limit, standardHeaders: false, legacyHeaders: false, ...extra,
      handler: (req, res) => mostrar(req, res, { erros: [MUITAS] }, 429) });
    const lerEmail = (req) => (req.body?.reenviar === '1' ? lerPedido(req).email : String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254));
    // Contado por e-mail (com ou sem compra, para o limite também não revelar nada).
    const porEmail = limite('conta-codigo-email', lim.pedirEmail, 60 * MIN, (req, res, e, st) => (req.body?.reenviar === '1' ? mostrarCodigo : mostrarEmail)(req, res, e, st), { keyGenerator: lerEmail });
    // Reenvio: um a cada 45 segundos neste navegador, antes de contar no limite por e-mail.
    const esperar = (req, res, next) => {
      const { espera } = lerPedido(req);
      if (req.body?.reenviar !== '1' || espera <= 0) return next();
      return mostrarCodigo(req, res, { erros: [`Aguarde ${espera} segundos para pedir outro código.`] }, 429).catch(next);
    };
    const escrever = limitar('conta-escrever', { windowMs: 10 * MIN, limit: lim.escrever, standardHeaders: false, legacyHeaders: false, handler: (_q, res) => res.status(429).type('text').send(MUITAS) });

    // Prévia do painel: a tela de entrada do rascunho, com o formulário desligado. Não mostra dado de ninguém.
    router.get('/previa-conta/:token', rota(async (req, res) => {
      const cfg = await cfgPreview(req.params.token);
      if (!cfg) return res.status(404).type('text').send('Prévia vencida. Abra de novo pelo painel.');
      return pagina(res, tela.telaEmail({ cfg, capa: await capa(cfg), previa: true }), 200, { titulo: 'Prévia da entrada', login: true });
    }));

    // Sem a migração (ou desligado), estas rotas não existem: caem na página 404 da loja.
    router.use('/minha-conta', async (req, res, next) => ((await situacao()).tabelas ? next() : next('router')));

    /** Sessão obrigatória. fn recebe c = { email, token, nome, cfg, area, atual } (o contexto das telas). modulo: 404 quando desligado no painel ou sem a 080. */
    const exigir = (atual, fn, modulo = null) => rota(async (req, res) => {
      const s = await sessao(req);
      if (!s) { if (lerCookie(req, SESSAO)) gravarCookie(res, SESSAO, '', 0); return res.redirect(303, '/minha-conta'); }
      const [cfg, comArea, perfil] = [await cfgDe(), await area(), await dados.perfil(s.email)];
      const c = { ...s, cfg, area: comArea, perfil, nome: perfil?.nome || (await dados.dadosDe(s.email))?.nome || '', atual };
      if (!tela.moduloVisivel(cfg, comArea, modulo)) return res.redirect(303, '/minha-conta');
      return fn(req, res, c);
    });
    const mostrar = (res, titulo, corpo, status = 200) => pagina(res, corpo, status, { titulo });
    const postar = (caminho, atual, fn, modulo) => router.post('/minha-conta' + caminho, escrever, mesmaOrigem, form, exigir(atual, fn, modulo));

    // ---------- entrar e sair ----------
    router.get('/minha-conta', rota(async (req, res) => {
      if (await sessao(req)) return resumo(req, res);
      if (lerCookie(req, SESSAO)) gravarCookie(res, SESSAO, '', 0); // sessão vencida ou encerrada em outro aparelho
      if (!(await situacao()).envio) return mostrarFora(res);
      return lerCookie(req, DESAFIO) && req.query.novo === undefined ? mostrarCodigo(req, res, { aviso: req.query.reenviado === '1' ? 'Enviamos outro código. Use o mais recente.' : '' }) : mostrarEmail(req, res);
    }));
    const AVISOS = { dados: 'Dados salvos.', nome: 'Nome salvo.' };
    const resumo = exigir('', async (req, res, c) => {
      const pedidos = await dados.pedidos(c.email, 1);
      return mostrar(res, 'Minha conta', tela.telaResumo(c, { ultimo: pedidos[0] ?? null, thumb, aviso: AVISOS[req.query.ok] ?? '', pedirNome: c.area && !c.nome }));
    });

    router.post('/minha-conta/codigo', limite('conta-codigo-ip', lim.pedirIp, 15 * MIN, mostrarEmail), limite('conta-codigo-ip-dia', lim.pedirIpDia, 24 * 60 * MIN, mostrarEmail), mesmaOrigem, form, esperar, porEmail,
      rota(async (req, res) => {
        const reenvio = req.body?.reenviar === '1';
        const email = lerEmail(req);
        if (!EMAIL.test(email)) return mostrarEmail(req, res, { erros: ['Confira o e-mail digitado.'], email }, 422);
        const { rows: [u] } = await db.query("SELECT count(*)::int AS n FROM sports.conta_codigos WHERE criado_em > now() - interval '24 hours'");
        if (!(await situacao()).envio || u.n >= limiteDia) {
          if (u.n >= limiteDia) log('conta.codigo', 'LIMITE_DO_DIA');
          return mostrarFora(res);
        }
        const cadastro = moduloLigado(await cfgDe(), 'cadastro');
        const desafio = novoToken();
        gravarCookie(res, DESAFIO, desafio, CODIGO_MINUTOS * 60);
        gravarCookie(res, PEDIU, Buffer.from(email).toString('base64url') + '.' + Date.now(), CODIGO_MINUTOS * 60);
        // A resposta é igual para qualquer e-mail e não espera nada do que vem a seguir.
        res.redirect(303, '/minha-conta' + (reenvio ? '?reenviado=1' : ''));
        segundoPlano(enviarCodigo(email, desafio, cadastro));
      }));

    router.post('/minha-conta/entrar', limite('conta-entrar-ip', lim.entrarIp, 15 * MIN, mostrarCodigo), mesmaOrigem, form, rota(async (req, res) => {
      const email = await conferirCodigo(lerCookie(req, DESAFIO), String(req.body?.codigo ?? '').replace(/\s/g, ''));
      if (!email) return mostrarCodigo(req, res, { erros: ['Código incorreto ou vencido. Confira os números ou peça outro.'] }, 422);
      const token = novoToken();
      const comArea = await area();
      await db.query('DELETE FROM sports.conta_sessoes WHERE expira_em < now() OR token_hash = $1', [hash(lerCookie(req, SESSAO))]);
      await db.query(`INSERT INTO sports.conta_sessoes (token_hash, email, expira_em${comArea ? ', loja' : ''}) VALUES ($1, $2, now() + make_interval(days => $3)${comArea ? ', $4' : ''})`,
        [hash(token), email, SESSAO_DIAS, ...(comArea ? [loja] : [])]);
      await dados.registrarAcesso(email);
      gravarCookie(res, DESAFIO, '', 0);
      gravarCookie(res, PEDIU, '', 0);
      gravarCookie(res, SESSAO, token, SESSAO_DIAS * 86_400);
      res.redirect(303, '/minha-conta');
    }));

    const limparCookies = (res) => { for (const c of [SESSAO, DESAFIO, PEDIU]) gravarCookie(res, c, '', 0); };
    router.post('/minha-conta/sair', mesmaOrigem, form, rota(async (req, res) => {
      const s = await sessao(req);
      if (s) await db.query('DELETE FROM sports.conta_sessoes WHERE ' + (req.body?.todos === '1' ? 'email = $1' : 'token_hash = $1') + ((await area()) ? ' AND loja = $2' : ''),
        [req.body?.todos === '1' ? s.email : hash(s.token), ...((await area()) ? [loja] : [])]);
      limparCookies(res);
      res.redirect(303, '/');
    }));

    // ---------- pedidos ----------
    router.get('/minha-conta/pedidos', exigir('pedidos', async (_req, res, c) => {
      const pedidos = await dados.pedidos(c.email);
      return mostrar(res, 'Meus pedidos', tela.telaPedidos(c, { pedidos, thumb, mais: pedidos.length === 50 }));
    }));
    // Mesma resposta para pedido inexistente e pedido de outra pessoa.
    const naoEncontrado = (res, c) => mostrar(res, 'Pedido não encontrado', tela.telaNaoEncontrado(c), 404);
    router.get('/minha-conta/pedido/:numero', exigir('pedidos', async (req, res, c) => {
      const o = await dados.pedido(c.email, req.params.numero);
      if (!o) return naoEncontrado(res, c);
      return mostrar(res, 'Pedido nº ' + o.numero, tela.telaPedido(c, o, { thumb, fretes, retomar, solicitacoes: c.area ? await dados.solicitacoes(c.email, o.id) : [],
        aviso: req.query.ok === 'enviada' ? 'Solicitação enviada. Acompanhe a resposta por aqui.' : '' }));
    }));
    router.get('/minha-conta/pedido/:numero/comprar-novamente', exigir('pedidos', async (req, res, c) => {
      const o = await dados.recompra(c.email, req.params.numero);
      return o && PEDIDOS_PAGOS.includes(o.status) ? mostrar(res, 'Comprar novamente', tela.telaRecompra(c, o, { thumb })) : naoEncontrado(res, c);
    }));
    postar('/pedido/:numero/comprar-novamente', 'pedidos', async (req, res, c) => {
      const o = await dados.recompra(c.email, req.params.numero);
      if (!o || !PEDIDOS_PAGOS.includes(o.status)) return naoEncontrado(res, c);
      const itens = o.itens.filter((i) => i.disponivel).map((i) => [i.sku, i.disponivel]);
      if (!itens.length) return res.redirect(303, `/minha-conta/pedido/${o.numero}/comprar-novamente`);
      // Só SKU e quantidade: preço, brinde e cupom são calculados pelo carrinho, como em qualquer compra.
      juntarNoCarrinho(req, res, itens, seguro);
      return res.redirect(303, '/carrinho');
    });

    // ---------- favoritos ----------
    router.get('/minha-conta/favoritos', exigir('favoritos', async (_req, res, c) => {
      const lista = await dados.favoritos(c.email);
      const { html, slugs } = await cartoes(lista);
      return mostrar(res, 'Favoritos', tela.telaFavoritos(c, { lista, slugs, grade: html }));
    }, 'favoritos'));
    // Lista em JSON para o ui.js: o coração dos produtos usa a lista da conta quando há sessão.
    const json = (fn) => async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        const s = await sessao(req);
        if (!s) return res.status(401).json({ erro: 'sessao' });
        if (!tela.moduloVisivel(await cfgDe(), await area(), 'favoritos')) return res.status(404).json({ erro: 'desligado' });
        await fn(req, s.email);
        return res.json({ slugs: await dados.favoritos(s.email) });
      } catch (e) { log('conta.favoritos', codigoErro(e)); return res.status(503).json({ erro: 'indisponivel' }); }
    };
    const lerFavoritos = limitar('conta-favoritos', { windowMs: 10 * MIN, limit: 300, standardHeaders: false, legacyHeaders: false, handler: (_q, res) => res.status(429).json({ erro: 'limite' }) });
    router.get('/minha-conta/favoritos.json', lerFavoritos, json(async () => {}));
    router.post('/minha-conta/favoritos.json', lerFavoritos, mesmaOrigem, express.json({ limit: '4kb' }), json(async (req, email) => {
      if (req.body?.acao === 'remover') await dados.desfavoritar(email, req.body.slugs);
      else if (req.body?.acao === 'adicionar') await dados.favoritar(email, req.body.slugs);
    }));

    // ---------- endereços ----------
    const AVISO_ENDERECO = { salvo: 'Endereço salvo.', apagado: 'Endereço apagado.', principal: 'Endereço principal alterado.' };
    const listaEnderecos = async (req, res, c) => {
      const lista = await dados.enderecos(c.email);
      const sugestao = !lista.length && Boolean(await dados.dadosDe(c.email));
      return mostrar(res, 'Meus endereços', tela.telaEnderecos(c, { lista, sugestao, aviso: AVISO_ENDERECO[req.query.ok] ?? '' }));
    };
    router.get('/minha-conta/enderecos', exigir('enderecos', listaEnderecos, 'enderecos'));
    router.get('/minha-conta/enderecos/:id', exigir('enderecos', async (req, res, c) => {
      if (req.params.id === 'novo') {
        // Primeiro endereço: aproveita o da última compra paga, para o cliente conferir e salvar.
        const compra = (await dados.enderecos(c.email)).length ? null : await dados.dadosDe(c.email);
        return mostrar(res, 'Novo endereço', tela.telaEndereco(c, { e: compra ?? { nome: c.nome, telefone: c.perfil?.telefone }, deCompra: Boolean(compra) }));
      }
      const e = await dados.endereco(c.email, req.params.id);
      return e ? mostrar(res, 'Editar endereço', tela.telaEndereco(c, { e, id: e.id })) : res.redirect(303, '/minha-conta/enderecos');
    }, 'enderecos'));
    /** Mesma validação da finalização; CPF e aceite são só da compra. O e-mail é sempre o da sessão. */
    const validarEndereco = (body, email) => {
      const { buyer, errors } = parseBuyer({ ...body, email, cpf: '', aceite: 'on' });
      return { e: { ...buyer, apelido: linha(body?.apelido, 40) }, erros: errors.filter((x) => !x.includes('CPF')) };
    };
    const salvarEndereco = async (req, res, c) => {
      const id = req.params.id ?? '';
      if (id && !(await dados.endereco(c.email, id))) return res.redirect(303, '/minha-conta/enderecos');
      const { e, erros } = validarEndereco(req.body, c.email);
      if (!erros.length && !(await dados.salvarEndereco(c.email, id, e, req.body?.principal === '1'))) erros.push('Não foi possível salvar: você já tem o máximo de endereços.');
      if (erros.length) return mostrar(res, 'Endereço', tela.telaEndereco(c, { e, id, erros }), 422);
      return res.redirect(303, '/minha-conta/enderecos?ok=salvo');
    };
    postar('/enderecos', 'enderecos', salvarEndereco, 'enderecos');
    postar('/enderecos/:id/apagar', 'enderecos', async (req, res, c) => res.redirect(303, '/minha-conta/enderecos' + ((await dados.apagarEndereco(c.email, req.params.id)) ? '?ok=apagado' : '')), 'enderecos');
    postar('/enderecos/:id/principal', 'enderecos', async (req, res, c) => res.redirect(303, '/minha-conta/enderecos' + ((await dados.tornarPrincipal(c.email, req.params.id)) ? '?ok=principal' : '')), 'enderecos');
    postar('/enderecos/:id', 'enderecos', salvarEndereco, 'enderecos');

    // ---------- cupons ----------
    const cupons = async (req, res, c, extra = {}, status = 200) => mostrar(res, 'Meus cupons', tela.telaCupons(c, {
      guardado: savedCoupon(req) ? await dados.cupom(c.email, savedCoupon(req)) : null, usados: await dados.cuponsUsados(c.email), aviso: req.query.ok === 'guardado' ? 'Cupom guardado para a próxima compra.' : '', ...extra }), status);
    router.get('/minha-conta/cupons', exigir('cupons', (req, res, c) => cupons(req, res, c), 'cupons'));
    const tentarCupom = limitar('conta-cupom', { windowMs: 10 * MIN, limit: 10, standardHeaders: false, legacyHeaders: false, handler: (_q, res) => res.status(429).type('text').send(MUITAS) });
    router.post('/minha-conta/cupons', tentarCupom, mesmaOrigem, form, exigir('cupons', async (req, res, c) => {
      const code = normalizeCoupon(req.body?.codigo);
      const k = await dados.cupom(c.email, code);
      if (!k || k.motivo) return cupons(req, res, c, { erros: [k?.motivo === 'ja_usado' ? 'Você já usou este cupom o número máximo de vezes.' : 'Este cupom não existe ou não está valendo.'] }, 422);
      saveCoupon(req, res, code);
      return res.redirect(303, '/minha-conta/cupons?ok=guardado');
    }, 'cupons'));

    // ---------- trocas, devoluções e atendimento ----------
    const TROCAS = ['troca', 'devolucao', 'defeito'];
    const enviada = (req) => (/^\d{1,18}$/.test(req.query.protocolo ?? '') ? `${req.query.ok === 'repetida' ? 'Você já tem uma solicitação igual em andamento' : 'Recebemos sua solicitação'}. Protocolo ${req.query.protocolo}.` : '');
    async function trocas(req, res, c, { v = { pedido: String(req.query.pedido ?? '') }, erros } = {}, status = 200) {
      const [pedidos, lista] = [(await dados.pedidos(c.email)).filter((o) => PEDIDOS_PAGOS.includes(o.status)), (await dados.solicitacoes(c.email)).filter((s) => TROCAS.includes(s.tipo))];
      const escolhido = pedidos.some((o) => o.numero === v.pedido) ? await dados.pedido(c.email, v.pedido) : null;
      const entregueEm = escolhido?.status === 'delivered' ? escolhido.history.find((h) => h.status === 'delivered')?.at : null;
      return mostrar(res, 'Trocas e devoluções', tela.telaTrocas(c, { pedidos, lista, v, entregueEm, erros, aviso: enviada(req) }), status);
    }
    async function atendimento(req, res, c, { v = { pedido: String(req.query.pedido ?? '') }, erros } = {}, status = 200) {
      const pedidos = await dados.pedidos(c.email);
      const lista = c.area ? (await dados.solicitacoes(c.email)).filter((s) => s.tipo === 'ajuda') : [];
      return mostrar(res, 'Atendimento', tela.telaAtendimento(c, { pedidos, lista, v: { ...v, pedido: pedidos.some((o) => o.numero === v.pedido) ? v.pedido : '' }, erros, aviso: enviada(req) }), status);
    }
    router.get('/minha-conta/trocas', exigir('trocas', (req, res, c) => trocas(req, res, c), 'trocas'));
    router.get('/minha-conta/atendimento', exigir('atendimento', (req, res, c) => atendimento(req, res, c)));
    const porConta = limitar('conta-solicitar', { windowMs: 60 * MIN, limit: lim.solicitar, standardHeaders: false, legacyHeaders: false, keyGenerator: (req) => hash(lerCookie(req, SESSAO)),
      handler: (_q, res) => res.status(429).type('text').send('Você enviou várias solicitações seguidas. Aguarde um pouco ou fale pelo WhatsApp.') });
    const solicitar = (caminho, repetir, tipos) => async (req, res, c) => {
      const v = { tipo: tipos.length === 1 ? tipos[0] : String(req.body?.tipo ?? ''), pedido: String(req.body?.pedido ?? ''), detalhes: texto(req.body?.detalhes, 1000) };
      const erros = [];
      if (!tipos.includes(v.tipo)) erros.push('Escolha o que você precisa.');
      if (tipos.length > 1) {
        const o = await dados.pedido(c.email, v.pedido);
        if (!o || !PEDIDOS_PAGOS.includes(o.status)) erros.push('Escolha um pedido pago da sua conta.');
      }
      if (v.detalhes.length < 10) erros.push('Conte um pouco mais: pelo menos 10 letras.');
      const r = erros.length ? null : await dados.solicitar(c.email, { tipo: v.tipo, numero: v.pedido, detalhes: v.detalhes });
      if (!erros.length && !r) erros.push('Escolha um pedido da sua conta.');
      if (erros.length) return repetir(req, res, c, { v, erros }, 422);
      return res.redirect(303, `/minha-conta/${caminho}?ok=${r.repetida ? 'repetida' : 'enviada'}&protocolo=${r.repetida ?? r.protocolo}`);
    };
    router.post('/minha-conta/trocas', porConta, mesmaOrigem, form, exigir('trocas', solicitar('trocas', trocas, TROCAS), 'trocas'));
    router.post('/minha-conta/atendimento', porConta, mesmaOrigem, form, exigir('atendimento', solicitar('atendimento', atendimento, ['ajuda']), 'atendimento'));

    // ---------- configurações ----------
    const AVISO_CONFIG = { dados: 'Dados salvos.', apagados: 'Dados apagados da conta.', ofertas: 'Preferência salva.' };
    const configuracoes = async (req, res, c, extra = {}, status = 200) => mostrar(res, 'Configurações', tela.telaConfiguracoes(c, { perfil: c.perfil, dados: c.area ? null : await dados.dadosDe(c.email),
      cpf: await cpfMascarado(c.email), ofertas: c.area ? await dados.ofertas(c.email) : null, aviso: AVISO_CONFIG[req.query.ok] ?? '', ...extra }), status);
    router.get('/minha-conta/configuracoes', exigir('configuracoes', (req, res, c) => configuracoes(req, res, c)));
    const soComArea = (fn) => async (req, res, c) => (c.area ? fn(req, res, c) : res.redirect(303, '/minha-conta/configuracoes'));
    postar('/perfil', 'configuracoes', soComArea(async (req, res, c) => {
      const nome = linha(req.body?.nome, 120);
      let telefone = String(req.body?.telefone ?? '').replace(/\D/g, '').slice(0, 13);
      if (telefone.length === 13 && telefone.startsWith('55')) telefone = telefone.slice(2);
      const erros = [...(nome.length < 2 ? ['Informe o seu nome.'] : []), ...(telefone && !/^\d{10,11}$/.test(telefone) ? ['Confira o celular com DDD.'] : [])];
      if (erros.length) return configuracoes(req, res, c, { erros, perfil: { nome, telefone } }, 422);
      const doResumo = req.body?.volta === 'resumo';
      await dados.salvarPerfil(c.email, { nome, telefone: doResumo ? c.perfil?.telefone : telefone });
      return res.redirect(303, doResumo ? '/minha-conta?ok=nome' : '/minha-conta/configuracoes?ok=dados');
    }));
    // Consentimento de ofertas: escolha separada, nunca marcada no cadastro.
    postar('/ofertas', 'configuracoes', soComArea(async (req, res, c) => {
      await dados.mudarOfertas(c.email, req.body?.ofertas === '1', tela.TEXTO_OFERTAS);
      return res.redirect(303, '/minha-conta/configuracoes?ok=ofertas');
    }));
    postar('/excluir', 'configuracoes', soComArea(async (req, res, c) => {
      if (req.body?.confirmo !== '1') return configuracoes(req, res, c, { erros: ['Marque a confirmação para excluir a conta.'] }, 422);
      await dados.apagarConta(c.email);
      limparCookies(res);
      return res.redirect(303, '/');
    }));
    // Endereço único da 074, enquanto a 080 não rodou.
    postar('/dados', 'configuracoes', async (req, res, c) => {
      if (c.area) return res.redirect(303, '/minha-conta/enderecos');
      const { e, erros } = validarEndereco(req.body, c.email);
      if (erros.length) return configuracoes(req, res, c, { dados: e, erros }, 422);
      await dados.salvarAntigo(c.email, e);
      return res.redirect(303, '/minha-conta/configuracoes?ok=dados#dados');
    });
    postar('/dados/apagar', 'configuracoes', async (_req, res, c) => { await dados.apagarAntigo(c.email); return res.redirect(303, '/minha-conta/configuracoes?ok=apagados#dados'); });
    return router;
  }

  return { rotas, cabecalho, comprador, donoDoPedido };
}

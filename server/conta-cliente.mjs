/**
 * Conta do cliente ("Entrar / Minha conta"), migração 074. Login OPCIONAL e sem senha: código de 6 números no e-mail da compra.
 *
 *   GET  /minha-conta                  entrar (e-mail → código) ou a conta (pedidos + dados de entrega)
 *   GET  /minha-conta/pedido/:numero   um pedido do e-mail logado: situação, pagamento e rastreio
 *   POST /minha-conta/codigo           pede o código
 *   POST /minha-conta/entrar           confere o código e abre a sessão
 *   POST /minha-conta/dados[/apagar]   salva ou apaga os dados de entrega
 *   POST /minha-conta/sair             sai deste aparelho (ou de todos)
 *
 * Segurança:
 * - Posse do e-mail é a única prova aceita. CPF, telefone e número de pedido nunca liberam nada.
 * - A resposta de "pedir código" é a mesma para qualquer e-mail e sai antes de a loja procurar a compra (nem o tempo denuncia).
 *   O e-mail só é enviado a quem já comprou: ninguém usa a loja para disparar mensagens a terceiros.
 * - O código vale 10 minutos, 5 tentativas e um uso, só no navegador que pediu. No banco ficam apenas hashes.
 * - Toda consulta de pedido filtra pelo e-mail da sessão.
 * - Sem a migração, sem o Gmail conectado ou com LOGIN_CLIENTE=desligado, a entrada some e a loja segue como antes.
 */
import express from 'express';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { limitar } from './limite-banco.mjs';
import { esc, brl, icon } from './store-markup.mjs';
import { ErroGmail, montarMime, abrirConexaoGmail, marcarGmailExpirado } from './gmail.mjs';
import { primeiroNome } from './recuperacao-email.mjs';
import { parseBuyer, UFS } from './loja-checkout.mjs';
import { carregarRastreio, resultadoRastreio } from './rastreio-publico.mjs';
import { decryptCpf } from './cpf-cripto.mjs';

const MIN = 60_000;
export const CODIGO_MINUTOS = 10;
export const CODIGO_TENTATIVAS = 5;
export const SESSAO_DIAS = 30;
/** Teto próprio dos códigos em 24 h: separado dos 100 da recuperação por e-mail. O Gmail gratuito aceita cerca de 500 por dia. */
export const LIMITE_CODIGOS_DIA = 200;
const CODIGOS_POR_EMAIL_HORA = 5;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/;
const NUMERO = /^[1-9][0-9]{0,17}$/;
const PAGOS = "('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered')";
const hash = (s) => createHash('sha256').update(s).digest('hex');
const novoToken = () => randomBytes(32).toString('base64url');
const codigoErro = (e) => (/^[A-Z0-9_]{1,40}$/.test(e?.code ?? '') ? e.code : 'SEM_CODIGO');

const SITUACAO = { awaiting_payment: 'Aguardando pagamento', confirmed: 'Pagamento confirmado', preparing: 'Em preparação', shipped: 'Enviado',
  in_transit: 'Em trânsito', delivered: 'Entregue', cancelled: 'Cancelado', refunded: 'Reembolsado' };
const PAGAMENTO = { pending: 'Aguardando pagamento', paid: 'Pago', expired: 'Prazo encerrado', refused: 'Recusado', cancelled: 'Cancelado', refunded: 'Reembolsado' };
const FORMA = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro', transferencia: 'Transferência', link: 'Link de pagamento' };

/** Situação do pagamento a partir do pedido e da última cobrança. */
export function situacaoPagamento(pedido, pag) {
  const pago = ['confirmed', 'preparing', 'shipped', 'in_transit', 'delivered'].includes(pedido.status);
  const vencido = pag?.status === 'pending' && pag.expires_at && new Date(pag.expires_at) <= new Date();
  const texto = pago ? 'Pago' : pedido.status === 'refunded' ? 'Reembolsado' : pedido.status === 'cancelled' && pag?.status !== 'refunded' ? 'Cancelado'
    : vencido ? PAGAMENTO.expired : PAGAMENTO[pag?.status] ?? PAGAMENTO.pending;
  const forma = FORMA[pag?.method] ?? (pag?.pix_code ? 'Pix' : pag?.provider === 'stripe' ? 'Cartão' : '');
  return { texto, forma, aberto: pedido.status === 'awaiting_payment' && pag?.status === 'pending' && !vencido };
}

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
 * gmail: cliente de gmail.mjs (null = sem chaves). origem: APP_ORIGIN. cpfKey: só para mostrar o CPF mascarado.
 * segundoPlano: recebe a promessa do envio (waitUntil na Vercel).
 */
export function createContaCliente({ db, gmail = null, origem, ligado = true, cpfKey = null, limiteDia = LIMITE_CODIGOS_DIA, limites = {},
  segundoPlano = waitUntil, log = console.error }) {
  const lim = { pedirIp: 15, pedirEmail: CODIGOS_POR_EMAIL_HORA, entrarIp: 30, ...limites };
  const seguro = origem.startsWith('https:');
  const SESSAO = (seguro ? '__Host-' : '') + 'sc_conta';
  const DESAFIO = (seguro ? '__Host-' : '') + 'sc_conta_codigo';

  // ---------- cookies ----------
  const lerCookie = (req, nome) => {
    const parte = req.headers.cookie?.split(';').map((s) => s.trim()).find((s) => s.startsWith(nome + '='));
    const v = parte?.slice(nome.length + 1) ?? '';
    return TOKEN.test(v) ? v : '';
  };
  const gravarCookie = (res, nome, valor, segundos) => res.append('Set-Cookie',
    `${nome}=${valor}; Path=/; Max-Age=${segundos}; HttpOnly; SameSite=Lax${seguro ? '; Secure' : ''}`);

  // ---------- disponibilidade (conferida no máximo uma vez por minuto) ----------
  let estado = { em: 0, valor: null };
  /** { tabelas, envio }: tabelas = migração 074; envio = Gmail conectado. */
  async function situacao() {
    if (!ligado) return { tabelas: false, envio: false };
    if (!estado.valor || Date.now() - estado.em > MIN) {
      const valor = (async () => {
        const { rows: [t] } = await db.query("SELECT to_regclass('sports.conta_dados') IS NOT NULL AS conta, to_regclass('sports.gmail_conexao') IS NOT NULL AS gmail");
        if (!t.conta) return { tabelas: false, envio: false };
        const { rows: [c] } = gmail && t.gmail ? await db.query('SELECT situacao FROM sports.gmail_conexao WHERE singleton') : { rows: [] };
        return { tabelas: true, envio: c?.situacao === 'conectado' };
      })().catch((e) => { log('conta.situacao', codigoErro(e)); return { tabelas: false, envio: false }; });
      estado = { em: Date.now(), valor };
    }
    return estado.valor;
  }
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
    const { rows: [s] } = await db.query('SELECT email FROM sports.conta_sessoes WHERE token_hash = $1 AND expira_em > now()', [hash(token)]);
    return s ? { email: s.email, token } : null;
  }

  // ---------- código ----------
  /** Roda depois da resposta. Só envia para quem já comprou; nada aqui chega ao navegador. */
  async function enviarCodigo(email, desafio) {
    try {
      const codigo = String(randomInt(1_000_000)).padStart(6, '0');
      await db.query("DELETE FROM sports.conta_codigos WHERE criado_em < now() - interval '48 hours'");
      const { rows: [c] } = await db.query(
        `INSERT INTO sports.conta_codigos (email, desafio_hash, codigo_hash, expira_em)
         SELECT $1, $2, $3, now() + make_interval(mins => $4)
         WHERE (EXISTS (SELECT 1 FROM sports.order_private_details d WHERE lower(btrim(d.buyer_email)) = $1) OR EXISTS (SELECT 1 FROM sports.customers k WHERE k.email = $1))
           AND (SELECT count(*) FROM sports.conta_codigos x WHERE x.criado_em > now() - interval '24 hours') < $5
         RETURNING id`, [email, hash(desafio), hash(desafio + ':' + codigo), CODIGO_MINUTOS, limiteDia]);
      if (!c) return;
      let cifrado = null;
      try {
        const g = await abrirConexaoGmail(db, gmail);
        cifrado = g.cifrado;
        await gmail.enviar(g.acesso, montarMime({ ...montarEmailCodigo(codigo), para: email, transacional: true }));
      } catch (e) {
        const g = e instanceof ErroGmail ? e : { codigo: 'ERRO_INTERNO', resultado: 'falhou' };
        log('conta.codigo.envio', g.codigo);
        if (cifrado) await marcarGmailExpirado(db, g.codigo, cifrado);
        if (g.codigo === 'AUTORIZACAO_EXPIRADA') estado = { em: 0, valor: null };
        // Com certeza não saiu: devolve a vaga no limite do dia. "Incerto" continua valendo (o e-mail pode ter chegado).
        if (g.resultado === 'falhou') await db.query('DELETE FROM sports.conta_codigos WHERE id = $1', [c.id]);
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

  // ---------- dados de entrega ----------
  /**
   * Dados para preencher a entrega: os salvos na conta ou, sem eles, os do último pedido PAGO deste e-mail.
   * Pedido não pago não conta: qualquer um pode digitar o e-mail de outra pessoa e um endereço errado sem pagar.
   */
  async function dadosDe(email) {
    const { rows: [salvo] } = await db.query('SELECT nome, telefone, cep, rua, numero, complemento, bairro, cidade, uf FROM sports.conta_dados WHERE email = $1', [email]);
    if (salvo) return { ...salvo, salvo: true };
    const { rows: [ultimo] } = await db.query(
      `SELECT d.buyer_name AS nome, d.buyer_phone AS telefone, d.postal_code AS cep, d.street AS rua, d.street_number AS numero, coalesce(d.complement, '') AS complemento,
         d.neighborhood AS bairro, d.city AS cidade, d.state AS uf
       FROM sports.order_private_details d JOIN sports.orders o ON o.id = d.order_id
       WHERE lower(btrim(d.buyer_email)) = $1 AND o.status::text IN ${PAGOS} ORDER BY o.created_at DESC LIMIT 1`, [email]);
    return ultimo ? { ...ultimo, salvo: false } : null;
  }
  const cepComTraco = (v) => String(v ?? '').replace(/^(\d{5})(\d{3})$/, '$1-$2');
  /** Usado pela finalização da compra. Uma falha aqui nunca atrapalha a compra: devolve vazio. */
  async function comprador(req) {
    try {
      const s = await sessao(req);
      if (!s) return {};
      const { salvo: _, ...d } = (await dadosDe(s.email)) ?? {};
      return { ...d, ...(d.cep ? { cep: cepComTraco(d.cep) } : {}), email: s.email, daConta: true };
    } catch (e) { log('conta.comprador', codigoErro(e)); return {}; }
  }
  async function cpfMascarado(email) {
    if (!cpfKey) return '';
    const { rows: [d] } = await db.query(
      `SELECT d.cpf_ciphertext AS c FROM sports.order_private_details d JOIN sports.orders o ON o.id = d.order_id
       WHERE lower(btrim(d.buyer_email)) = $1 AND d.cpf_ciphertext IS NOT NULL AND o.status::text IN ${PAGOS} ORDER BY o.created_at DESC LIMIT 1`, [email]);
    try { return d ? mascararCpf(decryptCpf(d.c, cpfKey)) : ''; } catch { return ''; }
  }

  // ---------- pedidos (sempre pelo e-mail da sessão) ----------
  const SELECT_PEDIDO = `SELECT o.id, o.order_number::text AS numero, o.status::text AS status, o.subtotal_cents, o.discount_cents, o.shipping_cents, o.total_cents, o.created_at,
      d.city AS cidade, d.state AS uf, (SELECT to_jsonb(p) - 'pix_qr_data_uri' FROM sports.payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS pag
    FROM sports.orders o JOIN sports.order_private_details d ON d.order_id = o.id WHERE lower(btrim(d.buyer_email)) = $1`;
  const listarPedidos = async (email) => (await db.query(
    `SELECT t.*, i.itens, i.storage_key, s.tracking_code AS codigo FROM (${SELECT_PEDIDO} ORDER BY o.created_at DESC LIMIT 50) t
     LEFT JOIN LATERAL (SELECT string_agg(x.product_snapshot || ' nº ' || x.size_snapshot || CASE WHEN x.quantity > 1 THEN ' (' || x.quantity || '×)' ELSE '' END, ', ' ORDER BY x.unit_price_cents DESC) AS itens,
         (array_agg((SELECT im.storage_key FROM sports.variants v JOIN sports.product_images im ON im.product_id = v.product_id WHERE v.id = x.variant_id ORDER BY im.position LIMIT 1) ORDER BY x.unit_price_cents DESC))[1] AS storage_key
       FROM sports.order_items x WHERE x.order_id = t.id) i ON true
     LEFT JOIN sports.shipments s ON s.order_id = t.id AND s.shipped_at IS NOT NULL
     ORDER BY t.created_at DESC`, [email])).rows;
  async function abrirPedido(email, numero) {
    if (!NUMERO.test(numero)) return null;
    const { rows: [o] } = await db.query(SELECT_PEDIDO + ' AND o.order_number = $2::bigint', [email, numero]);
    if (!o) return null;
    const { rows: itens } = await db.query(
      'SELECT product_snapshot AS nome, size_snapshot AS tamanho, quantity AS quantidade, unit_price_cents AS preco FROM sports.order_items WHERE order_id = $1 ORDER BY unit_price_cents DESC, product_snapshot', [o.id]);
    return { ...o, itens, ...(await carregarRastreio(db, o.id)) };
  }

  // ---------- telas ----------
  const dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const erroHtml = (erros) => (erros?.length ? `<div class="notice notice--error" role="alert">${erros.length > 1 ? `<ul>${erros.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : esc(erros[0])}</div>` : '');
  const semEntrar = '<p class="muted">Prefere não entrar? Você pode <a href="/rastrear-pedido">rastrear um pedido</a> com o número e o e-mail da compra, e comprar normalmente sem conta.</p>';

  const telaEmail = ({ erros = [] } = {}) => `<div class="conta-entrar">${erroHtml(erros)}
    <h2>Entre com o e-mail da sua compra</h2><p>Enviamos um código de 6 números. Não precisa criar senha.</p>
    <form class="tracking-form" method="post" action="/minha-conta/codigo"><label>E-mail<input name="email" type="email" maxlength="160" required autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false"></label>
    <button class="button button--primary">Receber código</button></form>
    <p class="muted">Ainda não comprou? Sua conta fica pronta sozinha na primeira compra, com o e-mail que você informar.</p>${semEntrar}</div>`;
  const telaCodigo = ({ erros = [] } = {}) => `<div class="conta-entrar">${erroHtml(erros)}
    <h2>Digite o código</h2><p role="status">Se houver compra com o e-mail informado, o código chega em instantes. Ele vale por ${CODIGO_MINUTOS} minutos. Confira também o spam.</p>
    <form class="tracking-form" method="post" action="/minha-conta/entrar"><label>Código de 6 números<input class="conta-codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus></label>
    <button class="button button--primary">Entrar</button></form>
    <p><a class="link-button" href="/minha-conta?novo=1">Pedir outro código ou trocar o e-mail</a></p>${semEntrar}</div>`;
  const telaIndisponivel = () => `<div class="conta-entrar"><div class="notice">Não é possível entrar na conta agora. Tente de novo mais tarde.</div>${semEntrar}</div>`;

  const cartaoPedido = (o, thumb) => {
    const p = situacaoPagamento(o, o.pag);
    const foto = o.storage_key ? thumb({ storage_key: o.storage_key, alt_text: '' }) : '';
    return `<li><a class="conta-pedido" href="/minha-conta/pedido/${esc(o.numero)}"><span class="conta-pedido-foto">${foto || icon('box', 26)}</span>` +
      `<span class="conta-pedido-info"><small>Pedido nº ${esc(o.numero)} · ${esc(dia(o.created_at))}</small><strong>${esc(o.itens || 'Pedido')}</strong>` +
      `<span class="conta-selo conta-selo--${esc(o.status)}">${esc(SITUACAO[o.status] ?? 'Em andamento')}</span>` +
      `<small>Pagamento: ${esc(p.texto)}${p.forma ? ' · ' + esc(p.forma) : ''}${o.codigo ? ' · Rastreio: ' + esc(o.codigo) : ''}</small></span>` +
      `<b>${esc(brl(o.total_cents))}</b></a></li>`;
  };
  const campo = (nome, rotulo, d, extra) => `<label>${rotulo}<input name="${nome}" value="${esc(d?.[nome] ?? '')}" ${extra}></label>`;
  const formDados = (email, d, cpf, erros, aviso) => `<section class="conta-bloco" id="dados"><h2>Dados de entrega</h2>${erroHtml(erros)}${aviso ? `<div class="notice" role="status">${esc(aviso)}</div>` : ''}
    <p class="muted">${d && !d.salvo && !erros?.length ? 'Estes são os dados da sua última compra paga. Salve para confirmar ou altere. ' : ''}Eles aparecem preenchidos na próxima compra, e você confere antes de pagar.</p>
    <form class="conta-dados" method="post" action="/minha-conta/dados"><label class="wide">E-mail da conta<input value="${esc(email)}" disabled></label>
      ${campo('nome', 'Nome completo', d, 'required maxlength="120" autocomplete="name"')}${campo('telefone', 'Celular com DDD', d, 'type="tel" required maxlength="20" autocomplete="tel-national" inputmode="tel"')}
      ${campo('cep', 'CEP', { cep: cepComTraco(d?.cep) }, 'required maxlength="9" inputmode="numeric" autocomplete="postal-code"')}${campo('rua', 'Rua', d, 'required maxlength="160" autocomplete="address-line1"')}
      ${campo('numero', 'Número', d, 'required maxlength="20"')}${campo('complemento', 'Complemento (opcional)', d, 'maxlength="80" autocomplete="address-line2"')}
      ${campo('bairro', 'Bairro', d, 'required maxlength="80"')}${campo('cidade', 'Cidade', d, 'required maxlength="80" autocomplete="address-level2"')}
      <label>Estado<select name="uf" required><option value="">Escolha</option>${UFS.map((u) => `<option${d?.uf === u ? ' selected' : ''}>${u}</option>`).join('')}</select></label>
      <p class="muted wide">CPF: ${cpf ? `<span class="conta-cpf">${esc(cpf)}</span> na última compra. ` : ''}Por segurança, ele não fica salvo na conta e é pedido em cada compra.</p>
      <div class="wide"><button class="button button--primary">Salvar dados</button></div></form>
    ${d?.salvo ? '<form method="post" action="/minha-conta/dados/apagar"><button class="link-button">Apagar os dados salvos na conta</button></form>' : ''}</section>`;

  /** Rotas da conta. render: (res, opções do layout, status) => página da loja; thumb: miniatura do produto. */
  function rotas({ render, thumb = () => '' }) {
    const router = express.Router();
    const form = express.urlencoded({ extended: false, limit: '4kb', parameterLimit: 12 });
    const pagina = (res, corpo, status = 200, { titulo = 'Minha conta', cabeca = 'MINHA CONTA', trilha = '' } = {}) => {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      return render(res, { title: titulo, description: 'Seus pedidos e dados de entrega na SportsChuteiras.', robots: 'noindex,nofollow', semPopup: true, medicao: false, bodyClass: 'page-conta',
        body: `<article class="wrap block page"><nav class="crumb" aria-label="Você está em"><a href="/">Início</a><span>/</span>${trilha || '<span>Minha conta</span>'}</nav><h1 class="page-title">${esc(cabeca)}</h1>${corpo}</article>` }, status);
    };
    const entrar = (res, corpo, status) => pagina(res, corpo, status, { titulo: 'Entrar', cabeca: 'ENTRAR' });
    const rota = (fn) => async (req, res) => {
      try { await fn(req, res); } catch (e) {
        log('conta', codigoErro(e));
        if (!res.headersSent) await entrar(res, telaIndisponivel(), 503);
      }
    };
    // Mesmo endereço da loja no cabeçalho Origin: junto com SameSite=Lax, barra envio de formulário por outro site (CSRF).
    const mesmaOrigem = (req, res, next) => (req.get('origin') === origem ? next() : res.status(403).type('text').send('Envie o formulário pela loja.'));
    const limite = (nome, limit, windowMs, tela, extra = {}) => limitar(nome, { windowMs, limit, standardHeaders: false, legacyHeaders: false, ...extra,
      handler: (_q, res) => entrar(res, tela({ erros: ['Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.'] }), 429) });
    const lerEmail = (req) => String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254);
    // Contado por e-mail (com ou sem compra, para o limite também não revelar nada).
    const porEmail = limite('conta-codigo-email', lim.pedirEmail, 60 * MIN, telaEmail, { keyGenerator: lerEmail });
    // Sem a migração (ou desligado), estas rotas não existem: caem na página 404 da loja.
    router.use('/minha-conta', async (req, res, next) => ((await situacao()).tabelas ? next() : next('router')));
    const exigir = (fn) => rota(async (req, res) => {
      const s = await sessao(req);
      if (!s) { gravarCookie(res, SESSAO, '', 0); return res.redirect(303, '/minha-conta'); }
      return fn(req, res, s);
    });

    async function telaConta(res, s, { d, erros, aviso, status } = {}) {
      const [pedidos, dados, cpf] = await Promise.all([listarPedidos(s.email), d ?? dadosDe(s.email), cpfMascarado(s.email)]);
      const nome = primeiroNome(dados?.nome);
      return pagina(res, `<div class="conta-topo"><p>Olá${nome ? ', <b>' + esc(nome) + '</b>' : ''}! Você entrou com <b>${esc(s.email)}</b>.</p>` +
        `<form method="post" action="/minha-conta/sair"><button class="button button--ghost">Sair</button><button class="link-button" name="todos" value="1">Sair de todos os aparelhos</button></form></div>` +
        `<section class="conta-bloco" id="pedidos"><h2>Meus pedidos</h2>${pedidos.length ? `<ul class="conta-pedidos">${pedidos.map((o) => cartaoPedido(o, thumb)).join('')}</ul>`
          : '<p>Nenhum pedido neste e-mail.</p><p><a class="button button--primary" href="/catalogo">Ver chuteiras</a></p>'}</section>` + formDados(s.email, dados, cpf, erros, aviso), status);
    }

    router.get('/minha-conta', rota(async (req, res) => {
      const s = await sessao(req);
      if (s) return telaConta(res, s, { aviso: req.query.dados === 'ok' ? 'Dados salvos.' : req.query.dados === 'apagados' ? 'Dados apagados da conta.' : '' });
      if (lerCookie(req, SESSAO)) gravarCookie(res, SESSAO, '', 0); // sessão vencida ou encerrada em outro aparelho
      if (!(await situacao()).envio) return entrar(res, telaIndisponivel(), 503);
      return entrar(res, lerCookie(req, DESAFIO) && req.query.novo === undefined ? telaCodigo() : telaEmail());
    }));

    router.post('/minha-conta/codigo', limite('conta-codigo-ip', lim.pedirIp, 15 * MIN, telaEmail), mesmaOrigem, form, porEmail,
      rota(async (req, res) => {
        const email = lerEmail(req);
        if (!EMAIL.test(email)) return entrar(res, telaEmail({ erros: ['Confira o e-mail digitado.'] }), 422);
        const { rows: [u] } = await db.query("SELECT count(*)::int AS n FROM sports.conta_codigos WHERE criado_em > now() - interval '24 hours'");
        if (!(await situacao()).envio || u.n >= limiteDia) {
          if (u.n >= limiteDia) log('conta.codigo', 'LIMITE_DO_DIA');
          return entrar(res, telaIndisponivel(), 503);
        }
        const desafio = novoToken();
        gravarCookie(res, DESAFIO, desafio, CODIGO_MINUTOS * 60);
        // A resposta é igual para qualquer e-mail e não espera nada do que vem a seguir.
        res.redirect(303, '/minha-conta');
        segundoPlano(enviarCodigo(email, desafio));
      }));

    router.post('/minha-conta/entrar', limite('conta-entrar-ip', lim.entrarIp, 15 * MIN, telaCodigo), mesmaOrigem, form, rota(async (req, res) => {
      const email = await conferirCodigo(lerCookie(req, DESAFIO), String(req.body?.codigo ?? '').replace(/\s/g, ''));
      if (!email) return entrar(res, telaCodigo({ erros: ['Código incorreto ou vencido. Confira os números ou peça outro.'] }), 422);
      const token = novoToken();
      await db.query('DELETE FROM sports.conta_sessoes WHERE expira_em < now() OR token_hash = $1', [hash(lerCookie(req, SESSAO))]);
      await db.query('INSERT INTO sports.conta_sessoes (token_hash, email, expira_em) VALUES ($1, $2, now() + make_interval(days => $3))', [hash(token), email, SESSAO_DIAS]);
      gravarCookie(res, DESAFIO, '', 0);
      gravarCookie(res, SESSAO, token, SESSAO_DIAS * 86_400);
      res.redirect(303, '/minha-conta');
    }));

    router.post('/minha-conta/sair', mesmaOrigem, form, rota(async (req, res) => {
      const s = await sessao(req);
      if (s) await db.query('DELETE FROM sports.conta_sessoes WHERE ' + (req.body?.todos === '1' ? 'email = $1' : 'token_hash = $1'), [req.body?.todos === '1' ? s.email : hash(s.token)]);
      gravarCookie(res, SESSAO, '', 0);
      gravarCookie(res, DESAFIO, '', 0);
      res.redirect(303, '/');
    }));

    router.post('/minha-conta/dados', mesmaOrigem, form, exigir(async (req, res, s) => {
      // Mesma validação da finalização; CPF e aceite são só da compra. O e-mail é sempre o da sessão.
      const { buyer: b, errors: todos } = parseBuyer({ ...req.body, email: s.email, cpf: '', aceite: 'on' });
      const errors = todos.filter((e) => !e.includes('CPF'));
      if (errors.length) return telaConta(res, s, { d: b, erros: errors, status: 422 });
      await db.query(`INSERT INTO sports.conta_dados (email, nome, telefone, cep, rua, numero, complemento, bairro, cidade, uf) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (email) DO UPDATE SET nome = excluded.nome, telefone = excluded.telefone, cep = excluded.cep, rua = excluded.rua, numero = excluded.numero,
          complemento = excluded.complemento, bairro = excluded.bairro, cidade = excluded.cidade, uf = excluded.uf, atualizado_em = now()`,
      [s.email, b.nome, b.telefone, b.cep, b.rua, b.numero, b.complemento, b.bairro, b.cidade, b.uf]);
      res.redirect(303, '/minha-conta?dados=ok#dados');
    }));
    router.post('/minha-conta/dados/apagar', mesmaOrigem, form, exigir(async (_req, res, s) => {
      await db.query('DELETE FROM sports.conta_dados WHERE email = $1', [s.email]);
      res.redirect(303, '/minha-conta?dados=apagados#dados');
    }));

    router.get('/minha-conta/pedido/:numero', exigir(async (req, res, s) => {
      const o = await abrirPedido(s.email, req.params.numero);
      const trilha = '<a href="/minha-conta">Minha conta</a><span>/</span><span>Pedido</span>';
      // Mesma resposta para pedido inexistente e pedido de outra pessoa.
      if (!o) return pagina(res, '<div class="tracking-shell"><p>Não encontramos este pedido na sua conta.</p><p><a class="button button--primary" href="/minha-conta">Ver meus pedidos</a></p></div>', 404, { titulo: 'Pedido não encontrado', cabeca: 'PEDIDO NÃO ENCONTRADO', trilha });
      const p = situacaoPagamento(o, o.pag);
      const pix = p.aberto && o.pag.pix_code
        ? `<div class="conta-pix"><label for="conta-pix">Pix copia e cola</label><textarea id="conta-pix" readonly rows="3">${esc(o.pag.pix_code)}</textarea><button class="button button--buy" type="button" data-copy-pix aria-controls="conta-pix" hidden><span data-copy-label>Copiar código Pix</span></button></div>`
        : p.aberto ? '<p class="muted">Para pagar com cartão, abra a página do pedido no aparelho em que você fez a compra.</p>' : '';
      const linhas = o.itens.map((i) => `<li><span>${esc(i.nome)} <small>nº ${esc(i.tamanho)} · ${esc(i.quantidade)}×</small></span><b>${i.preco ? esc(brl(i.preco * i.quantidade)) : 'Grátis'}</b></li>`).join('');
      return pagina(res, `<div class="conta-detalhe"><section class="tracking-shell" aria-label="Situação do pedido">${resultadoRastreio({ o, ...o })}</section>` +
        `<section class="conta-bloco"><h2>Pagamento</h2><p><b>${esc(p.texto)}</b>${p.forma ? ' · ' + esc(p.forma) : ''}</p>${pix}<h2>Itens</h2><ul class="summary-lines">${linhas}</ul>` +
        `<dl class="totals"><div><dt>Subtotal</dt><dd>${esc(brl(o.subtotal_cents))}</dd></div>${o.discount_cents ? `<div class="discount"><dt>Desconto</dt><dd>− ${esc(brl(o.discount_cents))}</dd></div>` : ''}` +
        `<div><dt>Frete</dt><dd>${o.shipping_cents ? esc(brl(o.shipping_cents)) : 'Grátis'}</dd></div><div class="total"><dt>Total</dt><dd>${esc(brl(o.total_cents))}</dd></div></dl>` +
        `<p class="muted">Feito em ${esc(dia(o.created_at))} · Entrega em ${esc(o.cidade)}/${esc(o.uf)}</p></section></div><p><a class="link-button" href="/minha-conta">Voltar aos meus pedidos</a></p>`,
      200, { titulo: 'Pedido nº ' + o.numero, cabeca: 'MEU PEDIDO', trilha });
    }));
    return router;
  }

  return { rotas, cabecalho, comprador };
}

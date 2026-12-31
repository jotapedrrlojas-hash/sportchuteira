/**
 * Telas da área do cliente (HTML). Só desenha: quem consulta o banco e confere a sessão é server/conta-cliente.mjs.
 * Nada aqui inventa etapa, prazo ou número: sem registro, a tela diz que ainda não há informação.
 */
import { esc, brl, icon } from './store-markup.mjs';
import { site, whatsappLink } from './store-config.mjs';
import { UFS } from './loja-checkout.mjs';
import { trackingSteps, carrierEvents, officialTracking } from './rastreio-publico.mjs';
import { previsaoEntrega } from './previsao-entrega.mjs';
import { TIPOS_SOLICITACAO, PEDIDOS_PAGOS, MAX_ENDERECOS } from './conta-dados.mjs';
import { txtConta, moduloLigado } from '../admin-web/conta-textos.mjs';

const TZ = { timeZone: 'America/Sao_Paulo' };
const dia = (d) => new Date(d).toLocaleDateString('pt-BR', TZ);
const hora = (d) => new Date(d).toLocaleString('pt-BR', { ...TZ, dateStyle: 'short', timeStyle: 'short' });
const cepComTraco = (v) => String(v ?? '').replace(/^(\d{5})(\d{3})$/, '$1-$2');
const fone = (v) => String(v ?? '').replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');

export const SITUACAO = { awaiting_payment: 'Aguardando pagamento', confirmed: 'Pagamento confirmado', preparing: 'Em preparação', shipped: 'Enviado',
  in_transit: 'Em transporte', delivered: 'Entregue', cancelled: 'Cancelado', refunded: 'Reembolsado' };
const PAGAMENTO = { pending: 'Aguardando pagamento', paid: 'Pago', expired: 'Prazo encerrado', refused: 'Recusado', cancelled: 'Cancelado', refunded: 'Reembolsado' };
const FORMA = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro', transferencia: 'Transferência', link: 'Link de pagamento' };

/** Situação do pagamento a partir do pedido e da última cobrança. */
export function situacaoPagamento(pedido, pag) {
  const pago = PEDIDOS_PAGOS.includes(pedido.status);
  const vencido = pag?.status === 'pending' && pag.expires_at && new Date(pag.expires_at) <= new Date();
  const texto = pago ? 'Pago' : pedido.status === 'refunded' ? 'Reembolsado' : pedido.status === 'cancelled' && pag?.status !== 'refunded' ? 'Cancelado'
    : vencido ? PAGAMENTO.expired : PAGAMENTO[pag?.status] ?? PAGAMENTO.pending;
  const forma = FORMA[pag?.method] ?? (pag?.pix_code ? 'Pix' : ['stripe', 'asaas'].includes(pag?.provider) ? 'Cartão' : '');
  return { texto, forma, aberto: pedido.status === 'awaiting_payment' && pag?.status === 'pending' && !vencido };
}

// ---------------------------------------------------------------- peças
export const erroHtml = (erros) => (erros?.length ? `<div class="notice notice--error" role="alert">${erros.length > 1 ? `<ul>${erros.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : esc(erros[0])}</div>` : '');
export const avisoHtml = (texto) => (texto ? `<div class="notice notice--ok" role="status">${icon('check', 18)}<span>${esc(texto)}</span></div>` : '');
const selo = (status) => `<span class="conta-selo conta-selo--${esc(status)}">${esc(SITUACAO[status] ?? 'Em andamento')}</span>`;
const vazio = (ic, titulo, texto, botao = '') => `<div class="conta-vazio"><span>${icon(ic, 30)}</span><h2>${esc(titulo)}</h2><p>${esc(texto)}</p>${botao}</div>`;
const botaoCatalogo = '<a class="button button--primary" href="/catalogo">Ver chuteiras</a>';
const campo = (nome, rotulo, valor, extra = '', classe = '') => `<label${classe ? ` class="${classe}"` : ''}>${rotulo}<input name="${nome}" value="${esc(valor ?? '')}" ${extra}></label>`;
const fotoDe = (thumb, key, tam = 26) => (key && thumb({ storage_key: key, alt_text: '' })) || icon('box', tam);
const zap = (texto) => whatsappLink(texto);

/** Barra inferior do celular: a mesma nas telas de entrada e da conta. */
const barra = (favoritos) => '<nav class="conta-barra" aria-label="Atalhos">' + [['/', 'home', 'Home'], ['/catalogo', 'grid', 'Catálogo'], [favoritos, 'heart', 'Favoritos'], ['/minha-conta', 'user', 'Conta']]
  .map(([href, ic, nome]) => `<a href="${href}"${href === '/minha-conta' ? ' class="is-ativo" aria-current="true"' : ''}${href === '/favoritos' ? ' data-fav-link' : ''}>${icon(ic, 22)}<span>${nome}</span></a>`).join('') + '</nav>';

// ---------------------------------------------------------------- entrada
/** Moldura da entrada. capa: <img> ou '' (sem foto, o fundo é o degradê azul-marinho da loja). */
const entrada = (capa, corpo) => `<section class="conta-login"><div class="conta-login-capa${capa ? ' tem-foto' : ''}" aria-hidden="true">${capa}</div><div class="conta-login-caixa">${corpo}</div></section>` + barra('/favoritos');
const ajudaEntrada = () => {
  const wa = zap('Olá! Preciso de ajuda para entrar na minha conta da SportsChuteiras.');
  return `<div class="conta-login-links"><a href="/rastrear-pedido">${icon('truck', 18)} Rastrear pedido sem entrar</a>` +
    `<a href="${esc(wa ?? '/contato')}"${wa ? ' target="_blank" rel="noopener"' : ''}>${icon('chat', 18)} Falar com o atendimento</a></div>`;
};

export const telaEmail = ({ cfg = {}, capa = '', email = '', erros = [], previa = false } = {}) => entrada(capa,
  `<h1>${esc(txtConta(cfg, 'login_title'))}</h1><p class="conta-login-sub">${esc(txtConta(cfg, 'login_subtitle'))}</p>${erroHtml(erros)}` +
  `<form class="conta-form" method="post" action="/minha-conta/codigo" data-conta-form><label>E-mail<input name="email" type="email" value="${esc(email)}" maxlength="160" required placeholder="seu@email.com" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false"></label>` +
  `<button class="button button--primary button--lg"${previa ? ' type="button" disabled' : ''}>${esc(txtConta(cfg, 'login_button'))}</button></form>` +
  `<p class="conta-login-nota">Sem senha. Enviaremos um código de 6 dígitos.${moduloLigado(cfg, 'cadastro') ? '' : ' O acesso é para quem já comprou, com o e-mail da compra.'}</p>` + ajudaEntrada() +
  '<p class="conta-login-legal">Ao continuar, você concorda com os <a href="/termos">Termos de Uso</a> e a <a href="/privacidade">Política de Privacidade</a>. Entrar não inscreve você em ofertas, e comprar sem conta continua possível.</p>');

/** cadastro: true = qualquer e-mail recebe o código. false = o texto não revela se há compra. */
export const telaCodigo = ({ capa = '', email = '', minutos, espera = 0, cadastro = true, erros = [], aviso = '' } = {}) => entrada(capa,
  `<h1>Digite o código</h1><p class="conta-login-sub" role="status">${cadastro ? 'Enviamos um código de 6 dígitos para' : 'Se houver compra com este e-mail, o código chega em instantes em'} ${email ? `<b>${esc(email)}</b>` : 'o seu e-mail'}. <a href="/minha-conta?novo=1">Corrigir e-mail</a></p>${erroHtml(erros)}${avisoHtml(aviso)}` +
  '<form class="conta-form" method="post" action="/minha-conta/entrar" data-conta-form data-conta-codigo><label>Código de 6 números<input class="conta-codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus placeholder="000000"></label>' +
  '<button class="button button--primary button--lg">Entrar</button></form>' +
  `<form class="conta-reenviar" method="post" action="/minha-conta/codigo" data-conta-form><input type="hidden" name="reenviar" value="1"><button class="link-button" data-reenviar="${Number(espera) || 0}">Reenviar código</button></form>` +
  `<p class="conta-login-nota">Vale por ${Number(minutos)} minutos, neste aparelho. Só o código mais recente funciona. Não chegou? Confira o spam.</p>` + ajudaEntrada());

export const telaIndisponivel = ({ capa = '' } = {}) => entrada(capa,
  '<h1>Entrar</h1><div class="notice">Não é possível entrar na conta agora. Tente de novo em alguns minutos.</div>' +
  '<p class="conta-login-sub">Você pode comprar normalmente sem conta e acompanhar o pedido com o número e o e-mail da compra.</p>' + ajudaEntrada());

// ---------------------------------------------------------------- moldura da conta
const MENU = [['', 'home', 'Visão geral', null], ['pedidos', 'box', 'Meus pedidos', null], ['favoritos', 'heart', 'Favoritos', 'favoritos'], ['enderecos', 'pin', 'Meus endereços', 'enderecos'],
  ['cupons', 'ticket', 'Meus cupons', 'cupons'], ['trocas', 'swap', 'Trocas e devoluções', 'trocas'], ['atendimento', 'headset', 'Atendimento', null], ['configuracoes', 'gear', 'Configurações', null]];
/** Sem a migração 080 só existem pedidos, endereço único (em Configurações) e atendimento. */
export const moduloVisivel = (cfg, area, modulo) => !modulo || (area && moduloLigado(cfg, modulo));
const iniciais = (nome) => String(nome ?? '').trim().split(/\s+/).filter(Boolean).map((p) => p[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
const avatar = (nome) => `<span class="conta-avatar" aria-hidden="true">${esc(iniciais(nome)) || icon('user', 24)}</span>`;
const sair = '<form method="post" action="/minha-conta/sair"><button class="conta-sair">' + icon('logout', 20) + ' Sair</button></form>';

/** c: { cfg, area, email, nome, atual }. voltar: [href, rótulo]. */
export const moldura = (c, { titulo, voltar = ['/minha-conta', 'Minha conta'], topo = '', corpo }) => {
  const itens = MENU.filter(([, , , m]) => moduloVisivel(c.cfg, c.area, m));
  return `<div class="wrap block conta"><aside class="conta-lado"><div class="conta-eu">${avatar(c.nome)}<div><b>${esc(c.nome || 'Minha conta')}</b><small>${esc(c.email)}</small></div></div>` +
    `<nav aria-label="Minha conta"><ul>${itens.map(([p, ic, nome]) => `<li><a href="/minha-conta${p ? '/' + p : ''}"${c.atual === p ? ' aria-current="page"' : ''}>${icon(ic, 20)} ${nome}</a></li>`).join('')}</ul></nav>${sair}</aside>` +
    `<div class="conta-corpo">${topo || `<header class="conta-cabeca"><a class="icon-btn" href="${esc(voltar[0])}" aria-label="Voltar para ${esc(voltar[1])}">${icon('back', 22)}</a><h1>${esc(titulo)}</h1></header>`}${corpo}</div></div>` +
    barra(moduloVisivel(c.cfg, c.area, 'favoritos') ? '/minha-conta/favoritos' : '/favoritos');
};

// ---------------------------------------------------------------- pedidos
const PASSOS = [['confirmed', 'Pagamento confirmado'], ['preparing', 'Em preparação'], ['in_transit', 'Em transporte'], ['delivered', 'Entrega']];
const ORDEM = { confirmed: 0, preparing: 1, shipped: 2, in_transit: 2, delivered: 3 };
const progresso = (status) => {
  if (!(status in ORDEM)) return '';
  const ate = ORDEM[status];
  return `<ol class="conta-progresso" aria-label="Andamento do pedido">${PASSOS.map(([, nome], i) => `<li class="${i <= ate ? 'is-feito' : ''}"${i === ate ? ' aria-current="step"' : ''}><i>${i <= ate ? icon('check', 13) : ''}</i><span>${status === 'shipped' && i === 2 ? 'Enviado' : nome}</span></li>`).join('')}</ol>`;
};
const itensResumo = (o) => `${esc(o.nome || 'Pedido')}${o.unidades > 1 ? ` <small>e mais ${o.unidades - 1} ${o.unidades === 2 ? 'item' : 'itens'}</small>` : ''}`;
const linkPedido = (o) => `/minha-conta/pedido/${esc(o.numero)}`;

export const cartaoPedido = (o, thumb) => {
  const p = situacaoPagamento(o, o.pag);
  const pago = PEDIDOS_PAGOS.includes(o.status);
  return `<li class="conta-pedido"><a class="conta-pedido-link" href="${linkPedido(o)}"><span class="conta-foto">${fotoDe(thumb, o.storage_key)}</span>` +
    `<span class="conta-pedido-info"><small>Pedido #${esc(o.numero)} · ${esc(dia(o.created_at))}</small><strong>${itensResumo(o)}</strong>` +
    `<small>${o.tamanho ? `Tamanho ${esc(o.tamanho)} · ` : ''}${esc(p.texto)}${p.forma ? ' · ' + esc(p.forma) : ''}${o.codigo ? ' · Rastreio ' + esc(o.codigo) : ''}</small>${selo(o.status)}</span><b class="conta-valor">${esc(brl(o.total_cents))}</b></a>` +
    `<span class="conta-pedido-acoes"><a class="button button--ghost" href="${linkPedido(o)}">${o.status === 'awaiting_payment' ? 'Ver pagamento' : 'Ver detalhes'}</a>` +
    (pago ? `<a class="button button--ghost" href="${linkPedido(o)}/comprar-novamente">Comprar novamente</a>` : '') + '</span></li>';
};

export const telaResumo = (c, { ultimo, thumb, aviso, pedirNome }) => {
  const primeiro = String(c.nome ?? '').trim().split(/\s+/)[0];
  const atalhos = MENU.filter(([p, , , m]) => p && p !== 'configuracoes' && moduloVisivel(c.cfg, c.area, m));
  return moldura(c, {
    topo: `<header class="conta-ola">${avatar(c.nome)}<div><h1>Olá${primeiro ? ', ' + esc(primeiro) : ''}!</h1><p>${esc(c.email)}</p></div></header>`,
    corpo: avisoHtml(aviso) +
      (pedirNome ? `<section class="conta-bloco conta-bloco--nome"><h2>Como podemos chamar você?</h2><form class="conta-form conta-form--linha" method="post" action="/minha-conta/perfil" data-conta-form>${campo('nome', 'Nome', '', 'required maxlength="120" autocomplete="name"')}<input type="hidden" name="volta" value="resumo"><button class="button button--primary">Salvar</button></form></section>` : '') +
      (ultimo ? `<section class="conta-bloco conta-ultimo"><h2>Seu último pedido</h2><div class="conta-ultimo-topo"><span class="conta-foto conta-foto--g">${fotoDe(thumb, ultimo.storage_key, 34)}</span>` +
          `<div>${selo(ultimo.status)}<p class="conta-numero">#${esc(ultimo.numero)}</p><p>${itensResumo(ultimo)}</p><small>${ultimo.tamanho ? `Tamanho ${esc(ultimo.tamanho)} · ` : ''}${esc(brl(ultimo.total_cents))}</small></div></div>` + progresso(ultimo.status) +
          `<a class="button button--primary button--lg" href="${linkPedido(ultimo)}">${ultimo.status === 'awaiting_payment' ? 'Ver pagamento' : 'Acompanhar pedido'}</a></section>`
        : `<section class="conta-bloco">${vazio('box', 'Nenhum pedido por aqui', 'Quando você comprar com este e-mail, o pedido aparece aqui com pagamento e entrega.', botaoCatalogo)}</section>`) +
      `<nav class="conta-atalhos" aria-label="Atalhos da conta">${atalhos.map(([p, ic, nome]) => `<a href="/minha-conta/${p}">${icon(ic, 26)}<span>${nome}</span></a>`).join('')}</nav>` +
      `<a class="conta-linha" href="/minha-conta/configuracoes">${icon('gear', 20)}<span>Configurações da conta</span>${icon('chevron', 18)}</a>`,
  });
};

export const telaPedidos = (c, { pedidos, thumb, mais }) => moldura(c, { titulo: 'Meus pedidos', corpo: pedidos.length
  ? `<ul class="conta-pedidos">${pedidos.map((o) => cartaoPedido(o, thumb)).join('')}</ul>${mais ? '<p class="muted">Mostramos os 50 pedidos mais recentes. Para os anteriores, fale com o atendimento.</p>' : ''}`
  : `<section class="conta-bloco">${vazio('box', 'Nenhum pedido neste e-mail', 'Se você comprou com outro e-mail, saia e entre com ele, ou rastreie com o número do pedido.', botaoCatalogo + '<a class="button button--ghost" href="/rastrear-pedido">Rastrear pedido</a>')}</section>` });

/** Linha do tempo: só o que foi registrado. Etapa futura aparece apagada e sem data. */
function linhaDoTempo(o) {
  if (o.status === 'awaiting_payment' || o.status === 'cancelled' || o.status === 'refunded') return '';
  const ROTULO = { in_transit: 'Em transporte', delivered: 'Entrega' };
  const passos = trackingSteps({ createdAt: o.created_at, history: o.history, shipment: o.shipment, events: o.events });
  // A situação atual do pedido também vale (pedido antigo pode não ter todo o histórico); sem registro, a etapa fica sem data.
  const chegou = passos.findIndex((s) => s.key === (o.status === 'confirmed' ? 'paid' : o.status));
  const etapas = passos.map((s, i) => ({ ...s, done: s.done || i <= chegou }));
  const atual = etapas.findLastIndex((s) => s.done);
  return `<ol class="conta-tempo" aria-label="Linha do tempo do pedido">${etapas.map((s, i) => `<li class="${s.done ? 'is-feito' : ''}${i === atual ? ' is-atual' : ''}"${i === atual ? ' aria-current="step"' : ''}><i aria-hidden="true">${s.done ? icon('check', 15) : ''}</i><div><b>${esc(s.key === 'delivered' && s.done ? 'Entregue' : ROTULO[s.key] ?? s.label)}</b>` +
    `<small>${s.at ? esc(hora(s.at)) : s.done ? '' : i === atual + 1 ? 'Próxima etapa' : ''}</small></div></li>`).join('')}</ol>`;
}
const hoje = () => new Date(new Date().toLocaleDateString('en-CA', TZ) + 'T00:00:00Z');
function previsaoHtml(o, fretes) {
  if (!PEDIDOS_PAGOS.includes(o.status) || o.status === 'delivered') return '';
  const eta = previsaoEntrega({ shipment: o.shipment, pagoEm: o.history.find((h) => h.status === 'confirmed')?.at, frete: fretes.find((f) => f.cents === o.shipping_cents) });
  if (!eta) return '<p class="conta-previsao">Previsão de entrega ainda não disponível.</p>';
  return `<p class="conta-previsao">${icon('clock', 18)} <span>${eta >= hoje() ? `Previsão de entrega: <b>até ${esc(dia(eta))}</b>` : `O prazo estimado era até <b>${esc(dia(eta))}</b>. Fale com o atendimento para conferir.`}</span></p>`;
}
function rastreioHtml(o) {
  if (!o.shipment) return PEDIDOS_PAGOS.includes(o.status) && o.status !== 'delivered' ? '<section class="conta-bloco" id="rastreio"><h2>Rastreamento</h2><p>O código aparece aqui assim que o pedido for enviado.</p></section>' : '';
  const link = officialTracking(o.shipment.carrier);
  return `<section class="conta-bloco" id="rastreio"><h2>Rastreamento</h2><dl class="conta-dl"><div><dt>Transportadora</dt><dd>${esc(o.shipment.carrier)}</dd></div>` +
    (o.shipment.tracking_code ? `<div><dt>Código</dt><dd><span class="conta-codigo-rastreio">${esc(o.shipment.tracking_code)}</span> <button type="button" class="link-button" data-copiar="${esc(o.shipment.tracking_code)}" hidden>Copiar</button></dd></div>` : '') + '</dl>' +
    (o.events.length ? `<ul class="conta-eventos">${o.events.map((e) => `<li><b>${esc(carrierEvents[e.status] ?? 'Atualização')}</b><small>${esc(hora(e.at))}</small></li>`).join('')}</ul>` : '<p class="muted">A transportadora ainda não informou movimentações.</p>') +
    (link ? `<a class="button button--ghost" href="${esc(link)}" target="_blank" rel="noopener">Consultar no site dos Correios</a>` : '') + '</section>';
}
const PASSOU_7 = 7 * 86_400_000;

/** retomar: true quando a página do pedido (checkout) está no ar para continuar o pagamento da MESMA cobrança. */
export const telaPedido = (c, o, { thumb, fretes, retomar, solicitacoes = [], aviso = '' }) => {
  const p = situacaoPagamento(o, o.pag);
  const pago = PEDIDOS_PAGOS.includes(o.status);
  const trocas = moduloVisivel(c.cfg, c.area, 'trocas');
  const mensagem = moduloVisivel(c.cfg, c.area, 'atendimento');
  const wa = zap(`Olá! Preciso de ajuda com o pedido nº ${o.numero} da SportsChuteiras.`);
  const pagar = o.status !== 'awaiting_payment' ? '' : `<section class="conta-bloco conta-pagar"><h2>${p.aberto ? 'Falta o pagamento' : 'Pagamento não concluído'}</h2>` +
    `<p>${p.aberto ? `Este pedido ainda não foi pago.${o.pag?.expires_at ? ` O prazo termina em <b>${esc(hora(o.pag.expires_at))}</b>.` : ''} Você continua a mesma cobrança, sem criar outra.`
      : 'O prazo desta cobrança terminou ou ela não foi aprovada. Ao abrir, conferimos o pagamento de novo; se você já pagou, não pague outra vez.'}</p>` +
    (p.aberto && o.pag?.pix_code ? `<div class="conta-pix"><label for="conta-pix">Pix copia e cola</label><textarea id="conta-pix" readonly rows="3">${esc(o.pag.pix_code)}</textarea><button class="button button--buy" type="button" data-copy-pix aria-controls="conta-pix" hidden><span data-copy-label>Copiar código Pix</span></button></div>` : '') +
    (retomar ? `<a class="button button--primary button--lg" href="/pedido/${esc(o.id)}">${p.aberto ? 'Retomar pagamento' : 'Ver opções de pagamento'}</a>` : '<p class="muted">Para pagar, fale com o atendimento.</p>') + '</section>';
  const encerrado = o.status === 'cancelled' || o.status === 'refunded'
    ? `<div class="notice"><b>${o.status === 'cancelled' ? 'Pedido cancelado' : 'Pedido reembolsado'}.</b> Se tiver dúvidas, fale com o atendimento informando o número do pedido.</div>` : '';
  const linhas = o.itens.map((i) => `<li><span class="conta-foto">${fotoDe(thumb, i.storage_key)}</span><span><b>${i.slug && i.preco ? `<a href="/produto/${esc(i.slug)}">${esc(i.nome)}</a>` : esc(i.nome)}</b><small>Tamanho ${esc(i.tamanho)} · ${esc(i.quantidade)}×</small></span><b class="conta-valor">${i.preco ? esc(brl(i.preco * i.quantidade)) : 'Grátis'}</b></li>`).join('');
  return moldura(c, { titulo: `Pedido #${o.numero}`, voltar: ['/minha-conta/pedidos', 'Meus pedidos'], corpo: avisoHtml(aviso) + `<div class="conta-detalhe"><div>` +
    `<section class="conta-bloco conta-situacao"><div class="conta-situacao-topo">${selo(o.status)}<small>Feito em ${esc(dia(o.created_at))}</small></div><div class="conta-capa-produto">${fotoDe(thumb, o.itens.find((i) => i.storage_key)?.storage_key, 48)}</div>` +
      encerrado + linhaDoTempo(o) + previsaoHtml(o, fretes) +
      `<div class="conta-acoes">${o.shipment ? `<a class="button button--primary button--lg" href="#rastreio">Ver rastreamento</a>` : ''}` +
      `<a class="button conta-contorno button--lg" href="${mensagem ? `/minha-conta/atendimento?pedido=${esc(o.numero)}` : esc(wa ?? '/contato')}">Preciso de ajuda</a>` +
      (trocas && pago ? `<a class="button button--ghost" href="/minha-conta/trocas?pedido=${esc(o.numero)}">${icon('swap', 18)} Troca ou devolução</a>` : '') +
      (pago ? `<a class="button button--ghost" href="${linkPedido(o)}/comprar-novamente">${icon('bag', 18)} Comprar novamente</a>` : '') + '</div></section>' + pagar + '</div><div>' + rastreioHtml(o) +
    `<section class="conta-bloco"><h2>Produtos</h2><ul class="conta-itens">${linhas}</ul><dl class="totals"><div><dt>Subtotal</dt><dd>${esc(brl(o.subtotal_cents))}</dd></div>${o.discount_cents ? `<div class="discount"><dt>Desconto</dt><dd>− ${esc(brl(o.discount_cents))}</dd></div>` : ''}` +
      `<div><dt>Frete</dt><dd>${o.shipping_cents ? esc(brl(o.shipping_cents)) : 'Grátis'}</dd></div><div class="total"><dt>Total</dt><dd>${esc(brl(o.total_cents))}</dd></div></dl>` +
      `<dl class="conta-dl"><div><dt>Pagamento</dt><dd>${esc(p.texto)}${p.forma ? ' · ' + esc(p.forma) : ''}</dd></div><div><dt>Entrega</dt><dd>${esc(o.cidade)}/${esc(o.uf)}</dd></div></dl></section>` +
    (solicitacoes.length ? `<section class="conta-bloco"><h2>Solicitações deste pedido</h2>${listaSolicitacoes(solicitacoes)}</section>` : '') + '</div></div>' });
};

export const telaNaoEncontrado = (c) => moldura(c, { titulo: 'Pedido não encontrado', voltar: ['/minha-conta/pedidos', 'Meus pedidos'],
  corpo: `<section class="conta-bloco">${vazio('box', 'Não encontramos este pedido na sua conta', 'Confira o número ou veja a lista de pedidos deste e-mail.', '<a class="button button--primary" href="/minha-conta/pedidos">Ver meus pedidos</a>')}</section>` });

export const telaRecompra = (c, o, { thumb }) => {
  const tem = o.itens.some((i) => i.disponivel);
  const mudou = o.itens.some((i) => i.disponivel && i.agora !== i.preco);
  return moldura(c, { titulo: 'Comprar novamente', voltar: [linkPedido(o), 'o pedido'], corpo: `<section class="conta-bloco"><p>Itens do pedido #${esc(o.numero)} com preço e estoque de hoje. Brindes e cupons são calculados de novo no carrinho.</p>` +
    (mudou ? '<div class="notice">O preço de algum item mudou desde a sua compra. Vale o valor de hoje.</div>' : '') +
    `<ul class="conta-itens">${o.itens.map((i) => `<li class="${i.disponivel ? '' : 'is-fora'}"><span class="conta-foto">${fotoDe(thumb, i.storage_key)}</span><span><b>${esc(i.nome)}</b><small>Tamanho ${esc(i.tamanho)} · ${i.disponivel || i.quantidade}×${i.disponivel && i.disponivel < i.quantidade ? ` (só ${i.disponivel} em estoque)` : ''}</small>` +
      (i.disponivel ? '' : `<small class="conta-fora">Sem estoque neste tamanho.${i.slug ? ` <a href="/produto/${esc(i.slug)}">Ver outros tamanhos</a>` : ''}</small>`) + '</span>' +
      `<span class="conta-valor">${i.disponivel ? `${i.agora !== i.preco ? `<small>Antes ${esc(brl(i.preco))}</small>` : ''}<b>${esc(brl(i.agora))}</b>` : ''}</span></li>`).join('')}</ul>` +
    (tem ? `<form method="post" action="${linkPedido(o)}/comprar-novamente" data-conta-form><button class="button button--buy button--lg">Adicionar ao carrinho</button></form>`
      : '<div class="notice">Nenhum item deste pedido está disponível agora.</div>' + botaoCatalogo) + '</section>' });
};

// ---------------------------------------------------------------- favoritos, endereços e cupons
export const telaFavoritos = (c, { lista, slugs, grade }) => moldura(c, { titulo: 'Favoritos', corpo: `<div data-fav-conta="${esc(lista.join(','))}">` + (slugs.length
  ? `<p class="muted">${slugs.length} ${slugs.length === 1 ? 'produto salvo' : 'produtos salvos'} na sua conta. Toque no coração para remover.</p><div class="grid grid--fav">${grade}</div>`
  : `<section class="conta-bloco">${vazio('heart', 'Nenhum favorito ainda', 'Toque no coração de um produto para salvar. A lista fica na sua conta e aparece em todos os seus aparelhos.', botaoCatalogo)}</section>`) + '</div>' });

const enderecoHtml = (e) => `<address>${esc(e.nome)}<br>${esc(e.rua)}, ${esc(e.numero)}${e.complemento ? ' · ' + esc(e.complemento) : ''}<br>${esc(e.bairro)} · ${esc(e.cidade)}/${esc(e.uf)}<br>CEP ${esc(cepComTraco(e.cep))} · ${esc(fone(e.telefone))}</address>`;
export const telaEnderecos = (c, { lista, sugestao, aviso }) => moldura(c, { titulo: 'Meus endereços', corpo: avisoHtml(aviso) + '<p class="muted">O endereço principal já vem preenchido na finalização, e você confere antes de pagar.</p>' +
  (lista.length ? `<ul class="conta-enderecos">${lista.map((e) => `<li class="conta-bloco"><p class="conta-endereco-topo"><b>${esc(e.apelido || 'Endereço')}</b>${e.principal ? '<span class="conta-selo">Principal</span>' : ''}</p>${enderecoHtml(e)}` +
      `<p class="conta-endereco-acoes"><a class="button button--ghost" href="/minha-conta/enderecos/${esc(e.id)}" aria-label="Editar ${esc(e.apelido || 'endereço')}">${icon('edit', 16)} Editar</a></p>` +
      (e.principal ? '' : `<form method="post" action="/minha-conta/enderecos/${esc(e.id)}/principal" data-conta-form><button class="link-button">Tornar principal</button></form>`) + '</li>').join('')}</ul>`
    : `<section class="conta-bloco">${vazio('pin', 'Nenhum endereço salvo', sugestao ? 'Você pode aproveitar o endereço da sua última compra ou cadastrar outro.' : 'Salve um endereço para finalizar mais rápido na próxima compra.')}</section>`) +
  (lista.length < MAX_ENDERECOS ? `<a class="button button--primary" href="/minha-conta/enderecos/novo">${icon('plus', 18)} Adicionar endereço</a>` : `<p class="muted">Você já tem ${MAX_ENDERECOS} endereços. Apague um para adicionar outro.</p>`) });

const camposEndereco = (e) => campo('nome', 'Nome de quem recebe', e?.nome, 'required maxlength="120" autocomplete="name"') + campo('telefone', 'Celular com DDD', e?.telefone, 'type="tel" required maxlength="20" autocomplete="tel-national" inputmode="tel"') +
  campo('cep', 'CEP', cepComTraco(e?.cep), 'required maxlength="9" inputmode="numeric" autocomplete="postal-code" data-conta-cep') + campo('rua', 'Rua', e?.rua, 'required maxlength="160" autocomplete="address-line1"') +
  campo('numero', 'Número', e?.numero, 'required maxlength="20"') + campo('complemento', 'Complemento (opcional)', e?.complemento, 'maxlength="80" autocomplete="address-line2"') +
  campo('bairro', 'Bairro', e?.bairro, 'required maxlength="80"') + campo('cidade', 'Cidade', e?.cidade, 'required maxlength="80" autocomplete="address-level2"') +
  `<label>Estado<select name="uf" required><option value="">Escolha</option>${UFS.map((u) => `<option${e?.uf === u ? ' selected' : ''}>${u}</option>`).join('')}</select></label>`;
export const telaEndereco = (c, { e, id = '', erros, deCompra = false }) => moldura(c, { titulo: id ? 'Editar endereço' : 'Novo endereço', voltar: ['/minha-conta/enderecos', 'Meus endereços'], corpo: `<section class="conta-bloco">${erroHtml(erros)}` +
  (deCompra ? '<p class="muted">Preenchemos com o endereço da sua última compra paga. Confira antes de salvar.</p>' : '') +
  `<form class="conta-dados" method="post" action="/minha-conta/enderecos${id ? '/' + esc(id) : ''}" data-conta-form>${campo('apelido', 'Apelido (opcional)', e?.apelido, 'maxlength="40" placeholder="Casa, trabalho…"', 'wide')}${camposEndereco(e)}` +
  (e?.principal ? '' : `<label class="check wide"><input type="checkbox" name="principal" value="1"> Usar como endereço principal</label>`) +
  '<div class="wide"><button class="button button--primary button--lg">Salvar endereço</button></div></form>' +
  (id ? `<form method="post" action="/minha-conta/enderecos/${esc(id)}/apagar" data-conta-form data-confirmar="Apagar este endereço?"><button class="link-button conta-perigo">Apagar endereço</button></form>` : '') + '</section>' });

const valorCupom = (k) => (k.kind === 'percent' ? `${k.value}% de desconto` : `${brl(k.value)} de desconto`);
const MOTIVO = { esgotado: 'Este cupom atingiu o limite de usos.', ja_usado: 'Você já usou este cupom o número máximo de vezes.' };
export const telaCupons = (c, { guardado, usados, erros, aviso }) => moldura(c, { titulo: 'Meus cupons', corpo: avisoHtml(aviso) + `<section class="conta-bloco"><h2>Para a próxima compra</h2>` +
  (guardado ? `<div class="conta-cupom${guardado.motivo ? ' is-fora' : ''}">${icon('ticket', 26)}<div><b>${esc(guardado.code)}</b><p>${esc(valorCupom(guardado))}${guardado.min_subtotal_cents ? ` em compras a partir de ${esc(brl(guardado.min_subtotal_cents))}` : ''}</p>` +
      `<small>${guardado.motivo ? esc(MOTIVO[guardado.motivo] ?? 'Este cupom não está disponível agora.') : (guardado.ends_at ? `Válido até ${esc(hora(guardado.ends_at))}. ` : '') + 'Guardado neste aparelho e aplicado sozinho no carrinho.'}</small></div></div>`
    : '<p>Nenhum cupom guardado neste aparelho.</p>') + erroHtml(erros) +
  `<form class="conta-form conta-form--linha" method="post" action="/minha-conta/cupons" data-conta-form>${campo('codigo', 'Tem um código?', '', 'required maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false"')}<button class="button button--primary">Guardar cupom</button></form></section>` +
  `<section class="conta-bloco"><h2>Já usados</h2>${usados.length ? `<ul class="conta-lista">${usados.map((u) => `<li><span><b>${esc(u.code)}</b><small><a href="/minha-conta/pedido/${esc(u.numero)}">Pedido #${esc(u.numero)}</a> · ${esc(dia(u.created_at))}</small></span><b>− ${esc(brl(u.discount_cents))}</b></li>`).join('')}</ul>` : '<p>Você ainda não usou cupons.</p>'}</section>` });

// ---------------------------------------------------------------- solicitações
const listaSolicitacoes = (lista) => `<ul class="conta-lista conta-solicitacoes">${lista.map((s) => `<li><div><b>${esc(TIPOS_SOLICITACAO[s.tipo])}</b> <span class="conta-selo conta-selo--${s.estado === 'Concluído' ? 'delivered' : s.estado === 'Aberto' ? 'awaiting_payment' : 'in_transit'}">${esc(s.estado)}</span>` +
  `<small>Protocolo ${esc(s.protocolo)}${s.pedido ? ' · Pedido #' + esc(s.pedido) : ''} · ${esc(hora(s.criado_em))}</small><p>${esc(s.detalhes)}</p>${s.resposta ? `<p class="conta-resposta"><b>Resposta da loja</b> <small>${esc(hora(s.respondido_em))}</small><br>${esc(s.resposta)}</p>` : ''}</div></li>`).join('')}</ul>`;
const selectPedido = (pedidos, atual, obrigatorio) => `<label>Pedido<select name="pedido"${obrigatorio ? ' required' : ''}><option value="">${obrigatorio ? 'Escolha o pedido' : 'Não é sobre um pedido'}</option>` +
  pedidos.map((o) => `<option value="${esc(o.numero)}"${o.numero === atual ? ' selected' : ''}>#${esc(o.numero)} · ${esc(String(o.nome ?? 'Pedido').slice(0, 60))} · ${esc(SITUACAO[o.status] ?? '')}</option>`).join('') + '</select></label>';
const canais = (numero) => {
  const wa = zap(numero ? `Olá! Preciso de ajuda com o pedido nº ${numero} da SportsChuteiras.` : 'Olá! Preciso de ajuda. Sou cliente da SportsChuteiras.');
  return `<div class="conta-canais">${wa ? `<a class="button button--ghost" href="${esc(wa)}" target="_blank" rel="noopener">${icon('chat', 18)} WhatsApp</a>` : ''}` +
    `${site.company.email ? `<a class="button button--ghost" href="mailto:${esc(site.company.email)}${numero ? `?subject=${encodeURIComponent('Pedido nº ' + numero)}` : ''}">${icon('mail', 18)} E-mail</a>` : ''}</div><p class="muted">Atendimento: ${esc(site.support.hours)}.</p>`;
};

export const telaTrocas = (c, { pedidos, lista, v = {}, entregueEm, erros, aviso }) => {
  const passou = entregueEm && Date.now() - new Date(entregueEm).getTime() > PASSOU_7;
  return moldura(c, { titulo: 'Trocas e devoluções', corpo: avisoHtml(aviso) + (lista.length ? `<section class="conta-bloco"><h2>Suas solicitações</h2>${listaSolicitacoes(lista)}</section>` : '') + `<section class="conta-bloco"><h2>Nova solicitação</h2>` +
    (pedidos.length ? `<p>${esc(txtConta(c.cfg, 'exchange_text'))}</p><p class="muted">Devolução por arrependimento: até 7 dias corridos do recebimento. Defeito: até 90 dias. Veja <a href="/trocas-e-devolucoes">as condições</a>.</p>` +
        (passou ? `<div class="notice">Este pedido foi entregue em ${esc(dia(entregueEm))}, há mais de 7 dias. Você ainda pode enviar a solicitação; o atendimento avalia o caso.</div>` : '') + erroHtml(erros) +
        `<form class="conta-form" method="post" action="/minha-conta/trocas" data-conta-form>${selectPedido(pedidos, v.pedido, true)}<fieldset class="conta-opcoes"><legend>O que você precisa?</legend>` +
        ['troca', 'devolucao', 'defeito'].map((t) => `<label class="check"><input type="radio" name="tipo" value="${t}" required${v.tipo === t ? ' checked' : ''}> ${esc(TIPOS_SOLICITACAO[t])}</label>`).join('') + '</fieldset>' +
        `<label>Conte os detalhes<textarea name="detalhes" required minlength="10" maxlength="1000" rows="4" placeholder="Troca: qual numeração recebeu e qual quer. Defeito: o que aconteceu.">${esc(v.detalhes ?? '')}</textarea></label>` +
        '<p class="muted">Não envie o produto antes de receber as instruções.</p><button class="button button--primary button--lg">Enviar solicitação</button></form>'
      : vazio('swap', 'Nenhum pedido pago', 'A troca ou devolução é pedida a partir de um pedido pago com este e-mail.')) + '</section>' });
};

export const telaAtendimento = (c, { pedidos, lista, v = {}, erros, aviso }) => moldura(c, { titulo: 'Atendimento', corpo: avisoHtml(aviso) + `<section class="conta-bloco"><h2>Fale com a loja</h2>${canais(v.pedido)}</section>` +
  (moduloVisivel(c.cfg, c.area, 'atendimento') ? `<section class="conta-bloco"><h2>Enviar mensagem</h2><p>${esc(txtConta(c.cfg, 'help_text'))}</p>${erroHtml(erros)}<form class="conta-form" method="post" action="/minha-conta/atendimento" data-conta-form>${pedidos.length ? selectPedido(pedidos, v.pedido, false) : ''}` +
    `<label>Como podemos ajudar?<textarea name="detalhes" required minlength="10" maxlength="1000" rows="4">${esc(v.detalhes ?? '')}</textarea></label><button class="button button--primary button--lg">Enviar mensagem</button></form></section>` : '') +
  (lista.length ? `<section class="conta-bloco"><h2>Suas mensagens</h2>${listaSolicitacoes(lista)}</section>` : '') });

// ---------------------------------------------------------------- configurações
export const TEXTO_OFERTAS = 'Quero receber ofertas e novidades da SportsChuteiras por e-mail. Posso cancelar quando quiser.';
export const telaConfiguracoes = (c, { perfil, dados, cpf, ofertas, erros, aviso }) => moldura(c, { titulo: 'Configurações', corpo: avisoHtml(aviso) + erroHtml(erros) +
  (c.area ? `<section class="conta-bloco"><h2>Seus dados</h2><form class="conta-dados" method="post" action="/minha-conta/perfil" data-conta-form>${campo('nome', 'Nome', perfil?.nome ?? c.nome, 'required maxlength="120" autocomplete="name"')}${campo('telefone', 'Celular com DDD (opcional)', perfil?.telefone, 'type="tel" maxlength="20" autocomplete="tel-national" inputmode="tel"')}` +
      `<label class="wide">E-mail da conta<input value="${esc(c.email)}" disabled></label><p class="muted wide">Para usar outro e-mail, saia e entre com ele. ${cpf ? `CPF da última compra: <span class="conta-cpf">${esc(cpf)}</span>. ` : ''}O CPF não fica salvo na conta e é pedido em cada compra.</p><div class="wide"><button class="button button--primary">Salvar dados</button></div></form></section>`
    : `<section class="conta-bloco" id="dados"><h2>Dados de entrega</h2><p class="muted">${dados && !dados.salvo ? 'Estes são os dados da sua última compra paga. Salve para confirmar ou altere. ' : ''}Eles aparecem preenchidos na próxima compra, e você confere antes de pagar.</p>` +
      `<form class="conta-dados" method="post" action="/minha-conta/dados" data-conta-form><label class="wide">E-mail da conta<input value="${esc(c.email)}" disabled></label>${camposEndereco(dados)}<p class="muted wide">${cpf ? `CPF da última compra: <span class="conta-cpf">${esc(cpf)}</span>. ` : ''}O CPF não fica salvo na conta e é pedido em cada compra.</p><div class="wide"><button class="button button--primary">Salvar dados</button></div></form>` +
      (dados?.salvo ? '<form method="post" action="/minha-conta/dados/apagar" data-conta-form><button class="link-button">Apagar os dados salvos na conta</button></form>' : '') + '</section>') +
  (c.area && ofertas ? `<section class="conta-bloco"><h2>Ofertas por e-mail</h2>${ofertas.bloqueado ? '<p>Você pediu para não receber nossos e-mails de ofertas. Para voltar a receber, fale com o atendimento.</p>'
    : `<form class="conta-form" method="post" action="/minha-conta/ofertas" data-conta-form><label class="check"><input type="checkbox" name="ofertas" value="1"${ofertas.ligado ? ' checked' : ''}> ${esc(TEXTO_OFERTAS)}</label><p class="muted">É opcional e não muda a sua conta nem os avisos dos seus pedidos.</p><button class="button button--ghost">Salvar preferência</button></form>`}</section>` : '') +
  '<section class="conta-bloco"><h2>Acesso</h2><p>Este aparelho fica conectado por até 30 dias.</p><form class="conta-canais" method="post" action="/minha-conta/sair"><button class="button button--ghost">Sair</button><button class="button button--ghost" name="todos" value="1">Sair de todos os aparelhos</button></form></section>' +
  (c.area ? `<section class="conta-bloco"><h2>Excluir conta</h2><p>Apaga seus dados, endereços e favoritos salvos na conta. Pedidos e solicitações continuam guardados pelo prazo exigido em lei.</p><form class="conta-form" method="post" action="/minha-conta/excluir" data-conta-form><label class="check"><input type="checkbox" name="confirmo" value="1" required> Entendo que isso não pode ser desfeito</label><button class="button conta-perigo-botao">Excluir minha conta</button></form></section>` : '') });

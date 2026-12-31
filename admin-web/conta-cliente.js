// O que o cliente faz em /minha-conta, visto pelo painel (sc_conta_clientes, migração 080): conta, solicitações, linha do tempo,
// cadastros ainda sem compra e a resposta de uma solicitação. Sem a migração, as funções devolvem null e as telas ficam como antes.
import { esc, icon, badge, badgePedido, dataHora, relativo, painelLateral, empty, carregando, skeleton, campo, tabelaViva, paginacao, num } from './ui.js';

const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_conta_clientes', { acao, dados });
export const TIPO_SOLICITACAO = { troca: 'Troca', devolucao: 'Devolução', defeito: 'Produto com defeito', ajuda: 'Ajuda' };
const ESTADO = { Aberto: 'warning', 'Em atendimento': 'info', 'Concluído': 'success' };
const cartao = (icone, titulo, corpo) => `<section class="card"><div class="card-head"><h3>${icon(icone, 18)} ${titulo}</h3></div><div class="card-body">${corpo}</div></section>`;

/** Conta, solicitações e histórico de um cliente, para o painel lateral de Clientes ('' sem a migração 080 ou sem permissão). */
export async function contaDoCliente(ctx, id) {
  const r = await call(ctx, 'cliente', { id }).catch(() => null);
  if (!r) return '';
  const linha = (t) => (t.tipo === 'cadastro' ? 'Criou a conta na loja' : t.tipo === 'solicitacao' ? `Solicitação: ${esc(TIPO_SOLICITACAO[t.valor] ?? t.valor)}` : badgePedido(t.valor));
  return cartao('users', 'Conta na loja', r.conta ? `<dl class="dl"><dt>Criada em</dt><dd>${esc(dataHora(r.conta.criada_em))}</dd><dt>Último acesso</dt><dd>${esc(dataHora(r.conta.ultimo_acesso_em))}</dd>` +
      `<dt>Endereços salvos</dt><dd>${esc(num(r.conta.enderecos))}</dd><dt>Favoritos</dt><dd>${esc(num(r.conta.favoritos))}</dd></dl>` : '<p class="muted">Este cliente ainda não entrou na conta.</p>') +
    cartao('chat', `Solicitações (${r.solicitacoes.length})`, r.solicitacoes.length ? '<div class="items">' + r.solicitacoes.map((s) => `<div class="item"><div><b>#${esc(s.chamado)} · ${esc(TIPO_SOLICITACAO[s.tipo] ?? s.tipo)}</b> ${badge(s.estado, ESTADO[s.estado] || 'neutral')}` +
      `<small>${esc(dataHora(s.criado))}${s.pedido ? ' · pedido #' + esc(s.pedido) : ''}</small><small>${esc(s.detalhes)}</small></div><div><button type="button" class="btn btn--ghost btn--sm" data-solicitacao="${esc(s.chamado)}">Abrir</button></div></div>`).join('') + '</div>' : '<p class="muted">Nenhuma solicitação pela conta.</p>') +
    cartao('clock', 'Histórico', r.historico.length ? '<div class="items">' + r.historico.map((t) => `<div class="item"><div>${linha(t)}<small>${esc(dataHora(t.em))}${t.pedido ? ' · pedido #' + esc(t.pedido) : ''}</small></div></div>`).join('') + '</div>' : '<p class="muted">Sem movimentações.</p>');
}

/** Liga os botões "Abrir" das solicitações dentro de um elemento. */
export function ligarSolicitacoes(raiz, ctx, aoResponder) {
  for (const b of raiz.querySelectorAll('[data-solicitacao]')) b.onclick = () => abrirSolicitacao(ctx, b.dataset.solicitacao, aoResponder);
}

/** Quais chamados da lista vieram da conta do cliente (Set de ids em texto; vazio sem a migração). */
export const chamadosDaConta = async (ctx, ids) => new Set(((await call(ctx, 'solicitacoes', { chamados: ids.map(String) }).catch(() => [])) || []).map(String));

export async function abrirSolicitacao(ctx, chamado, aoResponder = () => {}) {
  const d = painelLateral({ titulo: 'Solicitação #' + chamado, largura: 'md' });
  d.corpo.innerHTML = skeleton('detalhe');
  let s;
  try { s = await call(ctx, 'solicitacao', { chamado: String(chamado) }); } catch (e) { d.corpo.innerHTML = empty({ icone: 'alert', titulo: 'Não foi possível abrir', texto: esc(e.message) }); return; }
  const pintar = () => {
    d.corpo.innerHTML = cartao('chat', esc(TIPO_SOLICITACAO[s.tipo] ?? s.tipo), `<p>${badge(s.estado, ESTADO[s.estado] || 'neutral')} <small class="muted">${esc(dataHora(s.criado))}</small></p><p>${esc(s.detalhes).replace(/\n/g, '<br>')}</p>` +
        `<dl class="dl"><dt>Cliente</dt><dd>${esc(s.nome || '—')}</dd><dt>E-mail</dt><dd><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></dd><dt>Telefone</dt><dd>${esc(s.telefone || '—')}</dd>` +
        `<dt>Pedido</dt><dd>${s.pedido ? '#' + esc(s.pedido) + ' ' + badgePedido(s.pedido_situacao) : 'Sem pedido'}</dd></dl>`) +
      cartao('text', 'Resposta ao cliente', '<form class="form">' + campo('Mensagem', `<textarea name="resposta" rows="5" maxlength="1000" required>${esc(s.resposta || '')}</textarea>`,
        'O cliente lê em Minha conta. Nenhum e-mail é enviado. Uma resposta nova substitui a anterior.') +
        (s.respondido_em ? `<p class="muted"><small>Respondida em ${esc(dataHora(s.respondido_em))}.</small></p>` : '') + `<button class="btn btn--primary">${icon('check', 16)} ${s.resposta ? 'Atualizar resposta' : 'Responder'}</button></form>`);
    const f = d.corpo.querySelector('form');
    f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
      try { s = await call(ctx, 'responder', { chamado: String(chamado), resposta: f.resposta.value }); ctx.aviso('Resposta publicada na conta do cliente.'); pintar(); aoResponder(); } catch (err) { ctx.falha(err); }
    }); };
  };
  pintar();
}

/** Clientes → "Cadastros sem compra": quem criou a conta e ainda não comprou (e-mail mascarado). */
export async function cadastrosSemCompra(ctx) {
  const d = painelLateral({ titulo: 'Cadastros sem compra', subtitulo: 'Criaram a conta e ainda não compraram. Só entram em ofertas se marcaram essa opção.', largura: 'md' });
  let pagina = 0;
  const abrir = async () => {
    d.corpo.innerHTML = skeleton('tabela');
    let dados;
    try { dados = await call(ctx, 'cadastros', { pagina }); } catch (e) {
      d.corpo.innerHTML = empty({ icone: 'alert', titulo: 'Não foi possível carregar', texto: /sc_conta_clientes/.test(e.message) ? 'Rode a migração 080_area_cliente.sql no Supabase.' : esc(e.message) }); return;
    }
    d.corpo.innerHTML = '<section class="card"><div data-tabela></div>' + paginacao(pagina, dados.length) + '</section>';
    tabelaViva(d.corpo.querySelector('[data-tabela]'), [
      { chave: 'nome', titulo: 'Cliente', classe: 'cell-first', html: (r) => `<b>${esc(r.nome || 'Sem nome')}</b><br><small>${esc(r.email)}</small>` },
      { chave: 'criado', titulo: 'Cadastro', valor: (r) => Date.parse(r.criado), html: (r) => esc(relativo(r.criado)) },
      { chave: 'favoritos', titulo: 'Favoritos', classe: 'num', valor: (r) => Number(r.favoritos), html: (r) => esc(num(r.favoritos)) },
    ], dados, { vazio: 'Nenhum cadastro sem compra.' });
    for (const b of d.corpo.querySelectorAll('[data-page]')) b.onclick = () => { pagina = Math.max(0, pagina + Number(b.dataset.page)); abrir(); };
  };
  await abrir();
}

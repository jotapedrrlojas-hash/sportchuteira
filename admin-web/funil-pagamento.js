// Diagnóstico de pagamento (migração 066) dentro de Funil e conversão: a turma de pedidos criados no período,
// até onde cada um chegou e por que não foi pago. As contagens abrem a lista para quem já vê dados de clientes.
import { esc, icon, num, badge, empty, skeleton } from './ui.js';
import { etapasPedidos } from './relatorios-calc.mjs';
import { PESSOAIS, tabelaNaoPagos } from './relatorios-extra.js';

const pct = (v) => (v == null ? '—' : (v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
// [chave, título, explicação, cor, pode chamar para pagar]
const SITUACOES = [
  ['pix_aberto', 'Pix gerado em aberto', 'ainda dentro do prazo', 'warning', true],
  ['pix_vencido', 'Pix vencido', 'o prazo da cobrança acabou', 'neutral', true],
  ['cartao_recusado', 'Cartão recusado', 'a última tentativa foi recusada', 'danger', true],
  ['sem_tentativa', 'Sem tentativa registrada', 'nenhum Pix ou cartão aberto', 'neutral', true],
  ['nao_identificado', 'Não identificado', 'sem dado confiável do motivo', 'neutral', false],
];
// Só aparecem quando existem.
const EXTRAS = [
  ['cancelado', 'Cancelados', 'cobrança ou pedido cancelado', 'neutral', false],
  ['estornado', 'Estornados', 'foram aprovados e depois devolvidos', 'danger', false],
];
const falta = (e) => e?.status === 404 || /sc_diagnostico_pagamento|schema cache/i.test(e?.message || '');

export async function diagnosticoPagamento(alvo, { request, role, inicio }) {
  const rpc = (acao, dados) => request('/rest/v1/rpc/sc_diagnostico_pagamento', { acao, dados });
  const topo = '<span class="sc-funnel__eyebrow">02 / Pagamentos</span><h3>Do pedido ao pagamento</h3>';
  alvo.innerHTML = `<section class="panel">${topo}${skeleton('linhas', { linhas: 3 })}</section>`;
  let d;
  try { d = await rpc('resumo', { inicio }); } catch (e) {
    if (!alvo.isConnected) return;
    alvo.innerHTML = `<section class="panel">${topo}${falta(e)
      ? empty({ icone: 'db', titulo: 'Falta rodar a migração 066', texto: 'Rode <span class="mono">db/migrations/066_diagnostico_pagamento.sql</span> no SQL Editor do Supabase (depois da 065). O resto desta tela funciona normalmente.' })
      : empty({ icone: 'alert', titulo: 'Não foi possível carregar o diagnóstico', texto: esc(e.message) })}</section>`;
    return;
  }
  if (!alvo.isConnected) return;  // a pessoa já trocou de período ou de tela
  const etapas = etapasPedidos(d), maior = Math.max(1, ...etapas.map((e) => e.quantidade));
  const podeAbrir = PESSOAIS.includes(role);
  const situacoes = [...SITUACOES, ...EXTRAS.filter(([k]) => d.situacoes[k])];
  const cartao = ([k, titulo, dica, tom]) => {
    const n = d.situacoes[k], abre = podeAbrir && n > 0;
    return `<${abre ? `button type="button" data-situacao="${k}" aria-expanded="false" aria-controls="lista-diagnostico"` : 'article'} data-tom="${tom}" class="kpi${abre ? ' kpi--link' : ''}"><span class="kpi-top">${esc(titulo)}</span><strong>${num(n)}</strong><small>${esc(dica)}</small></${abre ? 'button' : 'article'}>`;
  };
  alvo.innerHTML = `<section class="panel">${topo}` +
    '<p>Acompanha os pedidos pela data em que foram criados, no horário de Brasília.</p>' +
    `<ol class="funil">${etapas.map((e, i) => `<li><span class="sc-pay-step">0${i+1}</span><span class="sc-pay-label">${esc(i === 1 ? "Com tentativa de pagamento" : e.etapa)}</span><span class="barra"><i data-w="${Math.round((e.quantidade * 100) / maior)}"></i></span><b>${num(e.quantidade)}</b><small>${i ? esc(pct(e.taxa)) + ' da etapa anterior' : ''}</small></li>`).join('')}</ol>` +
    `<h3 class="mt-3 sc-status-title">Situações de pagamento</h3><div class="kpis kpis--compacto">${situacoes.map(cartao).join('')}</div>` +
    '<p><small>Vale a tentativa mais recente; pagamento aprovado sempre ganha. Recusas de cartão na hora só são gravadas desde esta versão da loja: as mais antigas aparecem em "Não identificado".' +
    (d.manuais ? ` ${num(d.manuais)} pedido(s) registrado(s) à mão pela equipe ficaram de fora.` : '') +
    (podeAbrir ? '' : ' A lista de pedidos é só para perfis que veem dados de clientes.') + '</small></p>' +
    '<div id="lista-diagnostico" role="region" aria-live="polite" aria-label="Pedidos da situação escolhida"></div></section>';
  // Largura via CSSOM (a CSP do painel bloqueia style="" no HTML).
  for (const i of alvo.querySelectorAll('.barra i')) i.style.width = Number(i.dataset.w) + '%';

  const lista = alvo.querySelector('#lista-diagnostico'), botoes = [...alvo.querySelectorAll('[data-situacao]')];
  let aberta = null;
  for (const b of botoes) b.onclick = async () => {
    const k = b.dataset.situacao;
    aberta = aberta === k ? null : k;
    for (const x of botoes) x.setAttribute('aria-expanded', String(x.dataset.situacao === aberta));
    if (!aberta) { lista.innerHTML = ''; return; }
    const [, titulo, , tom, chamar] = situacoes.find(([s]) => s === k);
    lista.innerHTML = skeleton('linhas', { linhas: 3 });
    let html;
    try {
      const r = await rpc('lista', { situacao: k, inicio: d.inicio, fim: d.fim });
      const selo = (a) => badge(EXTRAS.some(([x]) => x === k) ? k : titulo.toLowerCase(), tom) + (a.motivo ? `<br><small class="muted">${esc(a.motivo)}</small>` : '');
      html = `<h3 class="mt-3">${esc(titulo)}</h3>` + (r.lista.length ? tabelaNaoPagos(r.lista, { situacao: selo, chamar }) : '<p>Nenhum pedido nesta situação agora.</p>') +
        (r.lista.length >= 300 ? '<p><small>Os 300 mais recentes.</small></p>' : '') +
        (chamar ? `<p><a href="#/nao-pagos">${icon('cart', 15)} Abrir Pedidos não pagos</a></p>` : '');
    } catch (e) { html = empty({ icone: 'alert', titulo: 'Não foi possível abrir a lista', texto: esc(e.message) }); }
    if (aberta === k && lista.isConnected) lista.innerHTML = html;  // ignora resposta de uma situação já trocada
  };
}

// Leads (migração 031, sc_leads): contatos deixados no formulário "Receba ofertas" da loja, sem login.
// Mostra quantos chegaram, de onde (página e campanha), quantos viraram compra e a lista para contato, com exportação.
import { esc, icon, num, badge, cabecalho, carregando, empty, confirmar, dataHora, relativo, graficoBarras } from './ui.js';
import { exportar } from './relatorios.js';

const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_leads', { acao, dados });
const semMigracao = `<div class="notice notice--warning">${icon('alert', 18)}<div>Rode a migração <span class="mono">031_leads_tiktok_ads.sql</span> no SQL Editor do Supabase para liberar os leads.</div></div>`;
export const SITUACOES = { novo: ['Novo', 'info'], contatado: ['Contatado', 'warning'], cliente: ['Virou cliente', 'success'], descartado: ['Descartado', 'neutral'] };
const ORIGENS = { rodape: 'Rodapé da loja', home: 'Página inicial', produto: 'Página de produto', catalogo: 'Catálogo', popup: 'Pop-up', site: 'Site' };
const pct = (a, b) => (b ? (Math.round((a * 1000) / b) / 10).toLocaleString('pt-BR') + '%' : '—');
const fone = (w) => (w ? '+' + w.replace(/^(\d{2})(\d{2})(\d{4,5})(\d{4})$/, '$1 ($2) $3-$4') : '');
const dia = (d) => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

let periodo = 30, situacao = '', busca = '';

/** Resumo de leads para outras telas (funil, dashboard). Retorna null se a migração não foi aplicada. */
export const resumoLeads = (ctx, dias = 30) => call(ctx, 'resumo', { dias }).catch(() => null);

export async function leads(box, ctx) {
  let d;
  try { d = await call(ctx, 'listar', { dias: periodo, status: situacao, busca }); } catch (err) {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Leads', 'Contatos que pediram para receber ofertas.') + semMigracao;
    return;
  }
  if (!ctx.ativo()) return;
  const lista = d.leads;
  const kpi = (t, v, s, tom = '') => `<article class="kpi${tom ? ' kpi--' + tom : ''}"><span class="kpi-top">${esc(t)}</span><strong>${esc(v)}</strong><small class="muted">${s}</small></article>`;
  const maxOrigem = Math.max(1, ...d.por_origem.map((o) => o.leads));
  const linha = (l) => `<tr>
      <td class="cell-first"><b>${esc(l.nome || 'Sem nome')}</b>${l.cadastros > 1 ? ` <small class="muted" title="Cadastrou-se mais de uma vez">(${num(l.cadastros)}×)</small>` : ''}<br>
        <small class="muted">${l.email ? `<a href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : ''}${l.email && l.whatsapp ? ' · ' : ''}${l.whatsapp ? `<a href="https://wa.me/${esc(l.whatsapp)}" target="_blank" rel="noopener">${esc(fone(l.whatsapp))}</a>` : ''}</small></td>
      <td><span title="${esc(dataHora(l.criado_em))}">${esc(relativo(l.criado_em))}</span><br><small class="muted">${esc(ORIGENS[l.origem] || l.origem)}${l.pagina ? ' · <span class="mono">' + esc(l.pagina.slice(0, 40)) + '</span>' : ''}</small></td>
      <td>${l.utm_campaign ? `<span class="mono">${esc(l.utm_campaign)}</span><br><small class="muted">${esc(l.utm_source || '')}</small>` : '<small class="muted">Direto / orgânico</small>'}</td>
      <td><select class="select select--sm" data-status="${l.id}" aria-label="Situação de ${esc(l.nome || l.email || l.whatsapp)}">${Object.entries(SITUACOES).map(([k, [t]]) => `<option value="${k}"${k === l.status ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
      <td class="acoes">${l.whatsapp ? `<a class="btn btn--secondary btn--sm" href="https://wa.me/${esc(l.whatsapp)}" target="_blank" rel="noopener">${icon('chat', 14)} WhatsApp</a>` : ''}
        ${['superadmin', 'store_admin', 'gerente'].includes(ctx.role) ? `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-excluir="${l.id}" title="Excluir (pedido do titular, LGPD)" aria-label="Excluir lead">${icon('trash', 14)}</button>` : ''}</td></tr>`;

  box.innerHTML = cabecalho('Leads', 'Quem deixou e-mail ou WhatsApp no formulário “Receba ofertas” da loja (sem precisar criar conta). Use para avisar lançamentos, reposições e cupons.',
    `<button type="button" class="btn btn--secondary" data-csv ${lista.length ? '' : 'disabled'}>${icon('download', 16)} Exportar CSV</button>`) +
    `<div class="chips" role="group" aria-label="Período">${[7, 30, 90].map((n) => `<button type="button" class="chip" data-dias="${n}" aria-pressed="${n === periodo}">Últimos ${n} dias</button>`).join('')}</div>` +
    `<section class="kpis mt-2">` +
      kpi('Leads no período', num(d.periodo), `${num(d.hoje)} hoje · ${num(d.total)} no total`, 'green') +
      kpi('Taxa de captação', pct(d.periodo, d.visitantes), `leads ÷ ${num(d.visitantes)} visitante(s)`) +
      kpi('Com WhatsApp', num(d.com_whatsapp), `${num(d.com_email)} com e-mail`) +
      kpi('Vieram de anúncios', num(d.de_campanha), pct(d.de_campanha, d.periodo) + ' dos leads do período') +
      kpi('Viraram compra', num(d.compraram), pct(d.compraram, d.periodo) + ' (mesmo e-mail em pedido pago)', d.compraram ? 'green' : '') +
      kpi('Aguardando contato', num(d.novos), 'situação “Novo”', d.novos ? 'amber' : '') + '</section>' +
    '<div class="grid-3-1 mt-3">' +
    `<section class="card"><div class="card-head"><div><h2>Leads por dia</h2><p>Cadastros novos (horário de Brasília).</p></div></div><div class="card-body">${d.periodo
      ? graficoBarras(d.por_dia.map((p) => ({ rotulo: dia(p.dia), valor: p.leads, dica: dia(p.dia) + ': ' + p.leads + ' lead(s)' })), { formato: (v) => num(v) + ' lead(s)' })
      : empty({ icone: 'users', titulo: 'Nenhum lead no período', texto: 'O formulário fica no rodapé de todas as páginas da loja. Divulgue um cupom para quem se cadastrar.' })}</div></section>` +
    `<section class="card"><div class="card-head"><h2>De onde vieram</h2></div><div class="card-body">${d.por_origem.length
      ? '<ol class="rank">' + d.por_origem.map((o) => `<li><b>${esc(ORIGENS[o.origem] || o.origem)}</b><span class="muted">${num(o.leads)}</span><span class="bar"><i class="w-${Math.max(5, Math.round((o.leads / maxOrigem) * 20) * 5)}"></i></span></li>`).join('') + '</ol>' +
        (d.por_campanha.length ? '<h3 class="mt-2 small">Por campanha</h3><ol class="rank">' + d.por_campanha.slice(0, 8).map((c) => `<li><b class="mono" title="${esc(c.utm_source)}">${esc(c.utm_campaign)}</b><span class="muted">${num(c.leads)}</span></li>`).join('') + '</ol>' : '')
      : empty({ icone: 'chart', titulo: 'Sem dados no período' })}</div></section></div>` +
    `<section class="card mt-3"><div class="card-head"><div><h2>Contatos</h2><p>${num(lista.length)} no período${situacao ? ' com a situação “' + esc(SITUACOES[situacao][0]) + '”' : ''}. Só fale com quem autorizou (todos aqui marcaram o consentimento).</p></div></div>` +
      `<form class="toolbar" data-filtro role="search"><label class="search">${icon('search', 18)}<input type="search" name="busca" maxlength="100" value="${esc(busca)}" placeholder="Buscar nome, e-mail, WhatsApp ou campanha" aria-label="Buscar leads"></label>` +
      `<select class="select" name="status" aria-label="Situação"><option value="">Todas as situações</option>${Object.entries(SITUACOES).map(([k, [t]]) => `<option value="${k}"${k === situacao ? ' selected' : ''}>${t}</option>`).join('')}</select>` +
      `<button class="btn btn--primary">${icon('filter', 16)} Filtrar</button>${busca || situacao ? '<button type="button" class="btn btn--ghost" data-limpar>Limpar</button>' : ''}</form>` +
    (lista.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Contato</th><th>Cadastro</th><th>Campanha</th><th>Situação</th><th></th></tr></thead><tbody>${lista.map(linha).join('')}</tbody></table></div>`
      : `<div class="card-body">${empty({ icone: 'users', titulo: busca || situacao ? 'Nenhum lead com esse filtro' : 'Nenhum lead no período' })}</div>`) + '</section>';

  for (const b of box.querySelectorAll('[data-dias]')) b.onclick = () => { periodo = Number(b.dataset.dias); ctx.recarregar(); };
  box.querySelector('[data-filtro]').onsubmit = (e) => { e.preventDefault(); busca = e.target.busca.value.trim(); situacao = e.target.status.value; ctx.recarregar(); };
  box.querySelector('[data-limpar]')?.addEventListener('click', () => { busca = ''; situacao = ''; ctx.recarregar(); });
  for (const s of box.querySelectorAll('[data-status]')) s.onchange = async () => {
    s.disabled = true;
    try { await call(ctx, 'status', { id: Number(s.dataset.status), status: s.value }); ctx.aviso('Situação atualizada.'); } catch (err) { ctx.falha(err); ctx.recarregar(); }
    s.disabled = false;
  };
  for (const b of box.querySelectorAll('[data-excluir]')) b.onclick = async () => {
    if (!(await confirmar({ titulo: 'Excluir este lead?', texto: 'Apaga de vez o contato (use quando a pessoa pedir para sair ou o cadastro for indevido). Não dá para desfazer.', ok: 'Excluir', perigo: true }))) return;
    carregando(b, async () => { try { await call(ctx, 'excluir', { id: Number(b.dataset.excluir) }); ctx.aviso('Lead excluído.'); ctx.recarregar(); } catch (err) { ctx.falha(err); } });
  };
  box.querySelector('[data-csv]').onclick = () => exportar('leads-' + new Date().toISOString().slice(0, 10),
    ['Nome', 'E-mail', 'WhatsApp', 'Situação', 'Cadastro', 'Origem', 'Página', 'utm_source', 'utm_medium', 'utm_campaign', 'Cadastros'],
    lista.map((l) => [l.nome, l.email, l.whatsapp ? '+' + l.whatsapp : '', SITUACOES[l.status]?.[0] || l.status, dataHora(l.criado_em), ORIGENS[l.origem] || l.origem, l.pagina, l.utm_source, l.utm_medium, l.utm_campaign, l.cadastros]));
}

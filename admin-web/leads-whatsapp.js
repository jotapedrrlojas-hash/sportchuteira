// Leads WhatsApp (migração 032, sc_leads_whatsapp): quem deixou o WhatsApp no pop-up "Ganhe 15% OFF" (e nos demais
// formulários). Mostra se o número já tem pedido pago e abre a conversa no WhatsApp com a mensagem pronta.
import { esc, icon, num, badge, cabecalho, empty, dataHora, relativo } from './ui.js';

const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_leads_whatsapp', { acao, dados });
const semMigracao = `<div class="notice notice--warning">${icon('alert', 18)}<div>Rode as migrações <span class="mono">031_leads_tiktok_ads.sql</span> e <span class="mono">032_popup_whatsapp.sql</span> no SQL Editor do Supabase para liberar esta tela.</div></div>`;
export const MENSAGEM = 'Oi! Vi que você se interessou pelas nossas chuteiras 😊 Seu cupom de 15% (BEMVINDO15) já está ativo. Posso te ajudar a escolher o modelo?';
export const linkWhatsapp = (numero) => 'https://wa.me/' + String(numero).replace(/\D/g, '') + '?text=' + encodeURIComponent(MENSAGEM);
const fone = (w) => '+' + w.replace(/^(\d{2})(\d{2})(\d{4,5})(\d{4})$/, '$1 ($2) $3-$4');
const FILTROS = { todos: 'Todos', nao_compraram: 'Não compraram', compraram: 'Já compraram' };

let filtro = 'nao_compraram', busca = '';

export async function leadsWhatsapp(box, ctx) {
  let d;
  try { d = await call(ctx, 'listar', { filtro, busca }); } catch {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Leads WhatsApp', 'Contatos do pop-up de 15% OFF.') + semMigracao;
    return;
  }
  if (!ctx.ativo()) return;
  const origem = (l) => l.utm_campaign
    ? `<span class="mono">${esc(l.utm_campaign)}</span><br><small class="muted">${esc([l.utm_source, l.utm_medium, l.utm_content].filter(Boolean).join(' · '))}${l.ttclid ? ' · TikTok (ttclid)' : ''}</small>`
    : `<small class="muted">${l.ttclid ? 'TikTok (ttclid)' : 'Direto / orgânico'}</small>`;
  const linha = (l) => `<tr>
      <td class="cell-first"><b class="mono">${esc(fone(l.whatsapp))}</b>${l.cadastros > 1 ? ` <small class="muted" title="Enviou mais de uma vez">(${num(l.cadastros)}×)</small>` : ''}</td>
      <td><span title="${esc(dataHora(l.criado_em))}">${esc(relativo(l.criado_em))}</span><br><small class="muted">${l.pagina ? '<span class="mono">' + esc(l.pagina.slice(0, 40)) + '</span>' : ''}${l.origem === 'popup' ? ' · Pop-up' : ''}</small></td>
      <td>${origem(l)}</td>
      <td>${l.comprou ? badge('Comprou', 'success') : badge('Não comprou', 'neutral')}</td>
      <td class="acoes"><a class="btn btn--primary btn--sm" href="${esc(linkWhatsapp(l.whatsapp))}" target="_blank" rel="noopener">${icon('chat', 14)} Chamar no WhatsApp</a></td></tr>`;

  box.innerHTML = cabecalho('Leads WhatsApp', 'Quem deixou o WhatsApp no pop-up “Ganhe 15% OFF” (cupom BEMVINDO15 aplicado automaticamente). Mais recentes primeiro.') +
    `<section class="kpis">` +
      `<article class="kpi kpi--green"><span class="kpi-top">Leads com WhatsApp</span><strong>${num(d.total)}</strong><small class="muted">${num(d.popup)} pelo pop-up</small></article>` +
      `<article class="kpi"><span class="kpi-top">Já compraram</span><strong>${num(d.compraram)}</strong><small class="muted">pedido pago com o mesmo celular</small></article>` +
      `<article class="kpi${d.total - d.compraram ? ' kpi--amber' : ''}"><span class="kpi-top">Não compraram</span><strong>${num(d.total - d.compraram)}</strong><small class="muted">chame no WhatsApp</small></article></section>` +
    `<section class="card mt-3"><div class="card-head"><div><h2>Contatos</h2><p>${num(d.leads.length)} ${filtro === 'todos' ? 'no total' : '— ' + esc(FILTROS[filtro].toLowerCase())}.</p></div></div>` +
    `<form class="toolbar" data-filtro role="search"><div class="chips" role="group" aria-label="Filtro">${Object.entries(FILTROS).map(([k, t]) => `<button type="button" class="chip" data-f="${k}" aria-pressed="${k === filtro}">${t}</button>`).join('')}</div>` +
    `<label class="search">${icon('search', 18)}<input type="search" name="busca" maxlength="20" inputmode="numeric" value="${esc(busca)}" placeholder="Buscar número" aria-label="Buscar número"></label>` +
    `<button class="btn btn--secondary">${icon('filter', 16)} Buscar</button></form>` +
    (d.leads.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>WhatsApp</th><th>Data · página</th><th>Origem (UTM)</th><th>Compra</th><th></th></tr></thead><tbody>${d.leads.map(linha).join('')}</tbody></table></div>`
      : `<div class="card-body">${empty({ icone: 'users', titulo: busca || filtro !== 'todos' ? 'Nenhum contato com esse filtro' : 'Nenhum lead ainda', texto: 'O pop-up aparece na loja depois de 8 segundos ou 60% de rolagem.' })}</div>`) + '</section>';

  for (const b of box.querySelectorAll('[data-f]')) b.onclick = () => { filtro = b.dataset.f; ctx.recarregar(); };
  box.querySelector('[data-filtro]').onsubmit = (e) => { e.preventDefault(); busca = e.target.busca.value.replace(/\D/g, ''); ctx.recarregar(); };
}

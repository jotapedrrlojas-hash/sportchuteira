// Ferramentas de marketing: gerador de link com UTM e estimativa de margem por unidade (cálculo local, nada é salvo).
// O menu do painel fica em rotas.js (grupos e permissões).
import { esc, icon, cabecalho, campo } from './ui.js';

export async function ferramentas(box, ctx) {
  box.innerHTML = cabecalho('Ferramentas', 'Atalhos para o dia a dia. Os cálculos rodam no navegador e nada é gravado.') +
    '<div class="grid-2">' +
    `<section class="card"><div class="card-head"><div><h2>${'Link de campanha (UTM)'}</h2><p>Para medir de onde vêm as visitas e vendas.</p></div></div><form class="card-body form" data-utm>` +
    campo('Página da loja', `<input type="url" name="destino" required value="${esc(ctx.loja)}/">`) +
    '<div class="form-grid">' + campo('Origem', '<input name="origem" required maxlength="100" placeholder="instagram">') + campo('Mídia', '<input name="meio" required maxlength="100" placeholder="social">') + '</div>' +
    campo('Campanha', '<input name="campanha" required maxlength="120" placeholder="black-friday">') +
    `<div class="row"><button class="btn btn--primary">${icon('external', 16)} Gerar link</button></div><output data-out></output></form></section>` +
    `<section class="card"><div class="card-head"><div><h2>Margem por unidade</h2><p>Estimativa rápida antes de definir preço ou desconto.</p></div></div><form class="card-body form" data-margem>` +
    '<div class="form-grid">' + campo('Preço de venda (R$)', '<input name="preco" type="number" min="0.01" step="0.01" required>') + campo('Custo do produto (R$)', '<input name="custo" type="number" min="0" step="0.01" required>') + '</div>' +
    campo('Outras despesas por unidade (R$)', '<input name="despesas" type="number" min="0" step="0.01" required value="0">', 'Frete subsidiado, taxas do gateway, embalagem, anúncios.') +
    `<div class="row"><button class="btn btn--primary">Calcular</button></div><output data-out></output></form></section></div>`;
  const utm = box.querySelector('[data-utm]');
  utm.onsubmit = (e) => {
    e.preventDefault();
    const out = utm.querySelector('[data-out]');
    let url;
    try { url = new URL(utm.destino.value); } catch { out.textContent = 'Informe um endereço válido.'; return; }
    if (url.origin !== new URL(ctx.loja).origin || url.username || url.password) { out.innerHTML = `<div class="notice notice--warning">${icon('alert', 18)}<div>Use uma página desta loja (${esc(ctx.loja)}).</div></div>`; return; }
    for (const [k, v] of [['utm_source', utm.origem.value], ['utm_medium', utm.meio.value], ['utm_campaign', utm.campanha.value]]) url.searchParams.set(k, v.trim());
    out.innerHTML = `<div class="copy-box"><a href="${esc(url.href)}" target="_blank" rel="noopener">${esc(url.href)}</a><button type="button" class="btn btn--secondary btn--sm" data-copiar>Copiar</button></div>`;
    out.querySelector('[data-copiar]').onclick = async () => { try { await navigator.clipboard.writeText(url.href); ctx.aviso('Link copiado.'); } catch { ctx.falha(Error('Não foi possível copiar. Selecione o link manualmente.')); } };
  };
  const m = box.querySelector('[data-margem]');
  m.onsubmit = (e) => {
    e.preventDefault();
    const preco = m.preco.valueAsNumber, resultado = preco - m.custo.valueAsNumber - m.despesas.valueAsNumber, margem = resultado / preco;
    const fmt = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    m.querySelector('[data-out]').innerHTML = `<div class="notice ${resultado > 0 ? 'notice--success' : 'notice--danger'}">${icon(resultado > 0 ? 'check' : 'alert', 18)}<div>Resultado por unidade: <b>${esc(fmt(resultado))}</b> · Margem: <b>${esc(margem.toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }))}</b>${resultado > 0 ? '<br>Desconto máximo sem prejuízo: <b>' + esc((resultado / preco).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 })) + '</b> do preço.' : ''}</div></div>`;
  };
}

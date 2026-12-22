// Tráfego pago (Fase 3, migração 050): campanha › conjunto › anúncio com gasto, ROAS, CPA, lucro e margem,
// vendas aprovadas, pendentes, recusadas e reembolsadas, gastos manuais de outras plataformas, custos e alertas.
// Os números vêm do banco (sc_trafego); o gasto do TikTok é o sincronizado pelo servidor da loja (nada é estimado aqui).
import { esc, icon, badge, brl, num, dataHora, cabecalho, empty, toast, carregando, confirmar } from './ui.js';

const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const menosDias = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const PERIODOS = [['hoje', 'Hoje', 0, 0], ['ontem', 'Ontem', 1, 1], ['7', '7 dias', 6, 0], ['30', '30 dias', 29, 0]];
const PLATAFORMAS = [['tiktok', 'TikTok'], ['meta', 'Meta'], ['google', 'Google'], ['kwai', 'Kwai'], ['influenciador', 'Influenciador'], ['outro', 'Outro']];
const estado = { aba: 'resultados', periodo: '7', inicio: '', fim: '', origem: 'tiktok', conta: '', abertos: new Set() };

const pct = (v) => (Number.isFinite(v) ? (v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—');
const dec = (v) => (Number.isFinite(v) ? v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
const centavos = (texto) => { const v = Number(String(texto ?? '').replace(/\s|R\$/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null; };
const reais = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
const bp = (texto) => { const v = Number(String(texto ?? '').replace(',', '.')); return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null; };
const porcento = (b) => (b == null ? '' : (Number(b) / 100).toString().replace('.', ','));

/** Indicadores de um grupo de linhas (somas e razões). */
function medir(linhas) {
  const s = linhas.reduce((a, l) => {
    for (const k of ['gasto', 'impressoes', 'cliques', 'aprovadas', 'receita', 'lucro_bruto', 'pendentes', 'recusadas', 'reembolsadas']) a[k] += Number(l[k] || 0);
    if (l.plataforma !== 'meta') a.outra = true;
    if (l.plataforma === 'meta') {
      a.meta = true;
      a.compras += Number(l.compras_plataforma || 0);
      if (!l.aprovadas) a.semVinculo = true;
    }
    return a;
  }, { compras: 0, gasto: 0, impressoes: 0, cliques: 0, aprovadas: 0, receita: 0, lucro_bruto: 0, pendentes: 0, recusadas: 0, reembolsadas: 0 });
  if (s.meta && s.outra) s.semVinculo = true;
  const lucro = s.lucro_bruto - s.gasto;
  return { ...s, lucro, roas: s.gasto && !s.semVinculo ? s.receita / s.gasto : NaN, cpa: s.aprovadas && !s.semVinculo ? s.gasto / s.aprovadas : NaN,
    ctr: s.impressoes ? s.cliques / s.impressoes : NaN, cpc: s.cliques ? s.gasto / s.cliques : NaN, cpm: s.impressoes ? (s.gasto * 1000) / s.impressoes : NaN,
    margem: s.receita ? lucro / s.receita : NaN };
}
const tomRoas = (m) => (!Number.isFinite(m.roas) ? '' : m.roas >= 2 ? 'is-bom' : m.roas >= 1 ? 'is-medio' : 'is-ruim');
const mostrarMeta = () => ['meta', 'todas'].includes(estado.origem);
const celulas = (m, moeda = 'BRL') => {
  const dinheiro = v => moeda === 'BRL' ? brl(v) : moeda + ' ' + dec(v / 100);
  if (moeda !== 'BRL') m = { ...m, cpa: NaN, roas: NaN, lucro: NaN, margem: NaN };
  return (mostrarMeta() ? `<td class="num">${num(m.impressoes)}</td><td class="num">${m.meta ? num(m.compras) : '—'}</td>` : '') +
  `<td class="num">${esc(dinheiro(m.gasto))}</td><td class="num">${esc(num(m.cliques))}</td><td class="num">${pct(m.ctr)}</td>` +
  `<td class="num">${Number.isFinite(m.cpc) ? esc(dinheiro(m.cpc)) : '—'}</td><td class="num">${Number.isFinite(m.cpm) ? esc(dinheiro(m.cpm)) : '—'}</td>` +
  `<td class="num">${esc(num(m.aprovadas))}${m.pendentes ? `<small class="muted"> +${m.pendentes} pend.</small>` : ''}</td><td class="num">${esc(brl(m.receita))}</td>` +
  `<td class="num ${tomRoas(m)}"><b>${dec(m.roas)}</b></td><td class="num">${Number.isFinite(m.cpa) ? esc(brl(m.cpa)) : '—'}</td>` +
  `<td class="num ${m.lucro < 0 ? 'is-ruim' : m.lucro > 0 ? 'is-bom' : ''}">${Number.isFinite(m.lucro) ? esc(brl(m.lucro)) : '—'}</td><td class="num">${pct(m.margem)}</td>`;
};
const CABECA = '<tr><th scope="col">Campanha › conjunto › anúncio</th><th class="num">Gasto</th><th class="num">Cliques</th><th class="num">CTR</th><th class="num">CPC</th><th class="num">CPM</th>' +
  '<th class="num">Vendas</th><th class="num">Receita</th><th class="num">ROAS</th><th class="num">CPA</th><th class="num">Lucro</th><th class="num">Margem</th></tr>';

function periodo() {
  const hoje = hojeSP();
  if (estado.periodo === 'custom') return [estado.inicio || menosDias(hoje, 6), estado.fim || hoje];
  const [, , de, ate] = PERIODOS.find((p) => p[0] === estado.periodo);
  return [menosDias(hoje, de), menosDias(hoje, ate)];
}

const listaMeta = async ctx => (await ctx.chamarLoja('/api/meta-ads/contas')).contas;

// Uma requisição por conta para que o tempo de uma não consuma o limite das outras.
async function atualizarMeta(box, ctx, botao) {
  const botoes = [...box.querySelectorAll('[data-meta]')];
  botoes.forEach(b => { b.disabled = true; });
  try {
    const ids = botao.dataset.meta ? [botao.dataset.meta] : await listaMeta(ctx);
    const falhas = [];
    for (const [i, conta] of ids.entries()) {
      botao.textContent = `Atualizando ${i + 1} de ${ids.length}…`;
      try { await ctx.chamarLoja('/api/meta-ads/sincronizar', { conta }); }
      catch (err) { falhas.push(`${conta} · ${err.message}`); }
    }
    const texto = `${ids.length - falhas.length} de ${ids.length} contas Meta atualizadas.`;
    toast(falhas.length ? texto + ' ' + falhas.join(' / ') : texto, falhas.length ? 'error' : 'success');
  } catch (err) { toast(err.message, 'error'); }
  finally { if (ctx.ativo()) await trafego(box, ctx); }
}

function contasMeta(contas, indisponivel) {
  const status = { 1: 'Ativa', 2: 'Desativada', 3: 'Pagamento pendente', 7: 'Em análise', 9: 'Em processamento', 100: 'Em encerramento', 101: 'Encerrada' };
  const filtro = `<select class="select" data-conta aria-label="Conta Meta"><option value="">Todas as contas</option>${contas.map(c =>
    `<option value="${esc(c.conta)}"${estado.conta === c.conta ? ' selected' : ''}>${esc(c.nome || 'Meta')} · ${esc(c.conta)}</option>`).join('')}</select>`;
  return `<section class="card mt-1"><div class="card-head meta-cabecalho"><h3>Contas Meta</h3>${filtro}</div>
    ${indisponivel ? '<p class="notice notice--warning">Lista de contas indisponível. Exibindo histórico salvo.</p>' : ''}
    <div class="meta-contas">${contas.map(c => `<article class="meta-conta${estado.conta === c.conta ? ' selecionada' : ''}">
      <div class="row"><b>${esc(c.nome || 'Conta Meta')}</b>${badge(status[c.status_meta] || (c.status_meta ? 'Status ' + c.status_meta : 'Não verificada'), c.status_meta === 1 ? 'success' : 'neutral')}</div>
      <small class="muted">ID ${esc(c.conta)} · ${esc(c.moeda || '—')} · ${esc(c.fuso || '—')}</small>
      <small>Última sincronização · ${c.ultimo_sucesso ? esc(dataHora(c.ultimo_sucesso)) : '—'}</small>
      ${c.ok === false ? `<small class="is-ruim">Falha em ${esc(dataHora(c.sincronizado_em))} · ${esc(c.mensagem)}</small>` : ''}
      <button type="button" class="btn btn--secondary btn--sm" data-meta="${esc(c.conta)}" ${indisponivel ? 'disabled' : ''}>${icon('refresh', 14)} Atualizar conta</button>
    </article>`).join('')}</div></section>`;
}

function gruposMeta(linhas, cabeca) {
  const grupos = new Map();
  for (const l of linhas) {
    const chave = l.moeda + ' · ' + l.fuso;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(l);
  }
  return [...grupos].map(([nome, itens]) => {
    const moeda = itens[0].moeda;
    const metricas = ls => celulas(medir(ls), moeda);
    return `<section class="card mt-1"><div class="card-head"><h3>${esc(nome)}</h3>
      <small class="muted">Grupo separado · receita da loja em BRL${moeda !== 'BRL' ? ' · sem conversão cambial' : ''}</small></div>
      <div class="table-wrap"><table class="table table--trafego table--meta"><thead>${cabeca}</thead>
      <tbody>${itens.map(l => `<tr><th scope="row">${esc(l.campanha)} (#${esc(l.campanha_id)})<br><small class="muted">Conta ${esc(l.conta)}</small></th>${metricas([l])}</tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Total do grupo</th>${metricas(itens)}</tr></tfoot></table></div></section>`;
  }).join('');
}

export async function trafego(box, ctx) {
  const abas = [['resultados', 'Resultados'], ['gastos', 'Gastos manuais'], ['custos', 'Custos e alertas']];
  const topo = (descr) => cabecalho('Tráfego pago', descr,
    `<button type="button" class="btn btn--secondary" data-meta>${icon('refresh', 16)} ${estado.origem === 'meta' ? 'Atualizar todas' : 'Atualizar Meta'}</button>
    <button type="button" class="btn btn--secondary" data-sync>${icon('refresh', 16)} Atualizar TikTok</button>`) +
    `<div class="tabs" role="tablist">${abas.map(([k, t]) => `<button type="button" role="tab" data-aba="${k}" aria-selected="${estado.aba === k}">${t}</button>`).join('')}</div>`;
  const ligar = () => {
    box.querySelectorAll('[data-aba]').forEach((b) => { b.onclick = () => { estado.aba = b.dataset.aba; trafego(box, ctx); }; });
    box.querySelectorAll('[data-meta]').forEach(b => { b.onclick = () => atualizarMeta(box, ctx, b); });
    box.querySelector('[data-sync]').onclick = (e) => carregando(e.currentTarget, async () => {
      try { const r = await ctx.chamarLoja('/api/tiktok-ads/sincronizar'); toast(r.mensagem || 'Campanhas atualizadas.', 'success'); trafego(box, ctx); }
      catch (err) { toast(err.message, 'error'); }
    });
  };
  try {
    if (estado.aba === 'gastos') await abaGastos(box, ctx, topo);
    else if (estado.aba === 'custos') await abaCustos(box, ctx, topo);
    else await abaResultados(box, ctx, topo);
  } catch (e) {
    if (!ctx.ativo()) return;
    const falta = e?.status === 404 || /migração pendente/.test(e?.message || '');
    box.innerHTML = topo('') + empty({ icone: falta ? 'db' : 'alert', titulo: falta ? 'Falta rodar a migração 050' : 'Não foi possível carregar',
      texto: falta ? 'Rode <span class="mono">db/migrations/050_trafego_pago.sql</span> no SQL Editor do Supabase (depois da 049).' : esc(e.message) });
  }
  if (ctx.ativo()) ligar();
}

/* ------------------------------------------------------------ Resultados */
async function abaResultados(box, ctx, topo) {
  const [inicio, fim] = periodo();
  const origem = estado.origem;
  const ids = mostrarMeta() ? await listaMeta(ctx).catch(() => null) : [];
  if (!ctx.ativo() || origem !== estado.origem) return;
  if (ids && !ids.includes(estado.conta)) estado.conta = '';
  const conta = estado.conta;
  const d = await ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'painel',
    dados: { inicio, fim, origem, conta: origem === 'meta' ? estado.conta : '', contas: ids?.length ? ids : undefined } });
  if (!ctx.ativo() || origem !== estado.origem || conta !== estado.conta) return;
  const titulo = estado.origem === 'meta' ? CABECA.replace('Campanha › conjunto › anúncio', 'Campanha') : CABECA;
  const cabeca = mostrarMeta() ? titulo.replace('</th>', '</th><th class="num">Impressões</th><th class="num">Compras atribuídas pela Meta</th>')
    .replace('>Vendas<', '>Pedidos pagos na loja<') : CABECA;
  const historico = new Map((d.contas_meta || []).map(c => [c.conta, c]));
  const contas = (ids || [...historico.keys()]).map(conta => historico.get(conta) || { conta });
  const parcial = !ids || contas.some(c => (!estado.conta || estado.conta === c.conta) && !c.ok);
  const outros = d.outros_grupos || [];
  const soOutros = origem === 'meta' && outros.length && !d.linhas.length && !d.manuais.length &&
    !d.nao_identificados.length && !d.situacoes.aprovadas;
  const anuncios = medir(d.linhas);
  const comMeta = mostrarMeta() && (estado.origem === 'meta' || anuncios.meta || d.manuais.some(m => m.plataforma === 'meta') || outros.length || d.nao_identificados.some(x => x.origem === 'meta'));
  const vinculado = !parcial && !d.total_incompleto && d.linhas.every(l => l.plataforma === 'meta') && anuncios.aprovadas && !anuncios.semVinculo && !d.gasto_manual;
  const gasto = Number(d.gasto_anuncios) + Number(d.gasto_manual);
  const lucroFinal = Number(d.situacoes.lucro_bruto) - gasto - Number(d.custo_fixo);
  const receita = Number(d.situacoes.aprovadas_valor);
  const sync = d.sincronizacao;

  // Árvore campanha › conjunto › anúncio.
  const campanhas = new Map();
  for (const l of d.linhas) {
    const chave = l.plataforma === 'meta' ? 'meta:' + l.conta + ':' + l.campanha_id : l.campanha_id;
    const c = campanhas.get(chave) ?? { id: chave, nome: l.plataforma === 'meta' ? `${l.campanha} (#${l.campanha_id})` : l.campanha || 'Campanha ' + l.campanha_id, conta: l.conta, status: l.status, linhas: [], conjuntos: new Map() };
    c.linhas.push(l);
    if (l.anuncio_id) {
      const k = l.conjunto_id || '-';
      const g = c.conjuntos.get(k) ?? { id: k, nome: l.conjunto || 'Conjunto ' + k, linhas: [] };
      g.linhas.push(l);
      c.conjuntos.set(k, g);
    }
    campanhas.set(chave, c);
  }
  const ordem = [...campanhas.values()].map((c) => ({ ...c, m: medir(c.linhas) })).sort((a, b) => b.m.gasto - a.m.gasto);
  const linhasHtml = ordem.map((c) => {
    const aberto = estado.abertos.has(c.id);
    let h = `<tr class="tr-campanha"><th scope="row"><button type="button" class="arvore" data-abrir="${esc(c.id)}" aria-expanded="${aberto}"${c.conjuntos.size ? '' : ' disabled'}>` +
      `${c.conjuntos.size ? icon(aberto ? 'down' : 'chevron', 14) : ''}<span>${esc(c.nome)}${c.conta ? `<br><small class="muted">Conta ${esc(c.conta)}</small>` : ''}</span></button>` +
      `${c.status ? ' ' + badge(c.status === 'ENABLE' ? 'ativa' : 'pausada', c.status === 'ENABLE' ? 'success' : 'neutral') : ''}</th>${celulas(c.m)}</tr>`;
    if (aberto) {
      for (const g of c.conjuntos.values()) {
        h += `<tr class="tr-conjunto"><th scope="row"><span class="nivel">${esc(g.nome)}</span></th>${celulas(medir(g.linhas))}</tr>`;
        for (const a of g.linhas) h += `<tr class="tr-anuncio"><th scope="row"><span class="nivel nivel--2">${esc(a.anuncio || 'Anúncio ' + a.anuncio_id)}</span></th>${celulas(medir([a]))}</tr>`;
      }
    }
    return h;
  }).join('');

  const kpi = (t, v, nota = '', tom = '') => `<article class="kpi${tom ? ' kpi--' + tom : ''}"><span class="kpi-top">${esc(t)}</span><strong>${v}</strong>${nota ? `<small>${nota}</small>` : ''}</article>`;
  box.innerHTML = topo(estado.origem === 'meta' ? 'Gastos e compras informados pela Meta. Os pedidos da loja são vinculados pelo ID da campanha.' : 'Quanto cada campanha, conjunto e anúncio gastou e vendeu (último clique, janela de ' + d.janela_dias + ' dias), com o lucro depois de custos, taxas e anúncios.') +
    `<div class="row filtros-trafego"><div class="segmented" role="group" aria-label="Período">${PERIODOS.map(([k, t]) => `<button type="button" data-per="${k}" aria-pressed="${estado.periodo === k}">${t}</button>`).join('')}` +
    `<button type="button" data-per="custom" aria-pressed="${estado.periodo === 'custom'}" aria-label="Período personalizado">${icon('calendar', 15)}</button></div>` +
    `<select class="select" data-origem aria-label="Origem das vendas">${[['tiktok', 'TikTok'], ['meta', 'Meta'], ['todas', 'Todas as origens'], ...d.origens.filter((o) => !['tiktok', 'meta'].includes(o)).map((o) => [o, o])].map(([v, t]) => `<option value="${esc(v)}"${estado.origem === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>` +
    `<form class="period mt-1" data-custom${estado.periodo === 'custom' ? '' : ' hidden'}><label class="field"><span class="field-label">De</span><input type="date" name="inicio" required value="${esc(inicio)}"></label>` +
    `<label class="field"><span class="field-label">Até</span><input type="date" name="fim" required value="${esc(fim)}"></label><button class="btn btn--primary">Aplicar</button></form>` +
    (origem === 'meta' ? contasMeta(contas, !ids) : '') +
    (parcial && mostrarMeta() ? '<div class="notice notice--warning">Sincronização incompleta. Os valores incluem o último resultado disponível de cada conta.</div>' : '') +
    (d.total_incompleto ? `<div class="notice notice--warning"><strong>Total incompleto · ${brl(d.gasto_revisao)} em revisão</strong> · Confira os IDs em Gastos manuais. O subtotal não inclui esses valores.</div>` : '') +
    (d.gasto_duplicado ? `<p class="muted">Meta · ${brl(d.gasto_duplicado)} em lançamentos manuais já cobertos pela importação da mesma conta, campanha e dia.</p>` : '') +
    (d.revisar || []).map(g => `<div class="notice notice--warning">Revisar lançamento #${esc(g.id)} da Meta de ${esc(g.dia)} · ${esc(g.campanha)} · ${brl(g.valor_cents)} fora do total por possível duplicidade.</div>`).join('') +

    (estado.origem === 'meta' ? '' : sync ? `<p class="muted mt-1"><small>${sync.ok ? 'TikTok atualizado' : 'Última tentativa com erro'} em ${esc(dataHora(sync.sincronizado_em))}${sync.mensagem ? ' · ' + esc(sync.mensagem) : ''}</small></p>`
      : `<div class="notice notice--info">${icon('info', 18)}<div>O TikTok ainda não foi sincronizado. Com <span class="mono">TIKTOK_ADS_ACCESS_TOKEN</span> e <span class="mono">TIKTOK_ADS_ADVERTISER_ID</span> na Vercel, toque em “Atualizar TikTok”. Sem eles, lance o gasto em “Gastos manuais”.</div></div>`) +
    (d.situacoes.custo_incompleto ? `<div class="notice notice--warning">${icon('alert', 18)}<div>${d.situacoes.custo_incompleto} venda(s) aprovada(s) sem custo de produto cadastrado: o lucro aparece maior do que é. Cadastre em <b>Custos e alertas</b>.</div></div>` : '') +
    (soOutros ? '' : (comMeta ? '<h3 class="mt-1">BRL · America/Sao_Paulo</h3>' : '') +
    '<div class="kpis kpis--compacto mt-1">' +
      kpi(d.total_incompleto || parcial ? 'Investimento parcial' : 'Investimento', esc(brl(gasto)), d.gasto_manual ? `inclui ${esc(brl(d.gasto_manual))} lançados à mão` : 'gasto nos anúncios') +
      kpi('Receita aprovada', esc(brl(receita)), `${num(d.situacoes.aprovadas)} venda(s)`, 'green') +
      kpi('ROAS', dec(comMeta ? (vinculado ? anuncios.roas : NaN) : gasto ? receita / gasto : NaN), comMeta ? 'requer vínculo por ID' : 'receita ÷ investimento') +
      kpi('CPA', comMeta ? (vinculado ? brl(anuncios.cpa) : '—') : d.situacoes.aprovadas ? esc(brl(gasto / d.situacoes.aprovadas)) : '—', 'investimento por venda aprovada') +
      kpi(d.total_incompleto || parcial ? 'Lucro parcial' : 'Lucro', esc(brl(lucroFinal)), (d.custo_fixo ? `já descontados ${esc(brl(d.custo_fixo))} de custos fixos · ` : '') + 'margem ' + pct(receita ? lucroFinal / receita : NaN), lucroFinal < 0 ? 'red' : 'green') +
    '</div>' +
    `<div class="row chips-situacao mt-1">${[['aprovadas', 'Aprovadas', 'success'], ['pendentes', 'Pendentes', 'warning'], ['recusadas', 'Recusadas', 'danger'], ['reembolsadas', 'Reembolsadas', 'neutral']]
      .map(([k, t, tom]) => badge(`${t}: ${num(d.situacoes[k])} · ${brl(d.situacoes[k + '_valor'])}`, tom)).join(' ')}</div>` +
    (comMeta ? '<p class="muted mt-1">Pedidos pagos por campanha exigem vínculo por ID. Cliques da Meta incluem todos os cliques.</p>' : '') +
    `<section class="card mt-1"><div class="card-body p-0">${ordem.length ? `<div class="table-wrap"><table class="table table--trafego${mostrarMeta() ? ' table--meta' : ''}"><thead>${cabeca}</thead><tbody>${linhasHtml}</tbody>` +
      `<tfoot><tr><th scope="row">Total dos anúncios</th>${celulas(medir(d.linhas))}</tr></tfoot></table></div>`
      : empty({ icone: 'chart', titulo: outros.length ? 'Nenhum anúncio em BRL no fuso da loja' : 'Nenhum gasto de anúncio no período', texto: estado.origem === 'tiktok' ? 'Sincronize o TikTok ou escolha outro período.' : '' })}</div></section>`) +
    (outros.length ? gruposMeta(outros, cabeca) : '') +
    (d.manuais.length ? `<section class="card mt-1"><div class="card-head"><h3>Outras plataformas (gasto manual)</h3></div><div class="card-body p-0"><div class="table-wrap"><table class="table table--trafego${mostrarMeta() ? ' table--meta' : ''}"><thead>${cabeca.replace(/Campanha( › conjunto › anúncio)?/, 'Plataforma · campanha')}</thead><tbody>` +
      d.manuais.map((m) => `<tr><th scope="row">${esc(m.plataforma)} · <span class="mono">${esc(m.campanha)}</span></th>${celulas(medir([m]))}</tr>`).join('') + '</tbody></table></div></div></section>' : '') +
    (d.nao_identificados.length ? `<section class="card mt-1"><div class="card-head"><h3>Vendas sem anúncio identificado</h3></div><div class="card-body">` +
      '<p class="muted"><small>Pedidos com UTM que não bateram com nenhum anúncio sincronizado nem com gasto manual. Use o link gerado em Marketing → Campanhas (ele leva o ID do anúncio) ou lance o gasto da campanha.</small></p><ul class="list-plain">' +
      d.nao_identificados.map((x) => `<li><b>${esc(x.origem)}</b> · <span class="mono">${esc(x.campanha)}</span> — ${num(x.aprovadas)} venda(s), ${esc(brl(x.receita))}</li>`).join('') + '</ul></div></section>' : '') +
    `<p class="muted mt-1"><small>Lucro = receita aprovada − custo dos produtos − taxa do gateway − imposto − envio − anúncios. ROAS colorido: verde a partir de 2,00; amarelo entre 1,00 e 2,00; vermelho abaixo de 1,00 (prejuízo antes dos custos).</small></p>`;

  box.querySelectorAll('[data-per]').forEach((b) => { b.onclick = () => {
    if (b.dataset.per === 'custom') { box.querySelector('[data-custom]').hidden = false; return; }
    estado.periodo = b.dataset.per; trafego(box, ctx);
  }; });
  box.querySelector('[data-custom]').onsubmit = (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    if (f.inicio.value > f.fim.value) return toast('A data inicial precisa ser antes da final.', 'error');
    Object.assign(estado, { periodo: 'custom', inicio: f.inicio.value, fim: f.fim.value });
    trafego(box, ctx);
  };
  const seletor = box.querySelector('[data-conta]');
  if (seletor) seletor.onchange = () => { estado.conta = seletor.value; trafego(box, ctx); };
  box.querySelector('[data-origem]').onchange = (e) => { estado.conta = ''; estado.origem = e.target.value; trafego(box, ctx); };
  box.querySelectorAll('[data-abrir]').forEach((b) => { b.onclick = () => {
    const id = b.dataset.abrir;
    if (estado.abertos.has(id)) estado.abertos.delete(id); else estado.abertos.add(id);
    trafego(box, ctx);
  }; });
}

/* ------------------------------------------------------------ Gastos manuais */
async function abaGastos(box, ctx, topo) {
  const hoje = hojeSP();
  const [lista, painel] = await Promise.all([
    ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'gastos', dados: { inicio: menosDias(hoje, 60), fim: hoje } }),
    ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'painel', dados: { inicio: hoje, fim: hoje, origem: 'todas' } }),
  ]);
  if (!ctx.ativo()) return;
  const editor = painel.editor;
  box.innerHTML = topo('Para conciliar gastos da Meta, informe os IDs numéricos da conta e da campanha. Sem esses dados, uma possível sobreposição fica em revisão.') +
    (editor ? `<section class="card mt-1"><div class="card-head"><h3>${icon('plus', 18)} Lançar gasto</h3></div><div class="card-body"><form class="form grid-form" data-gasto novalidate>
      <label class="field"><span class="field-label">Plataforma</span><select class="select" name="plataforma">${PLATAFORMAS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
      <label class="field"><span class="field-label">Campanha (identificador do link)</span><input class="input" name="campanha" required maxlength="100" placeholder="ex.: black-friday" list="campanhas-utm" autocapitalize="off"></label>
      <label class="field" data-meta-id hidden><span class="field-label">ID da conta Meta (opcional)</span><input class="input" name="meta_conta_id" inputmode="numeric" maxlength="30"></label>
      <label class="field" data-meta-id hidden><span class="field-label">ID da campanha Meta (opcional)</span><input class="input" name="meta_campanha_id" inputmode="numeric" maxlength="30"></label>
      <label class="field"><span class="field-label">Dia</span><input class="input" type="date" name="dia" required max="${hoje}" value="${hoje}"></label>
      <label class="field"><span class="field-label">Valor (R$)</span><input class="input" name="valor" required inputmode="decimal" placeholder="150,00"></label>
      <label class="field"><span class="field-label">Observação (opcional)</span><input class="input" name="descricao" maxlength="200"></label>
      <div class="row"><button class="btn btn--primary">${icon('check', 16)} Lançar</button></div>
      <datalist id="campanhas-utm">${[...new Set(painel.nao_identificados.map((x) => x.campanha))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></form></div></section>` : '') +
    `<section class="card mt-1"><div class="card-head"><h3>Últimos 60 dias</h3></div><div class="card-body">` +
      (lista.length ? '<ul class="list-plain">' + lista.map((g) => `<li class="row"><span><b>${esc(brl(g.valor_cents))}</b> · ${esc(g.plataforma)} · <span class="mono">${esc(g.campanha)}</span><br>` +
        `<small class="muted">#${esc(g.id)} · ${g.meta_conta_id ? 'Conta ' + esc(g.meta_conta_id) + ' · ' : ''}${g.meta_campanha_id ? 'Campanha ' + esc(g.meta_campanha_id) + ' · ' : ''}${esc(g.dia.split('-').reverse().join('/'))}${g.descricao ? ' · ' + esc(g.descricao) : ''}</small></span>` +
        (editor ? `<button type="button" class="btn btn--ghost btn--sm" data-apagar="${esc(g.id)}" aria-label="Apagar gasto">${icon('trash', 15)}</button>` : '') + '</li>').join('') + '</ul>'
        : '<p class="muted">Nenhum gasto lançado.</p>') + '</div></section>';
  const f = box.querySelector('[data-gasto]');
  if (f) f.plataforma.onchange = () => {
    f.querySelectorAll('[data-meta-id]').forEach(label => { label.hidden = f.plataforma.value !== 'meta'; });
  };
  if (f) f.onsubmit = (e) => {
    e.preventDefault();
    const ids = f.plataforma.value === 'meta' ? {
      meta_conta_id: f.meta_conta_id.value.trim(), meta_campanha_id: f.meta_campanha_id.value.trim()
    } : {};
    if (Object.values(ids).some(id => id && !/^\d{1,30}$/.test(id))) return toast('Informe apenas números nos IDs da Meta.', 'error');
    const valor = centavos(f.valor.value);
    if (!valor) return toast('Digite o valor gasto (ex.: 150,00).', 'error');
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(f.campanha.value.trim())) return toast('Use o identificador da campanha do link (letras, números e hífen).', 'error');
    carregando(f.querySelector('button'), async () => {
      try {
        await ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'salvar_gasto', dados: { ...ids, plataforma: f.plataforma.value, campanha: f.campanha.value, dia: f.dia.value, valor_cents: valor, descricao: f.descricao.value } });
        toast('Gasto lançado.', 'success'); trafego(box, ctx);
      } catch (err) { toast(err.message, 'error'); }
    });
  };
  box.querySelectorAll('[data-apagar]').forEach((b) => { b.onclick = async () => {
    if (!(await confirmar({ titulo: 'Apagar este gasto?', ok: 'Apagar', perigo: true }))) return;
    try { await ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'apagar_gasto', dados: { id: Number(b.dataset.apagar) } }); toast('Gasto apagado.', 'success'); trafego(box, ctx); }
    catch (err) { toast(err.message, 'error'); }
  }; });
}

/* ------------------------------------------------------------ Custos e alertas */
async function abaCustos(box, ctx, topo) {
  const [cfg, produtos, painel] = await Promise.all([
    ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'config', dados: {} }),
    ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'custos', dados: {} }),
    ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'painel', dados: { inicio: hojeSP(), fim: hojeSP() } }),
  ]);
  if (!ctx.ativo()) return;
  const editor = painel.editor, dis = editor ? '' : ' disabled';
  const campo = (rotulo, nome, valor, ajuda = '', extra = '') => `<label class="field"><span class="field-label">${rotulo}</span><input class="input" name="${nome}" value="${esc(valor)}" inputmode="decimal"${dis}${extra}>${ajuda ? `<small class="muted">${ajuda}</small>` : ''}</label>`;
  const semCusto = produtos.filter((p) => p.sem_custo).length;
  box.innerHTML = topo('Custos usados no cálculo do lucro e limites dos alertas no celular.') +
    `<form class="form" data-config><div class="grid-2">
      <section class="card"><div class="card-head"><h3>${icon('percent', 18)} Taxas, imposto e envio</h3></div><div class="card-body grid-form">
        ${campo('Taxa do Pix (%)', 'taxa_pix', porcento(cfg.taxa_pix_bp), 'Ex.: 0,99')}
        ${campo('Taxa do cartão (%)', 'taxa_cartao', porcento(cfg.taxa_cartao_bp), 'Média com parcelamento. Ex.: 4,99')}
        ${campo('Imposto sobre a venda (%)', 'imposto', porcento(cfg.imposto_bp), 'Ex.: Simples Nacional 6')}
        ${campo('Custo de envio por pedido (R$)', 'frete', reais(cfg.frete_custo_cents), 'Vazio = o frete cobrado do cliente')}
        ${campo('Custo do produto sem cadastro (% do preço)', 'custo_padrao', porcento(cfg.custo_padrao_bp), 'Vazio = conta como zero e avisa')}
        ${campo('Custos fixos por mês (R$)', 'fixo', reais(cfg.custo_fixo_mes_cents), 'Ferramentas, equipe… rateado pelos dias do período')}
        <label class="field"><span class="field-label">Janela de atribuição</span><select class="select" name="janela"${dis}>${[1, 3, 7, 14, 30].map((d) => `<option value="${d}"${cfg.janela_dias === d ? ' selected' : ''}>${d} dia(s) após o clique</option>`).join('')}</select></label>
      </div></section>
      <section class="card"><div class="card-head"><h3>${icon('bell', 18)} Alertas no celular</h3></div><div class="card-body grid-form">
        ${campo('Gasto sem venda (R$)', 'sem_venda', reais(cfg.alerta_gasto_sem_venda_cents), 'Avisa quando uma campanha gasta isso no dia sem vender')}
        ${campo('ROAS mínimo', 'roas', cfg.alerta_roas_min == null ? '' : String(cfg.alerta_roas_min).replace('.', ','), 'Ex.: 1,5')}
        ${campo('CPA máximo (R$)', 'cpa', reais(cfg.alerta_cpa_max_cents), 'Custo por venda acima disso avisa')}
        <p class="muted"><small>Os alertas saem quando o TikTok é atualizado (botão ou todo dia às 6h, sobre o dia anterior), uma vez por campanha e tipo no dia. Ative “Alertas do tráfego pago” em Notificações no celular.</small></p>
      </div></section></div>
      ${editor ? `<div class="row mt-1"><button class="btn btn--primary">${icon('check', 16)} Salvar custos e alertas</button></div>` : ''}</form>` +
    `<section class="card mt-1"><div class="card-head"><h3>${icon('tag', 18)} Custo dos produtos</h3>${semCusto ? badge(semCusto + ' sem custo', 'warning') : badge('todos com custo', 'success')}</div><div class="card-body p-0">` +
      (produtos.length ? `<div class="row p-1"><input class="input" type="search" data-busca placeholder="Buscar produto" aria-label="Buscar produto">` +
        `<label class="check"><input type="checkbox" data-so-sem${semCusto ? ' checked' : ''}> <span>Só sem custo</span></label></div>` +
        `<div class="table-wrap"><table class="table table--trafego${mostrarMeta() ? ' table--meta' : ''}"><thead><tr><th>Produto</th><th class="num">Preço</th><th class="num">Custo (R$)</th><th class="num">Margem bruta</th></tr></thead><tbody>` +
        produtos.map((p) => {
          const custo = p.custo_min === p.custo_max ? p.custo_min : null;
          const margem = custo != null && p.preco_min ? 1 - custo / p.preco_min : NaN;
          return `<tr data-nome="${esc(p.nome.toLowerCase())}" data-sem="${p.sem_custo ? 1 : 0}"><th scope="row">${esc(p.nome)}${p.sem_custo && p.sem_custo < p.variacoes ? ` <small class="muted">(${p.sem_custo} de ${p.variacoes} numerações sem custo)</small>` : ''}</th>` +
            `<td class="num">${esc(brl(p.preco_min))}${p.preco_max !== p.preco_min ? '–' + esc(brl(p.preco_max)) : ''}</td>` +
            `<td class="num"><input class="input input--sm num" data-custo="${esc(p.id)}" value="${custo != null ? reais(custo) : ''}" placeholder="${p.custo_min !== p.custo_max ? 'varia' : '—'}" inputmode="decimal" aria-label="Custo de ${esc(p.nome)}"${dis}></td>` +
            `<td class="num">${pct(margem)}</td></tr>`;
        }).join('') + '</tbody></table></div>' : empty({ icone: 'tag', titulo: 'Nenhum produto ativo.' })) +
      '<p class="muted p-1"><small>O custo vale para todas as numerações do produto. Salva ao sair do campo. Fica registrado na Auditoria.</small></p></div></section>';

  const busca = box.querySelector('[data-busca]'), soSem = box.querySelector('[data-so-sem]');
  const filtrar = () => {
    const t = (busca?.value || '').trim().toLowerCase();
    box.querySelectorAll('tr[data-nome]').forEach((tr) => { tr.hidden = (t && !tr.dataset.nome.includes(t)) || (soSem?.checked && tr.dataset.sem !== '1' && !tr.contains(document.activeElement)); });
  };
  if (busca) { busca.oninput = filtrar; soSem.onchange = filtrar; filtrar(); }
  const f = box.querySelector('[data-config]');
  f.onsubmit = (e) => {
    e.preventDefault();
    const numero = (v) => { const x = Number(String(v).replace(',', '.')); return String(v).trim() === '' ? '' : Number.isFinite(x) ? x : NaN; };
    const roas = numero(f.roas.value);
    const dados = { taxa_pix_bp: bp(f.taxa_pix.value) ?? 0, taxa_cartao_bp: bp(f.taxa_cartao.value) ?? 0, imposto_bp: bp(f.imposto.value) ?? 0,
      frete_custo_cents: f.frete.value.trim() === '' ? '' : centavos(f.frete.value), custo_padrao_bp: f.custo_padrao.value.trim() === '' ? '' : bp(f.custo_padrao.value),
      custo_fixo_mes_cents: centavos(f.fixo.value) ?? 0, janela_dias: Number(f.janela.value),
      alerta_gasto_sem_venda_cents: f.sem_venda.value.trim() === '' ? '' : centavos(f.sem_venda.value),
      alerta_roas_min: roas, alerta_cpa_max_cents: f.cpa.value.trim() === '' ? '' : centavos(f.cpa.value) };
    if (Object.values(dados).some((v) => v === null || Number.isNaN(v))) return toast('Confira os números (use vírgula para os centavos).', 'error');
    if ([dados.taxa_pix_bp, dados.taxa_cartao_bp, dados.imposto_bp].some((v) => v > 5000)) return toast('Taxas e imposto vão até 50%.', 'error');
    carregando(f.querySelector('button'), async () => {
      try { await ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'salvar_config', dados }); toast('Custos e alertas salvos.', 'success'); }
      catch (err) { toast(err.message, 'error'); }
    });
  };
  box.querySelectorAll('[data-custo]').forEach((i) => {
    let antes = i.value;
    i.onchange = async () => {
      const v = i.value.trim() === '' ? '' : centavos(i.value);
      if (v === null) { toast('Custo inválido (ex.: 89,90).', 'error'); i.value = antes; return; }
      try {
        await ctx.request('/rest/v1/rpc/sc_trafego', { acao: 'salvar_custo', dados: { produto: i.dataset.custo, custo_cents: v } });
        antes = i.value = v === '' ? '' : reais(v);
        toast('Custo salvo.', 'success');
      } catch (err) { i.value = antes; toast(err.message, 'error'); }
    };
  });
}

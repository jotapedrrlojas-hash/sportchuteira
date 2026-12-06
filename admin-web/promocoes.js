// Promoções: desconto percentual por período, numa categoria ou em produtos escolhidos (migração 017).
// O banco aplica o preço promocional no início e devolve o preço anterior no fim (sports.sync_promotions).
import { esc, icon, brl, num, badge, cabecalho, tabelaViva, painelLateral, carregando, campo, dataHora, confirmar } from './ui.js';
import { ligarCampoProdutos } from './seletor-produtos.js';

const CATEGORIAS = [['', 'Produtos escolhidos'], ['campo', 'Chuteiras Campo'], ['society', 'Chuteiras Society'], ['futsal', 'Chuteiras Futsal'], ['trava-mista', 'Chuteiras Trava Mista']];
const TOM = { 'Em andamento': 'success', Agendada: 'info' };

export async function promocoes(box, ctx) {
  const call = (acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_promocao', { acao, dados });
  let lista;
  try { lista = await call('listar'); }
  catch (e) { box.innerHTML = cabecalho('Promoções') + `<div class="notice notice--warning">${icon('alert', 18)}<div>Não foi possível abrir as promoções. Se a migração 017 ainda não foi aplicada, aplique-a primeiro. (${esc(e.message)})</div></div>`; return; }
  if (!ctx.ativo()) return;
  const andamento = lista.filter((p) => p.ativa && p.situacao === 'Em andamento');
  box.innerHTML = cabecalho('Promoções', 'Desconto por período: a loja mostra o preço promocional, o percentual real e, se quiser, a contagem regressiva. Produtos com preço promocional menor não são alterados. Ao terminar ou desativar, o preço anterior volta sozinho.',
    `<a class="btn btn--secondary" href="${esc(ctx.loja)}/catalogo?promocao=1" target="_blank" rel="noopener">${icon('external', 16)} Ver ofertas na loja</a><button type="button" class="btn btn--primary" data-nova>${icon('plus', 16)} Nova promoção</button>`) +
    `<section class="kpis">${[['Em andamento', andamento.length, 'percent', 'green'], ['Pedidos pagos (todas)', lista.reduce((s, p) => s + Number(p.resultados?.pedidos || 0), 0), 'bag', ''], ['Receita das promoções', brl(lista.reduce((s, p) => s + Number(p.resultados?.receita_centavos || 0), 0)), 'money', 'green']]
      .map(([t, v, ic, tom]) => `<article class="kpi${tom ? ' kpi--' + tom : ''}"><span class="kpi-top">${t}<span class="kpi-ico">${icon(ic, 18)}</span></span><strong>${esc(typeof v === 'number' ? num(v) : v)}</strong></article>`).join('')}</section>` +
    `<section class="card mt-3"><div data-tabela></div></section><p class="muted mt-2"><small>Resultados: pedidos pagos dentro do período que incluem produtos da promoção.</small></p>`;
  tabelaViva(box.querySelector('[data-tabela]'), [
    { chave: 'nome', titulo: 'Promoção', classe: 'cell-first', html: (p) => `<b>${esc(p.nome)}</b><small class="muted"> · ${esc(p.percentual)}% off</small>` },
    { chave: 'inicio', titulo: 'Período', html: (p) => esc(dataHora(p.inicio)) + '<br><small class="muted">até ' + esc(dataHora(p.fim)) + '</small>' },
    { chave: 'alvo', titulo: 'Alvo', sort: false, html: (p) => (p.categoria ? esc(CATEGORIAS.find((c) => c[0] === p.categoria)?.[1] || p.categoria) : esc((p.produtos || []).length) + ' produto(s)') + `<br><small class="muted">${esc(p.variantes_com_preco)} SKU(s) com preço aplicado</small>` },
    { chave: 'situacao', titulo: 'Situação', html: (p) => badge(p.ativa ? p.situacao : 'Desativada', p.ativa ? TOM[p.situacao] || 'neutral' : 'neutral') },
    { chave: 'res', titulo: 'Resultados', classe: 'num', valor: (p) => Number(p.resultados?.receita_centavos || 0), html: (p) => `<b>${esc(brl(p.resultados?.receita_centavos ?? 0))}</b><br><small class="muted">${esc(p.resultados?.pedidos ?? 0)} pedido(s) · ${esc(p.resultados?.unidades ?? 0)} un.</small>` },
    { chave: 'acao', titulo: '', sort: false, classe: 'actions-col', html: (p) => `<button type="button" class="btn ${p.ativa ? 'btn--secondary' : 'btn--success'} btn--sm" data-id="${esc(p.id)}">${p.ativa ? 'Desativar' : 'Ativar'}</button>` },
  ], lista, { vazio: 'Nenhuma promoção criada.' });
  box.querySelector('[data-tabela] table')?.classList.add('table--cards');
  box.querySelector('[data-tabela]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    const p = lista.find((x) => String(x.id) === b.dataset.id);
    if (p.ativa && !(await confirmar({ titulo: 'Desativar promoção?', texto: 'Os preços voltam ao valor anterior na loja.', ok: 'Desativar', perigo: true }))) return;
    carregando(b, async () => { try { await call(p.ativa ? 'desativar' : 'ativar', { id: p.id }); ctx.aviso('Promoção ' + p.nome + (p.ativa ? ' desativada.' : ' ativada.')); ctx.recarregar(); } catch (err) { ctx.falha(err); } });
  });
  box.querySelector('[data-nova]').onclick = () => {
    const d = painelLateral({ titulo: 'Nova promoção', subtitulo: 'Desconto percentual aplicado automaticamente no período.' });
    d.corpo.innerHTML = '<form class="form">' + campo('Nome (aparece na página do produto)', '<input name="nome" required minlength="3" maxlength="80" placeholder="Semana do society">') +
      campo('Desconto (%)', '<input name="percentual" type="number" min="1" max="90" required>') +
      '<div class="form-grid">' + campo('Começa em', '<input name="inicio" type="datetime-local" required>') + campo('Termina em', '<input name="fim" type="datetime-local" required>') + '</div>' +
      campo('Aplicar em', `<select name="categoria">${CATEGORIAS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>`) +
      '<div class="field" data-campo-produtos><span class="field-label">Produtos da promoção</span><div data-produtos></div><small class="field-help">Use quando não escolher uma categoria.</small></div>' +
      '<label class="check"><input type="checkbox" name="contagem" checked> Mostrar contagem regressiva até o fim</label>' +
      `<div class="drawer-foot"><button type="button" class="btn btn--secondary" data-fechar>Cancelar</button><button class="btn btn--primary">${icon('check', 16)} Criar promoção</button></div></form>`;
    const f = d.corpo.querySelector('form');
    const escolha = ligarCampoProdutos(ctx, d.corpo.querySelector('[data-produtos]'), { titulo: 'Produtos da promoção' });
    const alvo = () => { d.corpo.querySelector('[data-campo-produtos]').hidden = Boolean(f.categoria.value); };
    f.categoria.onchange = alvo; alvo();
    d.proteger(() => Boolean(f.nome.value));
    f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
      const v = Object.fromEntries(new FormData(f));
      if (v.fim <= v.inicio) return ctx.falha(Error('O término precisa ser depois do início.'));
      const produtos = v.categoria ? [] : escolha.slugs();
      if (!v.categoria && !produtos.length) return ctx.falha(Error('Escolha uma categoria ou os produtos da promoção.'));
      try {
        await call('criar', { nome: v.nome, percentual: v.percentual, inicio: new Date(v.inicio).toISOString(), fim: new Date(v.fim).toISOString(), categoria: v.categoria, produtos, contagem: f.contagem.checked });
        d.proteger(null); d.fechar(); ctx.aviso('Promoção ' + v.nome + ' criada.'); ctx.recarregar();
      } catch (err) { ctx.falha(err); }
    }); };
  };
}

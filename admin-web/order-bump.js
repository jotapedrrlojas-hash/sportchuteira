// Configurações → Checkout → "Ofertas adicionais (Order Bump)": cadastro, prévia fiel do card e métricas (migração 082, sc_order_bump).
// O card é o mesmo arquivo da loja (order-bump-card.mjs e .css). Salvar aqui vale na hora: não passa pelo rascunho do checkout.
import { esc, icon, brl, num, badge, campo, carregando, confirmar, dataHora, painelLateral, empty } from './ui.js';
import { orderBumpCard, paraCentavos, precoOferta } from './order-bump-card.mjs';
import { escolherProdutos, ligarCampoProdutos, baseProdutos, resumoProdutos } from './seletor-produtos.js';

const TOM = { Ativa: 'success', Agendada: 'info', Encerrada: 'neutral', Pausada: 'warning' };
const PERIODOS = [['', 'Todo o período'], ['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias']];
const reais = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
const local = (v) => { if (!v) return ''; const d = new Date(v); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const iso = (v) => (v ? new Date(v).toISOString() : '');
const taxa = (o) => (o.visualizacoes ? (o.adicoes / o.visualizacoes * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—');

export async function orderBumpSecao(el, ctx) {
  const call = (acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_order_bump', { acao, dados });
  const foto = (k) => (k ? `<img src="${esc(ctx.imagem(k, 720))}" alt="">` : icon('image', 32));
  let dias = '', lista = [], opcoes = { categorias: [], campanhas: [] };

  const regra = (o) => {
    const nomes = (o.alvos || []).map((a) => (o.escopo === 'category' ? opcoes.categorias.find((c) => c.slug === a)?.nome : o.escopo === 'campaign' ? opcoes.campanhas.find((c) => String(c.id) === a)?.nome : null) ?? a);
    return [o.escopo === 'all' ? 'Qualquer carrinho' : o.escopo === 'products' ? `Com ${nomes.length} produto(s) escolhido(s)` : (o.escopo === 'category' ? 'Categoria: ' : 'Promoção: ') + nomes.join(', '),
      o.qtd_minima > 1 ? `a partir de ${o.qtd_minima} itens` : '', o.minimo ? `compra de ${brl(o.minimo)} ou mais` : ''].filter(Boolean).join(' · ');
  };
  const preco = (o) => (o.modo === 'price' ? 'por ' + brl(o.valor) : o.modo === 'percent' ? o.valor + '% de desconto' : brl(o.valor) + ' de desconto');

  const item = (o) => `<article class="bump-item" data-id="${esc(o.id)}"><div class="bump-item__topo"><span class="thumb">${o.imagem || o.produto_imagem ? `<img src="${esc(ctx.imagem(o.imagem || o.produto_imagem, 240))}" alt="">` : icon('image', 16)}</span>` +
    `<div class="grow"><b>${esc(o.nome)}</b> ${badge(o.situacao, TOM[o.situacao] || 'neutral')}<small>${esc(o.produto_nome)} · ${esc(preco(o))}</small><small>${esc(regra(o))}</small>` +
    `<small>Prioridade ${esc(o.prioridade)} · até ${esc(o.qtd_maxima)} por pedido · ${o.fim ? esc(dataHora(o.inicio)) + ' até ' + esc(dataHora(o.fim)) : 'desde ' + esc(dataHora(o.inicio)) + ', sem término'}</small>` +
    (o.variacoes?.length ? '' : '<small class="text-danger">Sem estoque ou fora da loja: não aparece no carrinho.</small>') + '</div></div>' +
    `<dl class="bump-metricas">${[['Visualizações', num(o.visualizacoes)], ['Adições', num(o.adicoes)], ['Remoções', num(o.remocoes)], ['Adesão', taxa(o)], ['Pedidos pagos', num(o.pedidos_pagos)], ['Receita recebida', brl(o.receita)]]
      .map(([t, v]) => `<div><dt>${t}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` +
    `<div class="row"><button type="button" class="btn btn--secondary btn--sm" data-acao="editar">${icon('edit', 14)} Editar</button><button type="button" class="btn btn--secondary btn--sm" data-acao="${o.ativa ? 'pausar' : 'ativar'}">${o.ativa ? 'Pausar' : 'Ativar'}</button>` +
    `<button type="button" class="btn btn--ghost btn--sm" data-acao="duplicar">${icon('copy', 14)} Duplicar</button><button type="button" class="btn btn--ghost btn--sm" data-acao="excluir">${icon('trash', 14)} Excluir</button></div></article>`;

  const carregar = async () => {
    try { [lista, opcoes] = await Promise.all([call('listar', { dias }), call('opcoes')]); }
    catch (e) {
      const falta = /sc_order_bump|schema cache|PGRST202|does not exist/i.test(e.message + (e.code || ''));
      el.innerHTML = '<div class="card mt-3"><div class="card-head"><div><h2>Ofertas adicionais (Order Bump)</h2></div></div><div class="card-body"><div class="notice notice--warning">' + icon('alert', 18) +
        `<div>${falta ? 'Rode a migração <span class="mono">082_order_bump.sql</span> no Supabase para criar ofertas no carrinho. Até lá, o carrinho continua como está.' : 'Não foi possível abrir as ofertas. ' + esc(e.message)}</div></div></div></div>`;
      return;
    }
    if (!ctx.ativo()) return;
    el.innerHTML = '<div class="card mt-3"><div class="card-head"><div><h2>Ofertas adicionais (Order Bump)</h2><p>Card “Complete seu pedido” no carrinho. Aparece uma oferta por vez, a de maior prioridade. O adicional não conta como segunda chuteira, não libera brinde e não recebe cupom. Mudanças aqui valem na hora.</p></div>' +
      `<button type="button" class="btn btn--primary" data-nova>${icon('plus', 16)} Nova oferta</button></div><div class="card-body form">` +
      `<div class="seg seg--wrap" role="group" aria-label="Período das métricas">${PERIODOS.map(([v, t]) => `<button type="button" class="seg__btn${v === dias ? ' is-active' : ''}" data-dias="${v}">${t}</button>`).join('')}</div>` +
      (lista.length ? `<div class="bump-lista">${lista.map(item).join('')}</div><small class="field-help">Visualizações, adições e remoções contam uma vez por visitante por dia, sem identificar ninguém. Receita recebida soma só pedidos com pagamento confirmado e não estornado.</small>`
        : empty({ icone: 'plus', titulo: 'Nenhuma oferta criada', texto: 'Crie uma oferta com um produto da loja, como o expositor LED para quem está na Promoção dos Craques.' })) + '</div></div>';
  };

  el.onclick = async (e) => {
    const periodo = e.target.closest('[data-dias]');
    if (periodo) { dias = periodo.dataset.dias; return carregar(); }
    if (e.target.closest('[data-nova]')) return editar(null);
    const b = e.target.closest('[data-acao]'); if (!b) return;
    const o = lista.find((x) => String(x.id) === b.closest('[data-id]').dataset.id), acao = b.dataset.acao;
    if (acao === 'editar') return editar(o);
    if (acao === 'excluir' && !(await confirmar({ titulo: `Excluir a oferta “${o.nome}”?`, texto: 'Ela some do carrinho e desta lista. Os pedidos já feitos não mudam.', ok: 'Excluir', perigo: true }))) return;
    carregando(b, async () => {
      try {
        await call(acao, { id: o.id });
        ctx.aviso({ pausar: 'Oferta pausada.', ativar: 'Oferta ativada no carrinho.', duplicar: 'Cópia criada, pausada.', excluir: 'Oferta excluída.' }[acao]);
        await carregar();
      } catch (err) { ctx.falha(err); }
    });
  };

  async function editar(o) {
    const opt = (l, v) => l.map(([k, t]) => `<option value="${esc(k)}"${String(v ?? '') === String(k) ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const d = painelLateral({ titulo: o ? 'Editar oferta' : 'Nova oferta', subtitulo: 'O preço e o direito à oferta são conferidos no banco antes de cada cobrança.', largura: 'lg' });
    const craques = opcoes.campanhas.find((c) => /craque/i.test(c.nome));
    d.corpo.innerHTML = '<form class="form" novalidate>' +
      (o ? '' : `<div class="chips"><button type="button" class="chip" data-modelo>${craques ? esc(craques.nome) + ': ' : 'Para uma promoção: '}expositor LED por R$ 116,00</button></div>`) +
      campo('Nome interno', `<input name="nome" required minlength="3" maxlength="80" value="${esc(o?.nome)}" placeholder="Expositor LED – Promoção dos Craques">`, 'Só aparece no painel.') +
      `<div class="field"><span class="field-label">Produto do catálogo</span><div data-produto></div><div class="row"><button type="button" class="btn btn--secondary btn--sm" data-escolher-produto>${icon('search', 14)} Escolher produto</button></div></div>` +
      '<div class="field" data-bloco-variacoes hidden><span class="field-label">Variações que entram na oferta</span><div class="bump-variacoes" data-variacoes></div><small class="field-help">Nenhuma marcada = todas as variações à venda.</small></div>' +
      '<div class="form-grid">' + campo('Título do card', `<input name="titulo" required maxlength="60" value="${esc(o?.titulo ?? 'Complete seu pedido')}">`) +
      campo('Descrição curta (opcional)', `<input name="descricao" maxlength="140" value="${esc(o?.descricao)}" placeholder="Sua chuteira em destaque na estante">`) + '</div>' +
      `<div class="field"><span class="field-label">Imagem principal</span><div class="row"><label class="btn btn--secondary btn--sm">${icon('upload', 14)} Enviar imagem<input type="file" accept="image/jpeg,image/png,image/webp" data-imagem hidden></label><button type="button" class="btn btn--ghost btn--sm" data-imagem-padrao>Usar a foto do produto</button></div><small class="field-help">Sem imagem própria, o card usa a primeira foto do produto.</small></div>` +
      '<div class="form-grid">' + campo('Preço', `<select name="modo">${opt([['price', 'Preço especial (R$)'], ['percent', 'Desconto (%)'], ['amount', 'Desconto (R$)']], o?.modo)}</select>`) +
      campo('Valor', `<input name="valor" required inputmode="decimal" value="${esc(o ? (o.modo === 'percent' ? o.valor : reais(o.valor)) : '')}" placeholder="116,00">`, '<span data-ajuda-preco>O preço anterior só aparece se o preço normal da loja for maior.</span>') + '</div>' +
      '<div class="form-grid">' + campo('Quando aparece', `<select name="escopo">${opt([['all', 'Em qualquer carrinho'], ['products', 'Com produtos escolhidos'], ['category', 'Com produtos de uma categoria'], ['campaign', 'Com produtos de uma promoção']], o?.escopo)}</select>`) +
      campo('Quantidade mínima desses itens', `<input name="qtd_minima" type="number" min="1" max="99" value="${esc(o?.qtd_minima ?? 1)}">`, 'Ex.: 2 para liberar só com a dupla.') + '</div>' +
      '<div class="field" data-alvo="products" hidden><span class="field-label">Produtos que liberam a oferta</span><div data-alvo-produtos></div></div>' +
      `<fieldset class="fieldset" data-alvo="category" hidden><legend class="field-label">Categorias</legend><div class="bump-variacoes">${opcoes.categorias.map((c) => `<label class="check"><input type="checkbox" name="categoria" value="${esc(c.slug)}"${o?.escopo === 'category' && o.alvos.includes(c.slug) ? ' checked' : ''}> ${esc(c.nome)}</label>`).join('')}</div></fieldset>` +
      `<fieldset class="fieldset" data-alvo="campaign" hidden><legend class="field-label">Promoções (Marketing → Brindes e descontos)</legend><div class="bump-variacoes">${opcoes.campanhas.map((c) => `<label class="check"><input type="checkbox" name="campanha" value="${esc(c.id)}"${o?.escopo === 'campaign' && o.alvos.includes(String(c.id)) ? ' checked' : ''}> <span>${esc(c.nome)} ${badge(c.situacao, c.situacao === 'Em andamento' ? 'success' : 'neutral')}</span></label>`).join('') || '<p class="muted">Nenhuma promoção criada ainda.</p>'}</div><small class="field-help">A oferta só vale enquanto a promoção estiver em andamento.</small></fieldset>` +
      '<div class="form-grid">' + campo('Valor mínimo do carrinho (R$)', `<input name="minimo" inputmode="decimal" value="${esc(reais(o?.minimo))}" placeholder="0,00">`, 'Opcional. Soma dos produtos, sem o adicional.') +
      campo('Quantidade máxima por pedido', `<input name="qtd_maxima" type="number" min="1" max="10" value="${esc(o?.qtd_maxima ?? 1)}">`) +
      campo('Prioridade', `<input name="prioridade" type="number" min="0" max="999" value="${esc(o?.prioridade ?? 0)}">`, 'Se duas ofertas servirem, aparece a de número maior.') +
      campo('Começa em', `<input name="inicio" type="datetime-local" required value="${esc(local(o?.inicio ?? new Date()))}">`) + campo('Termina em (opcional)', `<input name="fim" type="datetime-local" value="${esc(local(o?.fim))}">`) + '</div>' +
      `<label class="check"><input type="checkbox" name="ativa"${o?.ativa ? ' checked' : ''}> <span><b>Ativa</b>: aparece no carrinho assim que salvar, dentro do período.</span></label>` +
      '<section class="bump-previa"><div class="row"><b class="grow">Prévia do card</b><div class="seg" role="group" aria-label="Estado do card"><button type="button" class="seg__btn is-active" data-ver="oferta">Oferta</button><button type="button" class="seg__btn" data-ver="adicionado">Adicionado</button></div></div>' +
      '<p class="field-help">Computador</p><div class="order-bump-area bump-previa__pc" data-previa inert></div><p class="field-help">Celular</p><div class="order-bump-area bump-previa__celular" data-previa inert></div></section>' +
      `<div class="drawer-foot"><button type="button" class="btn btn--secondary" data-fechar>Cancelar</button><button class="btn btn--primary">${icon('check', 16)} Salvar oferta</button></div></form>`;

    const f = d.corpo.querySelector('form'), $ = (s) => d.corpo.querySelector(s);
    let produto = o ? { slug: o.produto, nome: o.produto_nome, capa: o.produto_imagem } : null;
    let variacoes = [], imagem = o?.imagem || '', ver = 'oferta', mexeu = false;
    const marcadas = () => [...f.querySelectorAll('[name="sku"]:checked')].map((x) => x.value);
    const valorDe = () => (f.modo.value === 'percent' ? Number(f.valor.value.replace(',', '.')) || 0 : paraCentavos(f.valor.value) || 0);

    const previa = () => {
      const modo = f.modo.value, valor = valorDe(), skus = marcadas();
      const vs = variacoes.filter((v) => v.disponivel !== 0 && (!skus.length || skus.includes(v.sku))).map((v) => ({ ...v, price_cents: precoOferta(modo, valor, v.normal_cents), max: Number(f.qtd_maxima.value) || 1 }));
      const html = produto && vs.length ? orderBumpCard({ id: 0, estado: ver, title: f.titulo.value.trim() || 'Complete seu pedido', description: f.descricao.value.trim(), product_name: produto.nome, rating: o?.produto === produto.slug ? o.avaliacao : null,
        variants: vs, variant: vs[0], quantity: 1, max_quantity: Number(f.qtd_maxima.value) || 1 }, { esc, icon, foto: foto(imagem || produto.capa) })
        : `<p class="muted">${produto ? 'Este produto não tem variação com estoque.' : 'Escolha um produto para ver o card.'}</p>`;
      // A prévia fica dentro do formulário de edição, e o navegador descarta <form> dentro de <form>: aqui viram <div>.
      for (const p of d.corpo.querySelectorAll('[data-previa]')) p.innerHTML = html.replace(/<(\/?)form\b/g, '<$1div');
    };
    const desenharProduto = async (skus = []) => {
      $('[data-produto]').innerHTML = resumoProdutos(ctx, produto ? [produto] : [], { remover: false });
      variacoes = [];
      if (produto) { try { variacoes = await call('variantes', { produto: produto.slug }); } catch (e) { ctx.falha(e); } }
      $('[data-bloco-variacoes]').hidden = variacoes.length < 2;
      $('[data-variacoes]').innerHTML = variacoes.length < 2 ? '' : variacoes.map((v) => `<label class="check"><input type="checkbox" name="sku" value="${esc(v.sku)}"${skus.includes(v.sku) ? ' checked' : ''}> <span>${esc([v.size, v.color].filter(Boolean).join(' · '))} <small class="muted">${esc(brl(v.normal_cents))}${v.disponivel === 0 ? ' · sem estoque' : ''}</small></span></label>`).join('');
      previa();
    };
    let itens = [];
    if (o?.escopo === 'products') { const base = await baseProdutos(ctx).catch(() => ({ itens: [] })); itens = o.alvos.map((s) => base.itens.find((p) => p.slug === s) ?? { slug: s, nome: s }); }
    const alvoProdutos = ligarCampoProdutos(ctx, $('[data-alvo-produtos]'), { titulo: 'Produtos que liberam a oferta', max: 100, iniciais: itens, aoMudar: () => { mexeu = true; } });
    const ajustar = () => { for (const b of d.corpo.querySelectorAll('[data-alvo]')) b.hidden = b.dataset.alvo !== f.escopo.value; previa(); };

    $('[data-escolher-produto]').onclick = async () => {
      const r = await escolherProdutos(ctx, { titulo: 'Produto da oferta', subtitulo: 'Só produtos publicados na loja.', multiplo: false, publicados: true });
      if (r?.[0]) { produto = r[0]; mexeu = true; await desenharProduto(); }
    };
    $('[data-imagem]').onchange = async (e) => {
      const arq = e.target.files?.[0]; if (!arq) return;
      try { imagem = await ctx.enviarFoto('banners', arq); mexeu = true; previa(); } catch (err) { ctx.falha(err); } finally { e.target.value = ''; }
    };
    $('[data-imagem-padrao]').onclick = () => { imagem = ''; mexeu = true; previa(); };
    for (const b of d.corpo.querySelectorAll('[data-ver]')) b.onclick = () => { ver = b.dataset.ver; for (const x of d.corpo.querySelectorAll('[data-ver]')) x.classList.toggle('is-active', x === b); previa(); };
    const modelo = $('[data-modelo]');
    if (modelo) modelo.onclick = () => {
      f.nome.value ||= 'Expositor LED – ' + (craques?.nome ?? 'promoção'); f.nome.value = f.nome.value.slice(0, 80);
      f.modo.value = 'price'; f.valor.value = '116,00'; f.escopo.value = 'campaign'; f.qtd_minima.value = craques?.qtd_minima ?? 1; f.prioridade.value = 10;
      for (const c of f.querySelectorAll('[name="campanha"]')) c.checked = c.value === String(craques?.id ?? '');
      mexeu = true; ajustar();
    };
    f.addEventListener('input', () => { mexeu = true; previa(); });
    f.escopo.onchange = ajustar;
    d.proteger(() => mexeu);
    ajustar();
    desenharProduto(o?.skus ?? []);

    f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.drawer-foot .btn--primary'), async () => {
      try {
        if (!produto) throw Error('Escolha o produto da oferta.');
        const escopo = f.escopo.value, minimo = f.minimo.value.trim() ? paraCentavos(f.minimo.value) : 0;
        if (minimo == null) throw Error('Confira o valor mínimo do carrinho.');
        if (!Number.isInteger(valorDe()) || valorDe() < 1) throw Error(f.modo.value === 'percent' ? 'Desconto: número inteiro de 1 a 90.' : 'Informe o valor em reais, ex.: 116,00.');
        await call('salvar', { ...(o ? { id: o.id } : {}), nome: f.nome.value, titulo: f.titulo.value, descricao: f.descricao.value, imagem, produto: produto.slug, skus: marcadas(), modo: f.modo.value, valor: valorDe(),
          escopo, alvos: escopo === 'products' ? alvoProdutos.slugs() : escopo === 'all' ? [] : [...f.querySelectorAll(`[name="${escopo === 'category' ? 'categoria' : 'campanha'}"]:checked`)].map((x) => x.value),
          qtd_minima: f.qtd_minima.value, minimo, qtd_maxima: f.qtd_maxima.value, prioridade: f.prioridade.value, inicio: iso(f.inicio.value), fim: iso(f.fim.value), ativa: f.ativa.checked });
        mexeu = false; d.fechar(); ctx.aviso('Oferta salva.'); await carregar();
      } catch (err) { ctx.falha(err); }
    }); };
  }

  await carregar();
}

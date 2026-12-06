// Menu, categorias e coleções (migração 020, sc_catalogo_vitrine).
// Categorias: visibilidade no menu, nome curto e ordem. Coleções manuais (Premium, Pronta entrega): produtos escolhidos
// aqui SEM duplicar cadastro — o produto continua na categoria dele e também aparece na coleção.
// Categorias e coleções sem produto publicado não aparecem na loja, mesmo marcadas como visíveis.
import { esc, icon, brl, num, badge, cabecalho, painelLateral, carregando, campo, confirmar } from './ui.js';

const DEPARTAMENTOS = { chuteiras: 'Chuteiras', bolas: 'Bolas', bolsas: 'Bolsas e mochilas', garrafas: 'Garrafas e hidratação', acessorios: 'Acessórios' };
const MODOS = { manual: 'Escolhida no painel', ofertas: 'Automática: produtos com preço promocional', 'mais-vendidos': 'Automática: produtos com vendas pagas', novidades: 'Automática: últimos publicados' };

export async function colecoes(box, ctx) {
  const call = (acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_catalogo_vitrine', { acao, dados });
  let cats, cols;
  try { [cats, cols] = await Promise.all([call('categorias'), call('colecoes')]); }
  catch (e) { box.innerHTML = cabecalho('Menu, categorias e coleções') + `<div class="notice notice--warning">${icon('alert', 18)}<div>Não foi possível abrir esta tela. Se a migração 020 ainda não foi aplicada no banco, aplique-a primeiro. (${esc(e.message)})</div></div>`; return; }
  if (!ctx.ativo()) return;
  const podeEditar = ctx.role !== 'estoque';
  const dis = podeEditar ? '' : ' disabled';

  const linhaCat = (c) => `<tr data-cat="${esc(c.slug)}"><td class="cell-first"><b>${esc(c.nome)}</b><br><small class="muted mono">${esc(c.slug)}</small></td>` +
    `<td>${esc(DEPARTAMENTOS[c.departamento] || c.departamento)}</td>` +
    `<td class="num">${esc(num(c.publicados))}<small class="muted"> / ${esc(num(c.produtos))}</small>${c.publicados ? '' : '<br><small class="muted">oculta na loja (vazia)</small>'}</td>` +
    `<td><input name="nome_menu" value="${esc(c.nome_menu)}" maxlength="40" placeholder="${esc(c.nome)}" aria-label="Nome no menu"${dis}></td>` +
    `<td><input name="ordem" type="number" min="0" max="999" value="${esc(c.ordem)}" class="input-ordem" aria-label="Ordem"${dis}></td>` +
    `<td><label class="switch"><input type="checkbox" name="visivel"${c.visivel ? ' checked' : ''}${dis}> Visível</label></td>` +
    `<td class="actions-col">${podeEditar ? `<button type="button" class="btn btn--secondary btn--sm" data-salvar-cat>Salvar</button>` : ''}</td></tr>`;

  const porDep = Object.keys(DEPARTAMENTOS).map((d) => [d, cats.filter((c) => c.departamento === d)]).filter(([, l]) => l.length);
  box.innerHTML = cabecalho('Menu, categorias e coleções', 'Controle o que aparece no menu da loja. Categorias e coleções sem produto publicado ficam ocultas automaticamente; cadastre os produtos (bolas, bolsas, garrafas, acessórios) em Produtos escolhendo a categoria certa.',
    `<a class="btn btn--secondary" href="${esc(ctx.loja)}/colecao/premium" target="_blank" rel="noopener">${icon('external', 16)} Ver Premium na loja</a>`) +
    `<section class="card"><div class="card-head"><h2>Coleções</h2><p class="muted">Um produto pode estar em várias coleções sem ser duplicado: preço, numerações e estoque são sempre os do produto.</p></div>` +
    `<div class="table-wrap"><table class="table"><thead><tr><th>Coleção</th><th>Como é montada</th><th class="num">Na loja</th><th>Visível</th><th></th></tr></thead><tbody>` +
    cols.map((c) => `<tr data-col="${esc(c.slug)}"><td class="cell-first"><b>${esc(c.nome)}</b><br><small class="muted">${esc(c.descricao || '')}</small></td>` +
      `<td>${esc(MODOS[c.modo] || c.modo)}</td>` +
      `<td class="num">${c.modo === 'manual' ? esc(num(c.publicados)) + `<small class="muted"> / ${esc(num(c.produtos))} escolhidos</small>` : '<small class="muted">calculado pela loja</small>'}</td>` +
      `<td><label class="switch"><input type="checkbox" data-vis-col${c.visivel ? ' checked' : ''}${dis}> ${c.visivel ? 'Sim' : 'Não'}</label></td>` +
      `<td class="actions-col">${c.modo === 'manual' ? `<button type="button" class="btn btn--primary btn--sm" data-produtos>${icon('box', 15)} Produtos</button>` : ''}` +
      `${podeEditar ? ` <button type="button" class="btn btn--secondary btn--sm" data-editar-col>Editar</button>` : ''}</td></tr>`).join('') +
    '</tbody></table></div></section>' +
    porDep.map(([d, lista]) => `<section class="card mt-3"><div class="card-head"><h2>${esc(DEPARTAMENTOS[d])}</h2></div><div class="table-wrap"><table class="table"><thead><tr><th>Categoria</th><th>Departamento</th><th class="num">Publicados</th><th>Nome no menu</th><th>Ordem</th><th>Menu</th><th></th></tr></thead><tbody>` +
      lista.map(linhaCat).join('') + '</tbody></table></div></section>').join('');

  box.addEventListener('click', (e) => {
    const sc = e.target.closest('[data-salvar-cat]');
    if (sc) {
      const tr = sc.closest('tr');
      return carregando(sc, async () => {
        try {
          await call('categoria_salvar', { slug: tr.dataset.cat, nome_menu: tr.querySelector('[name=nome_menu]').value, ordem: tr.querySelector('[name=ordem]').value, visivel: tr.querySelector('[name=visivel]').checked });
          ctx.aviso('Categoria salva. O menu da loja atualiza em até 1 minuto.');
        } catch (err) { ctx.falha(err); }
      });
    }
    const tr = e.target.closest('[data-col]');
    if (!tr) return;
    const c = cols.find((x) => x.slug === tr.dataset.col);
    if (e.target.closest('[data-produtos]')) return gerenciar(c);
    if (e.target.closest('[data-editar-col]')) return editar(c);
  });
  box.addEventListener('change', (e) => {
    const v = e.target.closest('[data-vis-col]'); if (!v) return;
    const slug = v.closest('tr').dataset.col;
    call('colecao_salvar', { slug, visivel: v.checked }).then(() => { ctx.aviso('Visibilidade da coleção salva.'); ctx.recarregar(); }, (err) => { v.checked = !v.checked; ctx.falha(err); });
  });

  function editar(c) {
    const d = painelLateral({ titulo: 'Editar coleção', subtitulo: c.nome });
    d.corpo.innerHTML = '<form class="form">' + campo('Nome', `<input name="nome" required minlength="2" maxlength="60" value="${esc(c.nome)}">`) +
      campo('Descrição (aparece no topo da página da coleção)', `<textarea name="descricao" rows="3" maxlength="300">${esc(c.descricao || '')}</textarea>`, 'Descreva a seleção sem prometer o que a loja não garante.') +
      campo('Ordem no menu', `<input name="ordem" type="number" min="0" max="999" value="${esc(c.ordem)}">`) +
      `<div class="drawer-foot"><button type="button" class="btn btn--secondary" data-fechar>Cancelar</button><button class="btn btn--primary">${icon('check', 16)} Salvar</button></div></form>`;
    const f = d.corpo.querySelector('form');
    f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
      try { await call('colecao_salvar', { slug: c.slug, nome: f.nome.value, descricao: f.descricao.value, ordem: f.ordem.value }); d.fechar(); ctx.aviso('Coleção salva.'); ctx.recarregar(); }
      catch (err) { ctx.falha(err); }
    }); };
  }

  async function gerenciar(c) {
    const d = painelLateral({ titulo: 'Produtos da coleção ' + c.nome, subtitulo: 'Busque e adicione produtos já cadastrados. A ordem aqui é a ordem na loja.', largura: 'lg', aoFechar: () => ctx.recarregar() });
    let itens = [];
    const desenhar = () => {
      d.corpo.innerHTML = (podeEditar ? `<div class="suggest"><label class="field"><span class="field-label">Adicionar produto</span><input data-busca placeholder="Nome, marca ou categoria" autocomplete="off"></label><div class="suggest-list" data-sug hidden></div></div>` : '') +
        (itens.length ? `<ol class="pick-list mt-2">${itens.map((p, i) => `<li class="pick"><span class="thumb">${p.capa ? `<img src="${esc(ctx.imagem(p.capa, 240))}" alt="">` : icon('image', 18)}</span>` +
          `<span class="grow"><b>${esc(p.nome)}</b><small> ${esc([p.categoria, p.marca, p.preco ? brl(p.preco) : ''].filter(Boolean).join(' · '))}</small> ${p.publicado ? '' : badge('Rascunho: não aparece', 'warning')}</span>` +
          (podeEditar ? `<span><button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${i}:-1"${i === 0 ? ' disabled' : ''} aria-label="Subir">${icon('up', 16)}</button>` +
            `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${i}:1"${i === itens.length - 1 ? ' disabled' : ''} aria-label="Descer">${icon('down', 16)}</button>` +
            `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-tirar="${esc(p.slug)}" aria-label="Tirar da coleção">${icon('close', 16)}</button></span>` : '') + '</li>').join('')}</ol>`
          : `<p class="muted mt-2">Nenhum produto nesta coleção. Enquanto estiver vazia, ela não aparece na loja.</p>`);
      const busca = d.corpo.querySelector('[data-busca]'), sug = d.corpo.querySelector('[data-sug]');
      if (busca) {
        let timer;
        busca.oninput = () => {
          clearTimeout(timer);
          const q = busca.value.trim();
          if (q.length < 2) { sug.hidden = true; return; }
          timer = setTimeout(async () => {
            let res = [];
            try { res = (await call('buscar_produtos', { busca: q })).filter((p) => !itens.some((x) => x.slug === p.slug)).slice(0, 12); } catch (err) { return ctx.falha(err); }
            sug.innerHTML = res.length ? res.map((p) => `<button type="button" data-add="${esc(p.slug)}"><span class="thumb">${p.capa ? `<img src="${esc(ctx.imagem(p.capa, 240))}" alt="">` : icon('image', 18)}</span><span><b>${esc(p.nome)}</b><small>${esc([p.categoria, p.marca, p.publicado ? '' : 'rascunho'].filter(Boolean).join(' · '))}</small></span></button>`).join('') : '<p class="muted">Nenhum produto encontrado.</p>';
            sug.hidden = false;
          }, 250);
        };
        busca.onkeydown = (e) => { if (e.key === 'Escape') sug.hidden = true; };
      }
    };
    const recarregar = async () => { itens = await call('colecao_produtos', { slug: c.slug }); desenhar(); };
    d.corpo.addEventListener('click', async (e) => {
      const add = e.target.closest('[data-add]');
      const tirar = e.target.closest('[data-tirar]');
      const mover = e.target.closest('[data-mover]');
      try {
        if (add) { await call('colecao_adicionar', { slug: c.slug, produtos: [add.dataset.add] }); ctx.aviso('Produto adicionado à coleção.'); await recarregar(); d.corpo.querySelector('[data-busca]')?.focus(); }
        else if (tirar) {
          if (!(await confirmar({ titulo: 'Tirar da coleção?', texto: 'O produto continua cadastrado e à venda na categoria dele.', ok: 'Tirar' }))) return;
          await call('colecao_remover', { slug: c.slug, produtos: [tirar.dataset.tirar] }); ctx.aviso('Produto retirado da coleção.'); await recarregar();
        } else if (mover) {
          const [i, dlt] = mover.dataset.mover.split(':').map(Number);
          [itens[i], itens[i + dlt]] = [itens[i + dlt], itens[i]];
          await call('colecao_ordenar', { slug: c.slug, produtos: itens.map((p) => p.slug) }); desenhar();
        }
      } catch (err) { ctx.falha(err); }
    });
    try { await recarregar(); } catch (err) { ctx.falha(err); }
  }
}

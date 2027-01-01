// Seletor visual de produtos: abre a base de produtos da loja em grade, com foto, nome, categoria e preço.
// Usado em coleções, página inicial, promoções e brindes — sem precisar digitar nome, identificador ou SKU.
import { esc, brl, icon, badge, painelLateral } from './ui.js';

let cache = { at: 0, itens: null, completo: true };

/** Base de produtos (migração 023). Sem ela, usa a busca antiga (até 40 produtos) e avisa. Cache de 1 minuto. */
export async function baseProdutos(ctx, { recarregar = false } = {}) {
  if (!recarregar && cache.itens && Date.now() - cache.at < 60_000) return cache;
  let itens, completo = true;
  try { itens = await ctx.request('/rest/v1/rpc/sc_base_produtos', {}); }
  catch {
    completo = false;
    itens = await ctx.request('/rest/v1/rpc/sc_catalogo_vitrine', { acao: 'buscar_produtos', dados: { busca: '' } });
  }
  cache = { at: Date.now(), itens: Array.isArray(itens) ? itens : [], completo };
  return cache;
}

// Sem acento, minúsculo e com hífen = espaço ("azul claro" encontra o identificador "...-azul-claro-...").
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[-_]+/g, ' ');

/**
 * Abre o seletor. Resolve com a lista escolhida (objetos da base, na ordem de escolha) ou null se cancelar.
 * @param o.titulo        título do painel
 * @param o.selecionados  slugs já escolhidos (aparecem marcados)
 * @param o.multiplo      false = escolhe um e fecha
 * @param o.max           limite de escolhidos
 * @param o.publicados    true = só produtos publicados na loja
 * @param o.ocultar       slugs que não devem aparecer (ex.: já na coleção)
 */
export function escolherProdutos(ctx, { titulo = 'Escolher produtos', subtitulo = 'Toque nos produtos para marcar. Use a busca ou as categorias para filtrar.', selecionados = [], multiplo = true, max = 200, publicados = false, ocultar = [] } = {}) {
  return new Promise((resolve) => {
    let resolvido = false;
    const fim = (v) => { if (!resolvido) { resolvido = true; resolve(v); } };
    const d = painelLateral({ titulo, subtitulo, largura: 'lg', aoFechar: () => fim(null) });
    d.el.classList.add('seletor-produtos');
    const marcados = [...selecionados];
    let base = [], completo = true, filtro = { q: '', cat: '', soPublicados: publicados };

    const visiveis = () => base.filter((p) => !ocultar.includes(p.slug) && (!filtro.soPublicados || p.publicado) &&
      (!filtro.cat || (p.categoria_slug || p.categoria) === filtro.cat) &&
      (!filtro.q || semAcento([p.nome, p.marca, p.categoria, p.slug].join(' ')).includes(semAcento(filtro.q))));

    const card = (p) => {
      const on = marcados.includes(p.slug);
      return `<button type="button" class="sp-card${on ? ' is-on' : ''}" data-escolher="${esc(p.slug)}" aria-pressed="${on}">` +
        `<span class="sp-foto">${p.capa ? `<img src="${esc(ctx.imagem(p.capa, 360))}" alt="" loading="lazy">` : icon('image', 28)}</span>` +
        `<span class="sp-check" aria-hidden="true">${icon('check', 16)}</span>` +
        `<span class="sp-info"><b>${esc(p.nome)}</b><small>${esc([p.categoria, p.marca].filter(Boolean).join(' · '))}</small>` +
        `<span class="sp-linha">${p.preco ? `<span class="sp-preco">${esc(brl(p.preco))}</span>` : ''}${p.publicado ? '' : badge('Rascunho', 'warning')}</span></span></button>`;
    };

    const desenharGrade = () => {
      const lista = visiveis();
      d.corpo.querySelector('[data-grade]').innerHTML = lista.length ? lista.map(card).join('')
        : `<p class="muted sp-vazio">Nenhum produto ${filtro.q ? 'com "' + esc(filtro.q) + '"' : 'nesta categoria'}.</p>`;
      d.corpo.querySelector('[data-contagem]').textContent = multiplo
        ? `${marcados.length} selecionado(s)${max < 200 ? ' de até ' + max : ''}` : `${lista.length} produto(s)`;
    };

    const desenhar = () => {
      const cats = new Map();
      for (const p of base) if (!ocultar.includes(p.slug)) { const k = p.categoria_slug || p.categoria; cats.set(k, { nome: p.categoria, n: (cats.get(k)?.n || 0) + 1 }); }
      d.corpo.innerHTML =
        (completo ? '' : `<div class="notice notice--warning">${icon('alert', 18)}<div>Mostrando só os primeiros 40 produtos. Rode a migração <span class="mono">023_marketing_integracoes.sql</span> no Supabase para ver a base inteira.</div></div>`) +
        `<div class="sp-barra"><label class="search">${icon('search', 18)}<input type="search" data-q placeholder="Filtrar por nome, marca ou categoria" value="${esc(filtro.q)}" aria-label="Filtrar produtos"></label>` +
        `<label class="check sp-pub"><input type="checkbox" data-pub${filtro.soPublicados ? ' checked' : ''}> Só publicados</label></div>` +
        `<div class="chips sp-cats" role="group" aria-label="Categorias"><button type="button" class="chip" data-cat="" aria-pressed="${!filtro.cat}">Todas</button>` +
        [...cats].map(([k, c]) => `<button type="button" class="chip" data-cat="${esc(k)}" aria-pressed="${filtro.cat === k}">${esc(c.nome)} <span class="n">${c.n}</span></button>`).join('') + '</div>' +
        '<div class="sp-grade" data-grade></div>' +
        `<div class="sp-rodape"><span class="muted" data-contagem></span><span class="row"><button type="button" class="btn btn--secondary" data-fechar>Cancelar</button>` +
        (multiplo ? `<button type="button" class="btn btn--primary" data-confirmar>${icon('check', 16)} Usar selecionados</button>` : '') + '</span></div>';
      desenharGrade();
      d.corpo.querySelector('[data-q]').focus();
    };

    d.corpo.addEventListener('input', (e) => {
      if (e.target.matches('[data-q]')) { filtro.q = e.target.value.trim(); desenharGrade(); }
      if (e.target.matches('[data-pub]')) { filtro.soPublicados = e.target.checked; desenharGrade(); }
    });
    d.corpo.addEventListener('click', (e) => {
      const cat = e.target.closest('[data-cat]');
      if (cat) {
        filtro.cat = cat.dataset.cat;
        for (const b of d.corpo.querySelectorAll('[data-cat]')) b.setAttribute('aria-pressed', String(b === cat));
        return desenharGrade();
      }
      const b = e.target.closest('[data-escolher]');
      if (b) {
        const slug = b.dataset.escolher;
        if (!multiplo) { fim([base.find((p) => p.slug === slug)].filter(Boolean)); d.fechar(); return; }
        const i = marcados.indexOf(slug);
        if (i >= 0) marcados.splice(i, 1);
        else if (marcados.length >= max) return ctx.falha(Error(`Limite de ${max} produtos.`));
        else marcados.push(slug);
        b.classList.toggle('is-on', i < 0); b.setAttribute('aria-pressed', String(i < 0));
        d.corpo.querySelector('[data-contagem]').textContent = `${marcados.length} selecionado(s)${max < 200 ? ' de até ' + max : ''}`;
        return;
      }
      if (e.target.closest('[data-confirmar]')) {
        const porSlug = new Map(base.map((p) => [p.slug, p]));
        fim(marcados.map((s) => porSlug.get(s) ?? { slug: s, nome: s })); d.fechar();
      }
    });

    d.corpo.innerHTML = '<div class="skeleton-page" aria-busy="true" aria-label="Carregando"><div class="sk"></div><div class="sk"></div><div class="sk"></div></div>';
    baseProdutos(ctx).then((r) => { base = r.itens; completo = r.completo; desenhar(); })
      .catch((err) => { ctx.falha(err); d.fechar(); });
  });
}

/** Lista compacta de produtos escolhidos (foto + nome), para mostrar dentro de formulários. */
export function resumoProdutos(ctx, produtos, { remover = true } = {}) {
  if (!produtos.length) return '<p class="muted">Nenhum produto escolhido.</p>';
  return `<ul class="sp-resumo">${produtos.map((p) => `<li><span class="thumb">${p.capa ? `<img src="${esc(ctx.imagem(p.capa, 240))}" alt="">` : icon('image', 16)}</span>` +
    `<span class="grow"><b>${esc(p.nome)}</b><small>${esc([p.categoria, p.preco ? brl(p.preco) : ''].filter(Boolean).join(' · '))}</small></span>` +
    (remover ? `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-sp-tirar="${esc(p.slug)}" aria-label="Tirar ${esc(p.nome)}">${icon('close', 16)}</button>` : '') + '</li>').join('')}</ul>`;
}

/**
 * Campo de formulário "produtos escolhidos": botão que abre o seletor + lista com foto. Substitui a digitação
 * de identificadores. Retorna { slugs() } para ler a escolha no envio do formulário.
 */
export function ligarCampoProdutos(ctx, el, { publicados = false, max = 200, titulo = 'Escolher produtos', iniciais = [], aoMudar = () => {} } = {}) {
  let escolhidos = [...iniciais];
  const desenhar = () => {
    el.innerHTML = `<div class="row"><button type="button" class="btn btn--secondary btn--sm" data-sp-abrir>${icon('plus', 16)} ${escolhidos.length ? 'Alterar produtos' : 'Escolher produtos'}</button>` +
      `<span class="muted">${escolhidos.length} escolhido(s)</span></div>` + (escolhidos.length ? resumoProdutos(ctx, escolhidos) : '');
  };
  el.addEventListener('click', async (e) => {
    const tirar = e.target.closest('[data-sp-tirar]');
    if (tirar) { escolhidos = escolhidos.filter((p) => p.slug !== tirar.dataset.spTirar); desenhar(); return aoMudar(); }
    if (!e.target.closest('[data-sp-abrir]')) return;
    const r = await escolherProdutos(ctx, { titulo, selecionados: escolhidos.map((p) => p.slug), publicados, max });
    if (r) { escolhidos = r; desenhar(); aoMudar(); }
  });
  desenhar();
  return { slugs: () => escolhidos.map((p) => p.slug), itens: () => escolhidos };
}

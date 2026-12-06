// Editor da página inicial: barra do topo, seções (ativar e ordenar), produtos em destaque e cards de categorias.
// Banners ficam na tela Banners. Tudo vai para o mesmo rascunho (sc_home) e só muda a loja ao publicar.
import { esc, icon, cabecalho, carregando, empty, campo } from './ui.js';
import { carregarHome, barraPublicacao, ligarBarra, SECOES, CATS, TEXTOS } from './home-estado.js';

export async function homepage(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  let cfg = structuredClone(h.config);
  const inicial = JSON.stringify(cfg);
  const nomes = new Map();
  const nomeSecao = (id) => SECOES.find((x) => x[0] === id)?.[1] || id;

  const desenhar = () => {
    box.innerHTML = cabecalho('Página inicial', 'Organize as seções da página inicial, escolha os produtos em destaque e ajuste a barra do topo. Salve, confira na prévia e publique.',
      `<a class="btn btn--secondary" href="#/banners">${icon('banner', 16)} Gerenciar banners</a>` + (h.temPublicado || h.temRascunho ? `<a class="btn btn--ghost" href="${esc(ctx.loja)}/" target="_blank" rel="noopener">${icon('external', 16)} Ver loja</a>` : '')) +
      '<div class="grid-3-1"><div class="stack">' +
      // Seções
      `<section class="card"><div class="card-head"><div><h2>Seções e ordem</h2><p>Arraste para reordenar. Desative para ocultar da página. O carrossel de banners fica sempre no topo.</p></div></div><div class="card-body"><ol class="sortable" data-secoes>` +
      cfg.sections.map((s, i) => `<li draggable="true" data-i="${i}"${s.active ? '' : ' class="is-off"'}><span class="drag-handle" aria-hidden="true">${icon('drag', 18)}</span><span class="grow">${esc(nomeSecao(s.id))}</span>` +
        `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${i}:-1"${i === 0 ? ' disabled' : ''} aria-label="Subir ${esc(nomeSecao(s.id))}">${icon('up', 16)}</button><button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${i}:1"${i === cfg.sections.length - 1 ? ' disabled' : ''} aria-label="Descer ${esc(nomeSecao(s.id))}">${icon('down', 16)}</button>` +
        `<label class="switch"><input type="checkbox" data-secao="${i}"${s.active ? ' checked' : ''} aria-label="Mostrar ${esc(nomeSecao(s.id))}"></label></li>`).join('') + '</ol></div></section>' +
      // Destaques
      `<section class="card"><div class="card-head"><div><h2>Produtos em destaque</h2><p>Seção “Seleção da loja”: até 12 produtos, na ordem escolhida. Sem escolha, a loja mostra dois modelos disponíveis de cada modalidade.</p></div></div><div class="card-body stack">` +
      `<div class="suggest"><label class="field"><span class="field-label">Adicionar produto</span><input data-busca-prod placeholder="Digite o nome do produto" autocomplete="off"${cfg.featured.length >= 12 ? ' disabled' : ''}></label><div class="suggest-list" data-sug hidden></div></div>` +
      (cfg.featured.length ? `<div class="pick-list">${cfg.featured.map((slug, i) => `<div class="pick"><span class="muted strong">${i + 1}</span><span class="grow"><b>${esc(nomes.get(slug) || slug)}</b><small class="mono">${esc(slug)}</small></span>` +
        `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-fmover="${i}:-1"${i === 0 ? ' disabled' : ''} aria-label="Subir">${icon('up', 16)}</button><button type="button" class="btn btn--ghost btn--icon btn--sm" data-fmover="${i}:1"${i === cfg.featured.length - 1 ? ' disabled' : ''} aria-label="Descer">${icon('down', 16)}</button>` +
        `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-ftirar="${i}" aria-label="Remover ${esc(slug)}">${icon('close', 16)}</button></div>`).join('')}</div>` : empty({ icone: 'box', titulo: 'Nenhum produto escolhido', texto: 'Use a busca acima para escolher os produtos da vitrine.' })) +
      '</div></section>' +
      // Textos das seções
      `<section class="card"><div class="card-head"><div><h2>Textos das seções</h2><p>Troque o texto pequeno de cima, o título e o parágrafo de cada seção. Campo vazio usa o texto padrão (mostrado em cinza). Nos títulos grandes, as duas últimas palavras ficam em destaque.</p></div></div><div class="card-body stack">` +
      cfg.sections.filter((s) => TEXTOS[s.id]).map((s) => {
        const t = TEXTOS[s.id], i = cfg.sections.indexOf(s), mudou = s.kicker || s.title || s.text;
        return `<details class="fieldset secao-textos"${mudou ? ' open' : ''}><summary><b>${esc(nomeSecao(s.id))}</b>${mudou ? ' <small class="muted">· texto personalizado</small>' : ''}${s.active ? '' : ' <small class="muted">· seção oculta</small>'}</summary><div class="form">` +
          campo('Texto pequeno (acima do título)', `<input data-txt="${i}:kicker" maxlength="60" value="${esc(s.kicker || '')}" placeholder="${esc(t.kicker)}">`) +
          campo('Título', `<input data-txt="${i}:title" maxlength="80" value="${esc(s.title || '')}" placeholder="${esc(t.title)}">`) +
          campo('Parágrafo (opcional)', `<textarea data-txt="${i}:text" maxlength="280" rows="2" placeholder="${esc(t.text || 'Sem parágrafo por padrão')}">${esc(s.text || '')}</textarea>`) +
          (mudou ? `<button type="button" class="btn btn--ghost btn--sm" data-txt-limpar="${i}">${icon('close', 14)} Voltar ao texto padrão</button>` : '') + '</div></details>';
      }).join('') + '</div></section>' +
      '</div><div class="stack">' +
      // Topo
      `<section class="card"><div class="card-head"><h2>Barra do topo</h2></div><div class="card-body form">` +
      `<label class="switch"><input type="checkbox" data-top="active"${cfg.topbar.active ? ' checked' : ''}> Mostrar barra</label>` +
      campo('Texto', `<input data-top="text" maxlength="120" value="${esc(cfg.topbar.text)}">`) + campo('Link (opcional)', `<input data-top="href" maxlength="300" value="${esc(cfg.topbar.href)}" placeholder="/entrega">`, 'Página da loja, começando com “/”.') + '</div></section>' +
      // Categorias
      `<section class="card"><div class="card-head"><div><h2>Cards de categorias e atalhos</h2><p>Seção “Escolha seu campo”: as 4 modalidades e os atalhos (Premium, Bolas, Bolsas, Garrafas, Acessórios). Cada atalho só aparece na loja quando tem produto publicado. Capa, texto e ordem de cada card. Capa em pé (proporção 4:5, ex.: 960×1200), JPG, PNG ou WebP até 5 MB.</p></div></div><div class="card-body form">` +
      cfg.categories.map((c, i) => { const cat = CATS.find((x) => x[0] === c.slug) || [c.slug, c.slug, '']; return `<div class="fieldset cat-edit">` +
        `<div class="row"><label class="switch grow"><input type="checkbox" data-cat="${i}:active"${c.active ? ' checked' : ''}> <b>${esc(cat[1])}</b></label>` +
        `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-cmover="${i}:-1"${i === 0 ? ' disabled' : ''} aria-label="Subir ${esc(cat[1])}">${icon('up', 16)}</button><button type="button" class="btn btn--ghost btn--icon btn--sm" data-cmover="${i}:1"${i === cfg.categories.length - 1 ? ' disabled' : ''} aria-label="Descer ${esc(cat[1])}">${icon('down', 16)}</button></div>` +
        `<div class="upload"><span class="field-label">Capa</span><div class="dropzone cat-drop${c.image_key ? ' has-image' : ''}" data-cat-drop="${i}">` +
          (c.image_key ? `<img src="${esc(ctx.imagem(c.image_key, 480))}" alt="Capa atual de ${esc(cat[1])}">` : `${icon('upload', 22)}<b>Arraste a imagem ou clique para enviar</b><span>JPG, PNG ou WebP · até 5 MB</span>`) +
          `<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Enviar capa de ${esc(cat[1])}"></div>` +
          (c.image_key ? `<button type="button" class="btn btn--ghost btn--sm" data-cat-limpar="${i}">${icon('close', 14)} Remover capa</button>` : '') + '</div>' +
        campo('Texto do card', `<input data-cat="${i}:text" maxlength="40" value="${esc(c.text || '')}" placeholder="${esc(cat[2])}">`) +
        (c.image_key ? '' : campo('Sem capa: usar a foto de um produto (opcional)', `<input data-cat="${i}:product_slug" maxlength="100" value="${esc(c.product_slug)}" placeholder="identificador-do-produto" class="mono">`, 'Se ficar vazio, a loja escolhe um modelo da categoria.')) +
        '</div>'; }).join('') + '</div></section>' +
      '</div></div>' +
      `<div class="publish-bar${JSON.stringify(cfg) === inicial ? ' is-clean' : ''}" data-salvar-barra>${icon('edit', 20)}<p><b data-estado>${JSON.stringify(cfg) === inicial ? 'Sem alterações neste formulário.' : 'Alterações não salvas.'}</b> Salvar gera um rascunho com link de prévia (válido por 2 horas).</p><button type="button" class="btn btn--primary btn--sm" data-salvar${JSON.stringify(cfg) === inicial ? ' disabled' : ''}>${icon('check', 15)} Salvar rascunho</button></div>` +
      barraPublicacao(h);
    ligar();
  };
  const sujo = () => JSON.stringify(cfg) !== inicial;
  ctx.sujo = sujo;
  const marcar = () => {
    const b = box.querySelector('[data-salvar-barra]');
    b.classList.toggle('is-clean', !sujo());
    b.querySelector('[data-estado]').textContent = sujo() ? 'Alterações não salvas.' : 'Sem alterações neste formulário.';
    b.querySelector('[data-salvar]').disabled = !sujo();
    for (const x of box.querySelectorAll('[data-publicar],[data-descartar]')) x.disabled = sujo();
    if (sujo()) for (const x of box.querySelectorAll('[data-publicar]')) x.title = 'Salve o rascunho antes de publicar';
  };
  const ligar = () => {
    for (const inp of box.querySelectorAll('[data-secao]')) inp.onchange = () => { cfg.sections[Number(inp.dataset.secao)].active = inp.checked; inp.closest('li').classList.toggle('is-off', !inp.checked); marcar(); };
    for (const b of box.querySelectorAll('[data-mover]')) b.onclick = () => { const [i, dlt] = b.dataset.mover.split(':').map(Number); const a = cfg.sections; [a[i], a[i + dlt]] = [a[i + dlt], a[i]]; desenhar(); };
    // Arrastar seções
    let origem = null;
    for (const li of box.querySelectorAll('[data-secoes] li')) {
      li.ondragstart = () => { origem = Number(li.dataset.i); li.classList.add('is-dragging'); };
      li.ondragend = () => li.classList.remove('is-dragging');
      li.ondragover = (e) => { e.preventDefault(); li.classList.add('is-over'); };
      li.ondragleave = () => li.classList.remove('is-over');
      li.ondrop = (e) => { e.preventDefault(); const alvo = Number(li.dataset.i); if (origem == null || origem === alvo) return; const [it] = cfg.sections.splice(origem, 1); cfg.sections.splice(alvo, 0, it); desenhar(); };
    }
    for (const inp of box.querySelectorAll('[data-top]')) inp.oninput = inp.onchange = () => { cfg.topbar[inp.dataset.top] = inp.type === 'checkbox' ? inp.checked : inp.value.trim(); marcar(); };
    for (const inp of box.querySelectorAll('[data-cat]')) inp.oninput = inp.onchange = () => { const [i, k] = inp.dataset.cat.split(':'); cfg.categories[Number(i)][k] = inp.type === 'checkbox' ? inp.checked : inp.value.trim(); marcar(); };
    for (const inp of box.querySelectorAll('[data-txt]')) inp.oninput = () => { const [i, k] = inp.dataset.txt.split(':'); const v = inp.value.replace(/\s+/g, ' ').trim(); if (v) cfg.sections[Number(i)][k] = v; else delete cfg.sections[Number(i)][k]; marcar(); };
    for (const b of box.querySelectorAll('[data-txt-limpar]')) b.onclick = () => { const s = cfg.sections[Number(b.dataset.txtLimpar)]; delete s.kicker; delete s.title; delete s.text; desenhar(); };
    for (const b of box.querySelectorAll('[data-cmover]')) b.onclick = () => { const [i, dlt] = b.dataset.cmover.split(':').map(Number); const a = cfg.categories; [a[i], a[i + dlt]] = [a[i + dlt], a[i]]; desenhar(); };
    for (const b of box.querySelectorAll('[data-cat-limpar]')) b.onclick = () => { cfg.categories[Number(b.dataset.catLimpar)].image_key = ''; desenhar(); };
    for (const z of box.querySelectorAll('[data-cat-drop]')) {
      const i = Number(z.dataset.catDrop);
      const enviar = async (arquivo) => {
        if (!arquivo) return;
        z.classList.add('is-over'); z.innerHTML = '<b>Enviando imagem…</b>';
        try {
          // Mesma pasta e política dos banners (migração 017): não precisa de migração nova.
          cfg.categories[i].image_key = await ctx.enviarFoto('banners', arquivo);
          ctx.aviso('Capa enviada. Salve o rascunho para aplicar.');
        } catch (e) { ctx.falha(e); }
        desenhar();
      };
      z.querySelector('input').onchange = (e) => enviar(e.target.files[0]);
      z.ondragover = (e) => { e.preventDefault(); z.classList.add('is-over'); };
      z.ondragleave = () => z.classList.remove('is-over');
      z.ondrop = (e) => { e.preventDefault(); z.classList.remove('is-over'); enviar(e.dataTransfer.files[0]); };
    }
    for (const b of box.querySelectorAll('[data-fmover]')) b.onclick = () => { const [i, dlt] = b.dataset.fmover.split(':').map(Number); const a = cfg.featured; [a[i], a[i + dlt]] = [a[i + dlt], a[i]]; desenhar(); };
    for (const b of box.querySelectorAll('[data-ftirar]')) b.onclick = () => { cfg.featured.splice(Number(b.dataset.ftirar), 1); desenhar(); };
    // Busca de produtos (só publicados fazem sentido na vitrine).
    const busca = box.querySelector('[data-busca-prod]'), sug = box.querySelector('[data-sug]');
    let timer;
    busca.oninput = () => {
      clearTimeout(timer);
      const q = busca.value.trim();
      if (q.length < 2) { sug.hidden = true; return; }
      timer = setTimeout(async () => {
        let itens = [];
        try { itens = (await ctx.v2('produtos', { busca: q, situacao: 'publicado' })).itens.map((p) => ({ slug: p.slug, nome: p.nome, extra: p.categoria, capa: p.capa })); }
        catch { try { itens = (await ctx.request('/rest/v1/rpc/sc_avaliacao', { acao: 'produtos', dados: { busca: q } })).map((p) => ({ slug: p.slug, nome: p.nome })); } catch {} }
        itens = itens.filter((p) => !cfg.featured.includes(p.slug)).slice(0, 10);
        sug.innerHTML = itens.length ? itens.map((p) => `<button type="button" data-slug="${esc(p.slug)}" data-nome="${esc(p.nome)}"><span class="thumb">${p.capa ? `<img src="${esc(ctx.imagem(p.capa, 240))}" alt="">` : icon('image', 18)}</span><span><b>${esc(p.nome)}</b><small>${esc([p.extra, p.slug].filter(Boolean).join(' · '))}</small></span></button>`).join('') : '<p class="muted">Nenhum produto publicado encontrado.</p>';
        sug.hidden = false;
        for (const b of sug.querySelectorAll('[data-slug]')) b.onclick = () => { if (cfg.featured.length < 12) { cfg.featured.push(b.dataset.slug); nomes.set(b.dataset.slug, b.dataset.nome); } desenhar(); box.querySelector('[data-busca-prod]')?.focus(); };
      }, 250);
    };
    busca.onkeydown = (e) => { if (e.key === 'Escape') sug.hidden = true; };
    const salvar = box.querySelector('[data-salvar]');
    salvar.onclick = () => carregando(salvar, async () => {
      if (cfg.topbar.href && !/^\/(?!\/)/.test(cfg.topbar.href)) return ctx.falha(Error('O link da barra do topo precisa começar com “/”.'));
      if (!cfg.sections.some((s) => s.active)) return ctx.falha(Error('Deixe ao menos uma seção ativa.'));
      try {
        // Mescla com a versão mais recente dos banners (a tela Banners pode ter salvo antes).
        const atual = structuredClone(h.config);
        await h.salvar({ ...atual, topbar: cfg.topbar, sections: cfg.sections, featured: cfg.featured, categories: cfg.categories });
        ctx.sujo = null; ctx.aviso('Rascunho salvo. Abra a prévia e publique quando estiver pronto.'); ctx.recarregar();
      } catch (e) { ctx.falha(e); }
    });
    ligarBarra(box, h, ctx);
    marcar();
  };
  // Nomes dos destaques (para não mostrar só o identificador).
  if (cfg.featured.length) {
    await Promise.all(cfg.featured.map((slug) => ctx.v2('produtos', { busca: slug }).then((r) => { const p = r.itens.find((x) => x.slug === slug); if (p) nomes.set(slug, p.nome); }).catch(() => {})));
    if (!ctx.ativo()) return;
  }
  desenhar();
}

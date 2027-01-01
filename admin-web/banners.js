// Banners da loja: carrossel principal (até 4) e banners promocionais (até 2), gravados na configuração real da
// página inicial (sc_home). Cada alteração vai para o rascunho; "Publicar" leva à loja. A loja só exibe banners
// ativos e dentro do período (server/vitrine-data.mjs → isLive).
import { esc, icon, badge, cabecalho, painelLateral, carregando, confirmar, empty, campo, dataHora } from './ui.js';
import { craqueLink, CRAQUES_LINK } from './craques.mjs';
import { carregarHome, barraPublicacao, ligarBarra, novoBanner, novoPromo, LIMITE, paraLocal, deLocal } from './home-estado.js';

const ZONAS = {
  banners: { titulo: 'Carrossel principal', desc: 'Topo da página inicial. Até 4 banners, em sequência.', tam: 'Desktop 1920×900 · Celular 1080×720' },
  promo_banners: { titulo: 'Banners promocionais', desc: 'Cards grandes de coleção no meio da página inicial (seção “Banners promocionais”), ex.: Mais vendidas, Pronta entrega. Até 3. No celular, o cliente arrasta para o lado.', tam: '1200×600' },
};
export const DESTINOS = [['/catalogo', 'Todas as chuteiras'], ['/catalogo?categoria=campo', 'Chuteiras campo'], ['/catalogo?categoria=society', 'Chuteiras society'], ['/catalogo?categoria=futsal', 'Chuteiras futsal'], ['/catalogo?categoria=trava-mista', 'Trava mista'], ['/catalogo?promocao=1', 'Produtos em oferta'], ['/catalogo?ordem=recentes', 'Novidades'], ['/colecao/premium', 'Coleção Premium'], ['/guia', 'Guia: qual chuteira escolher'], ['/entrega', 'Entrega e frete'], ['/trocas-e-devolucoes', 'Trocas e devoluções']];

/** Destinos fixos + "Compre por craque" (todos e cada jogador com produto). cfg: configuração da home. */
export const destinosCom = (cfg) => {
  const js = (cfg?.craques?.players ?? []).filter((p) => p.active && p.products.length);
  return js.length ? [...DESTINOS, [CRAQUES_LINK, 'Compre por craque (todos)'], ...js.map((p) => [craqueLink(p.slug), 'Craque: ' + p.name])] : DESTINOS;
};

export function situacao(b, agora = Date.now()) {
  if (!b.active) return ['Inativo', 'neutral'];
  if (b.starts_at && Date.parse(b.starts_at) > agora) return ['Agendado', 'info'];
  if (b.ends_at && Date.parse(b.ends_at) <= agora) return ['Expirado', 'danger'];
  return ['Ativo', 'success'];
}
const titulo = (b, zona) => b.name || b.title || (zona === 'banners' ? 'Banner sem título' : 'Promocional sem título');
const imagemDe = (b, zona) => (zona === 'banners' ? b.image_desktop : b.image_key);

export async function banners(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  const cfg = h.config;
  const card = (b, i, zona) => {
    const [st, tom] = situacao(b);
    const img = imagemDe(b, zona);
    const lista = cfg[zona];
    return `<article class="banner-card${b.active ? '' : ' is-off'}" draggable="true" data-zona="${zona}" data-i="${i}">` +
      `<span class="drag-handle" title="Arraste para reordenar" aria-hidden="true">${icon('drag', 18)}</span>` +
      `<div class="banner-thumb">${img ? `<img src="${esc(ctx.imagem(img, 720))}" alt="" loading="lazy">` : ''}<span>${esc(b.title || '')}</span></div>` +
      `<div class="banner-info"><div class="row"><b>${esc(titulo(b, zona))}</b>${badge(st, tom)}${zona === 'banners' && !b.image_desktop ? badge('Sem imagem', 'warning') : ''}</div>` +
      `<small>${icon('external', 14)} ${esc((zona === 'banners' ? b.cta1?.href : b.href) || '—')}</small>` +
      `<small>${icon('calendar', 14)} ${b.starts_at || b.ends_at ? esc((b.starts_at ? 'de ' + dataHora(b.starts_at) : 'já') + (b.ends_at ? ' até ' + dataHora(b.ends_at) : ' sem término')) : 'Sem agendamento: sempre que ativo'}</small></div>` +
      '<div class="banner-actions">' +
      `<label class="switch" title="${b.active ? 'Desativar' : 'Ativar'}"><input type="checkbox" data-ativo${b.active ? ' checked' : ''} aria-label="${b.active ? 'Desativar' : 'Ativar'} ${esc(titulo(b, zona))}"></label>` +
      `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="-1"${i === 0 ? ' disabled' : ''} aria-label="Mover para cima">${icon('up', 16)}</button>` +
      `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="1"${i === lista.length - 1 ? ' disabled' : ''} aria-label="Mover para baixo">${icon('down', 16)}</button>` +
      `<button type="button" class="btn btn--secondary btn--sm" data-editar>${icon('edit', 14)} Editar</button>` +
      `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-excluir aria-label="Excluir ${esc(titulo(b, zona))}" title="Excluir">${icon('trash', 16)}</button></div></article>`;
  };
  const zona = (z) => {
    const lista = cfg[z], cheio = lista.length >= LIMITE[z];
    return `<section class="banner-zone mt-3"><div class="banner-zone-head"><div><h2>${ZONAS[z].titulo} <span class="muted">(${lista.length}/${LIMITE[z]})</span></h2><p>${ZONAS[z].desc} Imagem recomendada: ${ZONAS[z].tam}.</p></div>` +
      `<button type="button" class="btn btn--secondary" data-novo="${z}"${cheio ? ' disabled title="Limite atingido: exclua ou edite um banner"' : ''}>${icon('plus', 16)} Adicionar</button></div>` +
      (lista.length ? `<div class="banner-list">${lista.map((b, i) => card(b, i, z)).join('')}</div>` :
        `<div class="card">${empty({ icone: 'banner', titulo: z === 'banners' ? 'Nenhum banner no carrossel' : 'Nenhum banner promocional', texto: z === 'banners' ? 'Sem banner ativo, a página inicial começa direto nas seções (sem o banner principal).' : 'A seção de banners promocionais fica oculta até haver um banner ativo.', acao: `<button type="button" class="btn btn--primary" data-novo="${z}">${icon('plus', 16)} Criar banner</button>` })}</div>`) + '</section>';
  };
  const promoOculta = !cfg.sections.find((s) => s.id === 'promo')?.active;
  box.innerHTML = cabecalho('Banners', 'Cadastre, agende e organize os banners que aparecem na página inicial da loja. Arraste os cartões para mudar a ordem.',
    `<a class="btn btn--secondary" href="#/home">${icon('home', 16)} Página inicial</a><button type="button" class="btn btn--primary" data-novo="banners"${cfg.banners.length >= 4 ? ' disabled' : ''}>${icon('plus', 16)} Novo banner</button>`) +
    (promoOculta && cfg.promo_banners.length ? `<div class="notice notice--warning">${icon('alert', 18)}<div>A seção “Banners promocionais” está desativada na <a href="#/home">Página inicial</a>; os banners promocionais não aparecem até ela ser ativada.</div></div>` : '') +
    zona('banners') + zona('promo_banners') + barraPublicacao(h);
  ligarBarra(box, h, ctx);

  const salvar = async (novo, msg) => {
    try { await h.salvar(novo); ctx.aviso(msg + ' Salvo no rascunho; publique para levar à loja.'); ctx.recarregar(); }
    catch (e) { ctx.falha(e); ctx.recarregar(); }
  };
  const copia = () => structuredClone(h.config);
  for (const b of box.querySelectorAll('[data-novo]')) b.onclick = () => editor({ ctx, h, zona: b.dataset.novo, i: -1 });
  for (const el of box.querySelectorAll('.banner-card')) {
    const z = el.dataset.zona, i = Number(el.dataset.i);
    el.querySelector('[data-editar]').onclick = () => editor({ ctx, h, zona: z, i });
    el.querySelector('[data-ativo]').onchange = (e) => { const c = copia(); c[z][i].active = e.target.checked; salvar(c, e.target.checked ? 'Banner ativado.' : 'Banner desativado.'); };
    for (const m of el.querySelectorAll('[data-mover]')) m.onclick = () => { const c = copia(), j = i + Number(m.dataset.mover); [c[z][i], c[z][j]] = [c[z][j], c[z][i]]; salvar(c, 'Ordem alterada.'); };
    el.querySelector('[data-excluir]').onclick = async () => {
      if (!(await confirmar({ titulo: 'Excluir este banner?', texto: '“' + titulo(cfg[z][i], z) + '” sai do rascunho. A loja só muda quando você publicar.' + (z === 'banners' && cfg.banners.length === 1 ? ' Sem banners, a página inicial fica sem o banner principal.' : ''), ok: 'Excluir', perigo: true }))) return;
      const c = copia(); c[z].splice(i, 1); salvar(c, 'Banner excluído.');
    };
    // Arrastar e soltar (mesma área).
    el.ondragstart = (e) => { el.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', z + ':' + i); };
    el.ondragend = () => el.classList.remove('is-dragging');
    el.ondragover = (e) => { e.preventDefault(); el.classList.add('is-over'); };
    el.ondragleave = () => el.classList.remove('is-over');
    el.ondrop = (e) => {
      e.preventDefault(); el.classList.remove('is-over');
      const [zo, io] = e.dataTransfer.getData('text/plain').split(':');
      if (zo !== z || Number(io) === i) return;
      const c = copia(); const [item] = c[z].splice(Number(io), 1); c[z].splice(i, 0, item); salvar(c, 'Ordem alterada.');
    };
  }
}

/* ------------------------------------------------------------ Editor (novo ou existente) com prévia ao vivo */
function editor({ ctx, h, zona, i }) {
  const novo = i < 0;
  const b = novo ? (zona === 'banners' ? novoBanner() : novoPromo()) : structuredClone(h.config[zona][i]);
  const hero = zona === 'banners';
  const d = painelLateral({ titulo: novo ? 'Novo banner' : 'Editar banner', subtitulo: esc(ZONAS[zona].titulo), largura: 'xl' });
  const destinos = `<datalist id="sc-destinos">${destinosCom(h.config).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</datalist>`;
  const upload = (campoNome, rotulo, mobile = false) => `<div class="upload"><span class="field-label">${rotulo}</span><div class="dropzone${mobile ? ' is-mobile' : ''}" data-drop="${campoNome}"></div>` +
    `<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-biblioteca="${campoNome}">${icon('image', 15)} Escolher da biblioteca</button><button type="button" class="btn btn--ghost btn--sm" data-limpar="${campoNome}">${icon('close', 15)} Remover</button></div>` +
    `<input type="hidden" name="${campoNome}" value="${esc(b[campoNome] || '')}"></div>`;
  d.corpo.innerHTML = `<form class="editor-grid" novalidate>${destinos}<div class="form">` +
    '<div class="form-section"><h3>Identificação</h3>' + campo('Nome interno', `<input name="name" maxlength="60" value="${esc(b.name)}" placeholder="Ex.: Black Friday · Society">`, 'Só aparece no painel, para você identificar o banner.') +
    `<div class="row"><label class="switch"><input type="checkbox" name="active"${b.active ? ' checked' : ''}> Banner ativo</label>${hero ? `<label class="switch"><input type="checkbox" name="text_visible"${b.text_visible !== false ? ' checked' : ''}> Mostrar textos sobre a imagem</label>` : ''}</div></div>` +
    '<div class="form-section"><h3>Imagem</h3>' + (hero ? `<div class="upload-row">${upload('image_desktop', 'Desktop (1920×900)')}${upload('image_phone', 'Celular (1080×720, deitada)', true)}</div>${b.image_mobile && !b.image_phone ? `<div class="notice notice--warning">${icon('alert', 18)}<div>O banner do celular agora é deitado (1080×720). A arte antiga em pé não é mais usada: até você enviar a nova, o celular mostra a imagem de desktop.</div></div>` : ''}<p class="field-help">JPG, PNG ou WebP até 5 MB. Deixe espaço livre à esquerda para o texto. Sem a imagem de celular, a loja usa a de desktop. Sem imagem, a loja usa o fundo escuro com a foto de um produto.</p>` : upload('image_key', 'Imagem (1200×600, opcional)')) + '</div>' +
    '<div class="form-section"><h3>Textos</h3>' + (hero ? campo('Chamada pequena', `<input name="eyebrow" maxlength="60" value="${esc(b.eyebrow)}" placeholder="Ex.: Lançamento">`) : '') +
    campo('Título', `<input name="title" required maxlength="${hero ? 72 : 60}" value="${esc(b.title)}" placeholder="${hero ? 'SEU PRÓXIMO JOGO COMEÇA AQUI.' : 'Até 30% off em society'}">`, hero ? 'Obrigatório (também usado por leitores de tela e buscadores). As duas últimas palavras ganham destaque em azul.' : 'Obrigatório.') +
    (hero ? campo('Subtítulo', `<textarea name="subtitle" maxlength="160" rows="2">${esc(b.subtitle)}</textarea>`) : campo('Texto', `<textarea name="text" maxlength="140" rows="2">${esc(b.text)}</textarea>`)) + '</div>' +
    '<div class="form-section"><h3>Botões e destino</h3>' + (hero
      ? '<div class="form-grid">' + campo('Botão principal · texto', `<input name="cta1_label" maxlength="32" value="${esc(b.cta1?.label)}">`) + campo('Botão principal · link', `<input name="cta1_href" list="sc-destinos" maxlength="300" value="${esc(b.cta1?.href)}" placeholder="/catalogo">`, 'Página da loja (começa com /). Com textos ocultos, o banner inteiro leva a este link. Craques: /craques (todos) ou /craques/neymar.') +
        campo('Botão secundário · texto (opcional)', `<input name="cta2_label" maxlength="32" value="${esc(b.cta2?.label)}">`) + campo('Botão secundário · link', `<input name="cta2_href" list="sc-destinos" maxlength="300" value="${esc(b.cta2?.href)}">`) + '</div>'
      : '<div class="form-grid">' + campo('Texto do link', `<input name="label" maxlength="32" value="${esc(b.label)}">`) + campo('Link', `<input name="href" list="sc-destinos" maxlength="300" value="${esc(b.href)}" placeholder="/catalogo?promocao=1">`, 'Página da loja (começa com /).') + '</div>') + '</div>' +
    '<div class="form-section"><h3>Agendamento (opcional)</h3><p>Sem datas, o banner aparece sempre que estiver ativo. Horário de Brasília do seu computador.</p><div class="form-grid">' +
    campo('Começa em', `<input type="datetime-local" name="starts_at" value="${esc(paraLocal(b.starts_at))}">`) + campo('Termina em', `<input type="datetime-local" name="ends_at" value="${esc(paraLocal(b.ends_at))}">`) + '</div></div>' +
    '<p class="field-help" data-erro role="alert"></p></div>' +
    `<div class="preview-sticky"><div class="row"><span class="field-label">Prévia</span><span class="spacer"></span>${hero ? '<div class="segmented" role="group" aria-label="Formato da prévia"><button type="button" data-pv="desktop" aria-pressed="true">Desktop</button><button type="button" data-pv="mobile" aria-pressed="false">Mobile</button></div>' : ''}</div><div data-preview></div><p class="bp-note">Aproximação visual. Confira o resultado final no link de prévia após salvar.</p></div>` +
    `<div class="drawer-foot span-2"><span class="spacer"></span><button type="button" class="btn btn--secondary" data-fechar>Cancelar</button><button type="submit" class="btn btn--secondary" data-acao="salvar">${icon('check', 16)} Salvar no rascunho</button><button type="submit" class="btn btn--primary" data-acao="publicar">Salvar e publicar</button></div></form>`;
  const f = d.corpo.querySelector('form');
  f.querySelector('.drawer-foot').classList.add('editor-foot');
  let formato = 'desktop';
  const original = JSON.stringify(ler());
  d.proteger(() => JSON.stringify(ler()) !== original);

  function ler() {
    const v = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
    const base = { ...b, name: v('name'), active: f.elements.active.checked, title: v('title'), starts_at: deLocal(v('starts_at')), ends_at: deLocal(v('ends_at')) };
    if (hero) return { ...base, eyebrow: v('eyebrow'), subtitle: v('subtitle'), text_visible: f.elements.text_visible.checked, cta1: { label: v('cta1_label'), href: v('cta1_href') }, cta2: { label: v('cta2_label'), href: v('cta2_href') }, image_desktop: v('image_desktop'), image_phone: v('image_phone') };
    return { ...base, text: v('text'), label: v('label') || 'Ver produtos', href: v('href'), image_key: v('image_key') };
  }
  function validar(x) {
    const link = /^\/(?!\/)[^\s<>"'\\]*$/;
    if (!x.title) return ['title', 'Informe o título do banner.'];
    if (hero && x.cta1.href && !link.test(x.cta1.href)) return ['cta1_href', 'O link do botão principal precisa ser uma página da loja, começando com “/”.'];
    if (hero && x.cta2.label && !link.test(x.cta2.href)) return ['cta2_href', 'Informe o link do botão secundário (começando com “/”).'];
    if (!hero && x.href && !link.test(x.href)) return ['href', 'O link precisa ser uma página da loja, começando com “/”.'];
    if (x.starts_at && x.ends_at && Date.parse(x.ends_at) <= Date.parse(x.starts_at)) return ['ends_at', 'O término precisa ser depois do início.'];
    if (x.ends_at && Date.parse(x.ends_at) <= Date.now() && x.active) return ['ends_at', 'A data de término já passou: o banner não apareceria na loja.'];
    return null;
  }
  function previa() {
    const x = ler(), img = hero ? (formato === 'mobile' ? x.image_phone || x.image_desktop : x.image_desktop) : x.image_key;
    const palavras = esc(x.title || 'Título do banner').split(' ');
    const t = palavras.length > 2 ? palavras.slice(0, -2).join(' ') + ' <em>' + palavras.slice(-2).join(' ') + '</em>' : palavras.join(' ');
    const soArte = hero && !x.text_visible && img;
    d.corpo.querySelector('[data-preview]').innerHTML = `<div class="bp ${hero ? 'bp--' + formato : 'bp--promo'}${soArte ? ' is-image-only' : ''}${soArte && formato === 'mobile' && !x.image_phone ? ' is-contain' : ''}">${img ? `<img src="${esc(ctx.imagem(img, 1000))}" alt="">` : ''}` +
      (soArte ? '' : `<div class="bp-copy">${hero && x.eyebrow ? `<span class="k">${esc(x.eyebrow)}</span>` : ''}<span class="t">${t}</span>${(hero ? x.subtitle : x.text) ? `<span class="s">${esc(hero ? x.subtitle : x.text)}</span>` : ''}` +
        `<span class="b">${hero ? (x.cta1.label ? `<span>${esc(x.cta1.label)} →</span>` : '') + (x.cta2.label ? `<span>${esc(x.cta2.label)}</span>` : '') : `<span>${esc(x.label)} →</span>`}</span></div>`) + '</div>' +
      (() => { const [st, tom] = situacao(x); return `<div class="row">${badge(st, tom)}<small class="muted">${st === 'Agendado' ? 'Entra no ar em ' + esc(dataHora(x.starts_at)) : st === 'Expirado' ? 'Período encerrado' : st === 'Inativo' ? 'Não aparece na loja' : 'Aparece na loja após publicar'}</small></div>`; })();
    for (const z of f.querySelectorAll('[data-drop]')) {
      const k = f.elements[z.dataset.drop].value;
      z.classList.toggle('has-image', Boolean(k));
      z.innerHTML = (k ? `<img src="${esc(ctx.imagem(k, 720))}" alt="Imagem atual">` : `${icon('upload', 24)}<b>Arraste a imagem ou clique para enviar</b><span>JPG, PNG ou WebP · até 5 MB</span>`) +
        `<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Enviar imagem">`;
      const inp = z.querySelector('input');
      inp.onchange = () => enviar(z.dataset.drop, inp.files[0], z);
      z.ondragover = (e) => { e.preventDefault(); z.classList.add('is-over'); };
      z.ondragleave = () => z.classList.remove('is-over');
      z.ondrop = (e) => { e.preventDefault(); z.classList.remove('is-over'); enviar(z.dataset.drop, e.dataTransfer.files[0], z); };
    }
  }
  async function enviar(nome, arquivo, zonaEl) {
    if (!arquivo) return;
    zonaEl.classList.add('is-over'); zonaEl.innerHTML = '<b>Enviando imagem…</b>';
    try {
      const dims = await medir(arquivo), minimo = nome === 'image_phone' ? 700 : 1200, emPe = Boolean(dims && dims.h > dims.w);
      f.elements[nome].value = await ctx.enviarFoto('banners', arquivo);
      ctx.aviso('Imagem enviada.' + (dims && dims.w < minimo ? ' Atenção: ' + dims.w + 'px de largura pode ficar pouco nítida.' : '') +
        (emPe ? ' Atenção: a imagem está em pé e vai ser cortada. Use 1080×720 (deitada).' : ''), emPe || (dims && dims.w < minimo) ? 'info' : 'success');
    } catch (e) { ctx.falha(e); }
    zonaEl.classList.remove('is-over');
    previa();
  }
  const medir = (arquivo) => new Promise((ok) => { const u = URL.createObjectURL(arquivo), im = new Image(); im.onload = () => { ok({ w: im.naturalWidth, h: im.naturalHeight }); URL.revokeObjectURL(u); }; im.onerror = () => ok(null); im.src = u; });

  f.addEventListener('input', previa);
  f.addEventListener('change', (e) => { if (e.target.type !== 'file') previa(); });
  for (const bt of f.querySelectorAll('[data-pv]')) bt.onclick = () => { formato = bt.dataset.pv; for (const x of f.querySelectorAll('[data-pv]')) x.setAttribute('aria-pressed', String(x === bt)); previa(); };
  for (const bt of f.querySelectorAll('[data-limpar]')) bt.onclick = () => { f.elements[bt.dataset.limpar].value = ''; previa(); };
  for (const bt of f.querySelectorAll('[data-biblioteca]')) bt.onclick = () => biblioteca(ctx, h, (k) => { f.elements[bt.dataset.biblioteca].value = k; previa(); });
  previa();

  f.onsubmit = (e) => {
    e.preventDefault();
    const botao = e.submitter, x = ler(), erro = validar(x), msg = f.querySelector('[data-erro]');
    msg.textContent = '';
    if (erro) { msg.textContent = erro[1]; msg.classList.add('text-danger'); f.elements[erro[0]]?.focus(); return; }
    carregando(botao, async () => {
      const c = structuredClone(h.config);
      if (novo) { if (c[zona].length >= LIMITE[zona]) return ctx.falha(Error('Limite de ' + LIMITE[zona] + ' banners nesta área.')); c[zona].push(x); } else c[zona][i] = x;
      if (!hero && x.active) { const s = c.sections.find((s) => s.id === 'promo'); if (s && !s.active) s.active = true; }
      try {
        await h.salvar(c);
        if (botao.dataset.acao === 'publicar') { await h.publicar(); ctx.aviso('Banner publicado! A loja atualiza em até 1 minuto.'); }
        else ctx.aviso('Banner salvo no rascunho. Use “Pré-visualizar” e depois “Publicar na loja”.');
        d.proteger(null); d.fechar(); ctx.recarregar();
      } catch (err) { ctx.falha(err); }
    });
  };
}

/** Biblioteca: imagens já usadas em banners (publicados e rascunho) + listagem do Storage quando permitido. */
export async function biblioteca(ctx, h, escolher) {
  const chaves = new Set();
  for (const c of [h.config, h.publicado]) {
    for (const b of c.banners) for (const k of [b.image_desktop, b.image_phone, b.image_mobile]) if (k) chaves.add(k);
    for (const p of c.promo_banners) if (p.image_key) chaves.add(p.image_key);
    for (const k of [c.flash_offer?.image_key, c.flash_offer?.image_mobile]) if (k) chaves.add(k);
    for (const k of c.categories) if (k.image_key) chaves.add(k.image_key);
    for (const j of c.craques?.players ?? []) for (const k of [j.image_desktop, j.image_mobile]) if (k) chaves.add(k);
  }
  try {
    const lista = await ctx.request('/storage/v1/object/list/produtos', { prefix: 'banners', limit: 100, sortBy: { column: 'created_at', order: 'desc' } });
    for (const o of lista || []) if (o.name && /\.(jpe?g|png|webp)$/i.test(o.name)) chaves.add('banners/' + o.name);
  } catch { /* listagem do Storage não liberada: usa só as imagens conhecidas */ }
  const d = painelLateral({ titulo: 'Biblioteca de imagens', subtitulo: 'Imagens de banners já enviadas', largura: 'lg', modal: true });
  d.corpo.innerHTML = chaves.size ? `<div class="gallery">${[...chaves].map((k) => `<figure><button type="button" class="link-btn" data-k="${esc(k)}" aria-label="Usar ${esc(k)}"><img src="${esc(ctx.imagem(k, 360))}" alt="" loading="lazy"></button></figure>`).join('')}</div>` :
    empty({ icone: 'image', titulo: 'Nenhuma imagem enviada ainda', texto: 'Envie uma imagem pelo campo de upload do banner.' });
  for (const bt of d.corpo.querySelectorAll('[data-k]')) bt.onclick = () => { escolher(bt.dataset.k); d.fechar(); };
}

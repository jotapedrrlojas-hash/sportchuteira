// Tela "Compre por craque" (Aparência da loja): textos da seção, cards dos jogadores (foto, botão, link, produtos e ordem),
// prévia ao vivo e publicação separada. Usa o mesmo rascunho da Página inicial (sc_home): a posição e o liga/desliga da
// seção continuam lá, em "Seções e ordem". Migração 083 (sem ela, publica junto com a página inicial).
import { esc, icon, badge, cabecalho, carregando, campo, confirmar } from './ui.js';
import { CRAQUES_TEXTOS, CTA_PADRAO, LIMITE_CRAQUES, limparCraques, textoCraques, slugCraque, craqueLink, CRAQUES_LINK, sugerirProdutos } from './craques.mjs';
import { carregarHome } from './home-estado.js';
import { seletorImagem, campoImagem } from './sobre-pagina.js';
import { baseProdutos, escolherProdutos, resumoProdutos } from './seletor-produtos.js';

const semCraques = (l) => JSON.stringify((l || []).filter((s) => s.id !== 'craques'));

export async function craquesPagina(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  const publicado = limparCraques(h.publicado.craques);
  let salvo = limparCraques(h.config.craques);
  let cfg = structuredClone(salvo), aberto = null;
  const info = new Map();
  let base = [];
  try { base = (await baseProdutos(ctx)).itens; for (const p of base) info.set(p.slug, p); } catch { /* mostra o identificador */ }
  if (!ctx.ativo()) return;

  const secao = (c) => c.sections.find((s) => s.id === 'craques') || { active: false };
  const ligada = secao(h.config).active;
  // A seção só vai junto na publicação separada quando ela é a única diferença entre as seções do rascunho e as publicadas.
  const secoesMudaram = JSON.stringify(h.config.sections) !== JSON.stringify(h.publicado.sections);
  const levaSecoes = secoesMudaram && semCraques(h.config.sections) === semCraques(h.publicado.sections);
  const sujo = () => JSON.stringify(limparCraques(cfg)) !== JSON.stringify(salvo) || cfg.players.some((p) => !p.name.trim());
  const pendente = () => JSON.stringify(salvo) !== JSON.stringify(publicado) || levaSecoes;
  ctx.sujo = sujo;

  /** Por que o card não aparece na loja (ou '' se aparece). */
  const motivo = (p) => (!p.active ? 'Oculto' : p.href || p.products.some((x) => info.get(x.slug)?.publicado ?? true) ? '' : 'Falta escolher produtos');
  const produtoInfo = (x) => info.get(x.slug) ?? { slug: x.slug, nome: x.slug };

  const previa = () => {
    const visiveis = cfg.players.filter((p) => p.name && !motivo(p));
    return `<div class="craques-previa"><small>${esc(textoCraques(cfg, 'kicker'))}</small><strong>${esc(textoCraques(cfg, 'title'))}</strong><p>${esc(textoCraques(cfg, 'subtitle'))}</p>` +
      (visiveis.length ? `<div class="craques-previa__lista">${visiveis.map((p) => { const foto = p.image_desktop || p.image_mobile, capa = produtoInfo(p.products[0] ?? {}).capa;
        return `<div class="craques-previa__card${foto ? '' : ' sem-foto'}">${foto || capa ? `<img src="${esc(ctx.imagem(foto || capa, 360))}" alt="" loading="lazy">` : ''}<span><b>${esc(p.name)}</b><em>${esc(p.cta || CTA_PADRAO)}</em></span></div>`; }).join('')}</div>`
        : '<p>Nenhum card pronto: escolha os produtos de pelo menos um jogador.</p>') + '</div>';
  };

  const jogador = (p, i) => {
    const m = motivo(p), n = p.products.length, nome = p.name || 'Novo jogador';
    return `<details class="fieldset craque-edit" data-jogador="${i}"${aberto === p ? ' open' : ''}><summary><span class="thumb">${p.image_desktop || p.image_mobile ? `<img src="${esc(ctx.imagem(p.image_desktop || p.image_mobile, 240))}" alt="">` : icon('image', 18)}</span>` +
      `<span class="grow"><b data-nome>${esc(nome)}</b><small>${n} ${n === 1 ? 'produto' : 'produtos'}</small></span>${m ? badge(m, 'warning') : badge('Pronto', 'success')}` +
      `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${i}:-1"${i === 0 ? ' disabled' : ''} aria-label="Subir ${esc(nome)}">${icon('up', 16)}</button>` +
      `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${i}:1"${i === cfg.players.length - 1 ? ' disabled' : ''} aria-label="Descer ${esc(nome)}">${icon('down', 16)}</button></summary><div class="form">` +
      `<label class="switch"><input type="checkbox" data-ativo="${i}"${p.active ? ' checked' : ''}> Mostrar o card deste jogador</label>` +
      campo('Nome', `<input data-j="${i}:name" maxlength="40" value="${esc(p.name)}" placeholder="Ex.: Endrick">`) +
      campo('Endereço da página', `<input data-j="${i}:slug" maxlength="60" value="${esc(p.slug)}" placeholder="endrick" autocapitalize="off" spellcheck="false">`, `A página fica em ${ctx.loja}/craques/<b data-slug-atual>${esc(p.slug || '…')}</b>. Depois de divulgar o link, evite trocar.`) +
      `<div class="field"><span class="field-label">Produtos da coleção (até ${LIMITE_CRAQUES.produtos})</span><div class="row"><button type="button" class="btn btn--secondary btn--sm" data-produtos="${i}">${icon('plus', 14)} ${n ? 'Alterar produtos' : 'Escolher produtos'}</button>` +
      `<button type="button" class="btn btn--ghost btn--sm" data-sugerir="${i}">${icon('search', 14)} Sugerir pelo nome</button></div>` +
      resumoProdutos(ctx, p.products.map(produtoInfo)) + '<small class="field-help">A ordem de marcação é a ordem na página do jogador. Só produtos publicados aparecem na loja.</small></div>' +
      campoImagem('image_desktop', 'Foto de computador', 'Em pé, proporção 3:4 (ex.: 900×1200). Use só foto com autorização de uso. Sem foto, o card mostra a primeira chuteira da coleção.', p.image_desktop) +
      campoImagem('image_mobile', 'Foto de celular (opcional)', 'Também em pé, 3:4. Vazia: usa a de computador.', p.image_mobile) +
      campo('Texto do botão', `<input data-j="${i}:cta" maxlength="32" value="${esc(p.cta)}" placeholder="${esc(CTA_PADRAO)}">`) +
      campo('Link próprio (opcional)', `<input data-j="${i}:href" maxlength="300" value="${esc(p.href)}" placeholder="${esc(craqueLink(p.slug || 'jogador'))}" autocapitalize="off" spellcheck="false">`, 'Vazio: abre a página do jogador com os produtos acima. Ou um endereço da loja que comece com “/”.') +
      `<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-remover="${i}">${icon('trash', 14)} Remover jogador</button></div></div></details>`;
  };

  const desenhar = () => {
    box.innerHTML = cabecalho('Compre por craque', 'Escolha os jogadores, as fotos e as chuteiras de cada coleção. Nada muda na loja até publicar.',
      `<a class="btn btn--secondary" href="#/home">${icon('home', 16)} Posição na página inicial</a>` +
      `<button type="button" class="btn btn--primary" data-publicar>${icon('check', 16)} Publicar craques</button>`) +
      (ligada ? '' : `<div class="notice notice--warning">${icon('alert', 18)}<div>A seção está desligada na página inicial. Para mostrar, ligue “Compre por craque” em <a href="#/home">Página inicial → Seções e ordem</a> e escolha a posição. Os links abaixo funcionam mesmo com ela desligada.</div></div>`) +
      (secoesMudaram && !levaSecoes ? `<div class="notice notice--warning">${icon('alert', 18)}<div>Há outras mudanças de seções no rascunho da página inicial. Publicar aqui leva só os jogadores; ligar ou mover a seção vai junto quando você publicar a <a href="#/home">Página inicial</a>.</div></div>` : '') +
      '<div class="sobre-aba craques-aba"><div class="sobre-aba__form">' +
      '<section class="card"><div class="card-head"><div><h2>Textos da seção</h2><p>Campo vazio usa o texto padrão.</p></div><span data-situacao></span></div><div class="card-body form">' +
      Object.entries(CRAQUES_TEXTOS).map(([k, [rotulo, max, padrao]]) => campo(rotulo, `<input data-texto="${k}" maxlength="${max}" value="${esc(cfg[k] || '')}" placeholder="${esc(padrao)}">`)).join('') + '</div></section>' +
      '<section class="card"><div class="card-head"><div><h2>Links para banner e menu</h2><p>Cole em Banners → Botão principal · link. Valem depois de publicar.</p></div></div><div class="card-body form">' +
      `<label class="switch"><input type="checkbox" data-menu${cfg.menu === false ? '' : ' checked'}> Mostrar em Coleções, no menu da loja</label><ul class="craques-links">` +
      [[CRAQUES_LINK, 'Todos os craques'], ...cfg.players.filter((p) => p.name && p.slug && !motivo(p)).map((p) => [p.href || craqueLink(p.slug), p.name])].map(([link, nome]) =>
        `<li><span><b>${esc(nome)}</b><span class="mono">${esc(link)}</span></span><button type="button" class="btn btn--secondary btn--sm" data-copiar-link="${esc(link)}" aria-label="Copiar link: ${esc(nome)}">${icon('copy', 14)} Copiar</button></li>`).join('') + '</ul></div></section>' +
      `<section class="card"><div class="card-head"><div><h2>Jogadores</h2><p>A ordem aqui é a ordem dos cards. O card aparece quando tem produto publicado ou link próprio.</p></div></div><div class="card-body stack">` +
      cfg.players.map(jogador).join('') +
      (cfg.players.length < LIMITE_CRAQUES.jogadores ? `<div class="row"><button type="button" class="btn btn--secondary" data-novo>${icon('plus', 16)} Adicionar jogador</button></div>` : '') + '</div></section>' +
      `<div class="sobre-aba__acoes"><button type="button" class="btn btn--primary" data-salvar>${icon('save', 16)} Salvar rascunho</button><button type="button" class="btn btn--ghost btn--sm" data-desfazer>Desfazer alterações</button>` +
      '<small class="field-help">Salvar guarda um rascunho. Publicar leva só esta parte para a loja, em até 1 minuto.</small></div></div>' +
      '<div class="sobre-aba__previa"><section class="card"><div class="card-head"><div><h2>Prévia</h2><p>Como a seção fica na página inicial.</p></div></div><div class="card-body stack"><div data-previa></div>' +
      `<button type="button" class="btn btn--secondary" data-abrir-previa>${icon('eye', 16)} Abrir prévia na loja</button><small class="field-help">Salva o rascunho e abre a página inicial com a seção visível, mesmo desligada.</small></div></section></div></div>`;
    ligar(); atualizar();
  };
  const atualizar = () => {
    box.querySelector('[data-previa]').innerHTML = previa();
    box.querySelector('[data-situacao]').innerHTML = sujo() ? badge('Alterações não salvas', 'warning') : pendente() ? badge('Salvo, falta publicar', 'warning') : badge(ligada ? 'No ar' : 'Publicado, seção desligada', ligada ? 'success' : 'neutral');
    box.querySelector('[data-desfazer]').hidden = !sujo();
    box.querySelector('[data-publicar]').disabled = !sujo() && !pendente();
  };

  const validar = () => {
    const nomes = new Set();
    for (const p of cfg.players) {
      p.name = p.name.trim(); p.slug = slugCraque(p.slug || p.name);
      if (!p.name || !p.slug) throw Error('Dê um nome para cada jogador ou remova o que não for usar.');
      if (nomes.has(p.slug)) throw Error(`Dois jogadores usam o endereço “${p.slug}”. Troque um deles.`);
      nomes.add(p.slug);
      if (p.href && !/^\/(?!\/)[^\s<>"'\\]*$/.test(p.href)) throw Error(`O link de ${p.name} precisa começar com “/” (página da loja).`);
    }
  };
  const salvar = async () => {
    validar();
    const novo = limparCraques(cfg);
    await h.salvar({ ...structuredClone(h.config), craques: novo });
    salvo = novo; cfg = structuredClone(novo); aberto = null; desenhar();
  };

  const ligar = () => {
    for (const el of box.querySelectorAll('[data-texto]')) el.oninput = () => { const v = el.value.trim(); if (v) cfg[el.dataset.texto] = v; else delete cfg[el.dataset.texto]; atualizar(); };
    box.querySelector('[data-menu]').onchange = (e) => { if (e.target.checked) delete cfg.menu; else cfg.menu = false; atualizar(); };
    for (const b of box.querySelectorAll('[data-copiar-link]')) b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.copiarLink); ctx.aviso(`Link copiado: ${b.dataset.copiarLink}`); } catch { ctx.aviso(`Copie o link: ${b.dataset.copiarLink}`); }
    };
    for (const el of box.querySelectorAll('[data-j]')) el.oninput = () => {
      const [i, k] = el.dataset.j.split(':'), p = cfg.players[Number(i)], caixa = el.closest('[data-jogador]');
      const seguia = k === 'name' && (!p.slug || p.slug === slugCraque(p.name)) && !salvo.players.some((x) => x.slug === p.slug);
      p[k] = k === 'slug' ? slugCraque(el.value) : el.value.replace(/\s+/g, ' ').trimStart();
      if (seguia) { p.slug = slugCraque(p.name); caixa.querySelector('[data-j$=":slug"]').value = p.slug; }
      caixa.querySelector('[data-nome]').textContent = p.name || 'Novo jogador';
      caixa.querySelector('[data-slug-atual]').textContent = p.slug || '…';
      atualizar();
    };
    for (const d of box.querySelectorAll('[data-jogador]')) {
      const p = cfg.players[Number(d.dataset.jogador)];
      d.ontoggle = () => { if (d.open) aberto = p; else if (aberto === p) aberto = null; };
      for (const k of ['image_desktop', 'image_mobile']) seletorImagem(d, ctx, h, p, k, atualizar);
      for (const b of d.querySelectorAll('[data-sp-tirar]')) b.onclick = () => { p.products = p.products.filter((x) => x.slug !== b.dataset.spTirar); aberto = p; desenhar(); };
    }
    for (const el of box.querySelectorAll('[data-ativo]')) el.onchange = () => { const p = cfg.players[Number(el.dataset.ativo)]; p.active = el.checked; aberto = p; desenhar(); };
    for (const b of box.querySelectorAll('[data-mover]')) b.onclick = (e) => { e.preventDefault(); const [i, d] = b.dataset.mover.split(':').map(Number), a = cfg.players; [a[i], a[i + d]] = [a[i + d], a[i]]; desenhar(); };
    for (const b of box.querySelectorAll('[data-remover]')) b.onclick = async () => {
      const i = Number(b.dataset.remover), p = cfg.players[i];
      if (p.products.length && !(await confirmar({ titulo: `Remover ${p.name}?`, texto: 'O card e a página do jogador saem da loja quando você publicar. Os produtos continuam no catálogo.', ok: 'Remover', perigo: true }))) return;
      cfg.players.splice(i, 1); desenhar();
    };
    const escolher = async (p, selecionados, titulo) => {
      const r = await escolherProdutos(ctx, { titulo, subtitulo: 'Marque os produtos da coleção deste jogador. A ordem de marcação é a ordem na página.', selecionados, max: LIMITE_CRAQUES.produtos, publicados: true });
      if (!r) return;
      // Guarda o ID (migração 083) e o identificador; produto já ligado mantém o ID que tinha.
      const antes = new Map(p.products.map((x) => [x.slug, x.id]));
      for (const x of r) if (!info.has(x.slug)) info.set(x.slug, x);
      p.products = r.map((x) => { const id = info.get(x.slug)?.id ?? antes.get(x.slug); return { ...(id ? { id } : {}), slug: x.slug }; });
      aberto = p; desenhar();
    };
    for (const b of box.querySelectorAll('[data-produtos]')) b.onclick = () => { const p = cfg.players[Number(b.dataset.produtos)]; return escolher(p, p.products.map((x) => x.slug), 'Produtos de ' + (p.name || 'jogador')); };
    for (const b of box.querySelectorAll('[data-sugerir]')) b.onclick = () => {
      const p = cfg.players[Number(b.dataset.sugerir)], s = sugerirProdutos(p, base);
      if (!s.length) return ctx.aviso(`Nenhum outro produto publicado cita ${p.name || 'o jogador'} no nome. Use “Escolher produtos”.`, 'info');
      return escolher(p, [...p.products.map((x) => x.slug), ...s.map((x) => x.slug)].slice(0, LIMITE_CRAQUES.produtos), `Sugestões para ${p.name}: confira e confirme`);
    };
    box.querySelector('[data-novo]')?.addEventListener('click', () => {
      aberto = { slug: '', name: '', active: true, cta: '', href: '', image_desktop: '', image_mobile: '', products: [] };
      cfg.players.push(aberto); desenhar(); box.querySelector(`[data-j="${cfg.players.length - 1}:name"]`)?.focus();
    });
    box.querySelector('[data-desfazer]').onclick = () => { cfg = structuredClone(salvo); aberto = null; desenhar(); };
    const bs = box.querySelector('[data-salvar]');
    bs.onclick = () => carregando(bs, async () => { try { await salvar(); ctx.aviso('Rascunho salvo. Abra a prévia e publique quando estiver pronto.'); } catch (e) { ctx.falha(e); } });
    const bp = box.querySelector('[data-abrir-previa]');
    bp.onclick = () => carregando(bp, async () => { try { if (sujo() || !h.previa) await salvar(); window.open(h.linkPrevia() + '?craques=1#craques', '_blank', 'noopener'); } catch (e) { ctx.falha(e); } });
    const pub = box.querySelector('[data-publicar]');
    pub.onclick = () => carregando(pub, async () => {
      try { validar(); } catch (e) { return ctx.falha(e); }
      if (!(await confirmar({ titulo: 'Publicar “Compre por craque”?', texto: `Jogadores, fotos, textos e produtos vão para a loja em até 1 minuto${levaSecoes ? ', junto com a posição da seção' : ''}. O resto do rascunho da página inicial continua esperando.`, ok: 'Publicar craques' }))) return;
      try {
        if (sujo()) await salvar();
        await h.publicarParte('craques', ...(levaSecoes ? ['sections'] : []));
        ctx.sujo = null; ctx.aviso('“Compre por craque” publicado.'); ctx.recarregar();
      } catch (e) {
        ctx.falha(/Ação inválida|Parte inválida/.test(e.message) ? Error('O rascunho foi salvo. Para publicar só os craques, rode a migração 083_compre_por_craque.sql no Supabase; sem ela, publique pela Página inicial.') : e);
      }
    });
  };
  desenhar();
}

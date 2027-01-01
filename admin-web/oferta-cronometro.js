// Tela "Oferta com cronômetro" (Aparência da loja): banner, texto e contagem regressiva em uma seção da página inicial
// e, se marcado, na página de Ofertas. Usa o mesmo rascunho da página inicial (sc_home → flash_offer), sem migração nova.
// A loja revalida tudo (server/vitrine-data.mjs → normalizeFlashOffer) e tira a seção do ar na data de término.
import { esc, icon, badge, cabecalho, campo, carregando, confirmar } from './ui.js';
import { carregarHome, barraPublicacao, ligarBarra, novaOferta, paraLocal, deLocal } from './home-estado.js';
import { biblioteca, destinosCom } from './banners.js';
import { resumoDiferencas } from './vitrine-diff.mjs';

const LINK = /^\/(?!\/)[^\s<>"'\\]*$/;
const IMAGENS = [['image_key', 'Banner (computador e celular)', '1500×500'], ['image_mobile', 'Banner só para o celular (opcional)', '1000×600']];
/** Atalhos de término: sempre às 23:59 do dia escolhido. */
const ATALHOS = [['Hoje', () => 0], ['Amanhã', () => 1], ['Domingo', () => (7 - new Date().getDay()) % 7], ['7 dias', () => 7]];
const fimDoDia = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); d.setHours(23, 59, 0, 0); return d.toISOString(); };

/** Situação da oferta para o selo (exportada para os testes). */
export function situacaoOferta(o, agora = Date.now()) {
  if (!o || !(o.title || o.image_key || o.image_mobile)) return ['Sem conteúdo', 'neutral'];
  if (!o.active) return ['Desligada', 'neutral'];
  if (o.ends_at && Date.parse(o.ends_at) <= agora) return ['Encerrada', 'danger'];
  return ['Ativa', 'success'];
}
/** Primeiro problema que impede salvar, ou ''. */
export function erroOferta(o, agora = Date.now()) {
  if (!o.title && !o.image_key && !o.image_mobile) return 'Envie um banner ou escreva um título.';
  if (!LINK.test(o.href)) return 'O link precisa ser uma página da loja, começando com “/”.';
  if (o.active && o.ends_at && Date.parse(o.ends_at) <= agora) return 'A data de término já passou. Escolha uma nova data ou desligue a oferta.';
  return '';
}

const medir = (src) => new Promise((ok) => { const im = new Image(); im.onload = () => ok([im.naturalWidth, im.naturalHeight]); im.onerror = () => ok([0, 0]); im.src = src; });

export async function ofertaCronometro(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  const o = { ...novaOferta(), ...(h.config.flash_offer || {}) };
  const inicial = JSON.stringify(o);
  const secaoOculta = h.config.sections.find((s) => s.id === 'oferta-tempo')?.active === false;
  const sujo = () => JSON.stringify(o) !== inicial;
  ctx.sujo = sujo;

  box.innerHTML = cabecalho('Oferta com cronômetro', 'Banner, texto e contagem regressiva em uma seção da loja. Quando o tempo acaba, a seção some sozinha.',
    `<a class="btn btn--secondary" href="#/home">${icon('home', 16)} Mudar a posição na página</a>`) +
    (secaoOculta ? `<div class="notice notice--warning">${icon('alert', 18)}<div>A seção está oculta na Página inicial. Ao salvar com a oferta ligada, ela volta a aparecer.</div></div>` : '') +
    '<form class="oferta-aba" novalidate><div class="stack">' +
    '<section class="card"><div class="card-head"><div><h2>Banner</h2><p>Aparece inteiro, sem cortes. JPG, PNG ou WebP até 5 MB.</p></div><span data-situacao></span></div><div class="card-body form">' +
    `<label class="switch"><input type="checkbox" data-campo="active"${o.active ? ' checked' : ''}> <b>Mostrar na loja</b></label>` +
    IMAGENS.map(([k, rotulo, tam]) => `<div class="upload"><span class="field-label">${rotulo} · sugestão ${tam}</span><div class="dropzone oferta-drop" data-drop="${k}"></div>` +
      `<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-biblioteca="${k}">${icon('image', 15)} Escolher da biblioteca</button><button type="button" class="btn btn--ghost btn--sm" data-limpar="${k}">${icon('close', 15)} Remover</button></div></div>`).join('') + '</div></section>' +
    '<section class="card"><div class="card-head"><div><h2>Texto e link</h2></div></div><div class="card-body form">' +
    campo('Título', `<input data-campo="title" maxlength="60" value="${esc(o.title)}" placeholder="Ofertas por tempo limitado 🚨">`, 'Aparece em maiúsculas, acima do cronômetro.') +
    campo('Texto (opcional)', `<textarea data-campo="text" maxlength="160" rows="2">${esc(o.text)}</textarea>`) +
    `<datalist id="oferta-destinos">${destinosCom(h.config).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</datalist><div class="form-grid">` +
    campo('Ao tocar, abrir', `<input data-campo="href" list="oferta-destinos" maxlength="300" value="${esc(o.href)}" placeholder="/catalogo?promocao=1">`, 'Página da loja, começando com “/”.') +
    campo('Botão (opcional)', `<input data-campo="label" maxlength="32" value="${esc(o.label)}" placeholder="Ver ofertas">`, 'Vazio = sem botão.') + '</div></div></section>' +
    '<section class="card"><div class="card-head"><div><h2>Cronômetro</h2><p>Use a data em que a oferta termina de verdade. Sem data, a seção aparece sem contagem.</p></div></div><div class="card-body form">' +
    campo('Termina em', `<input type="datetime-local" data-campo="ends_at" value="${esc(paraLocal(o.ends_at))}">`) +
    `<div class="row">${ATALHOS.map(([t], i) => `<button type="button" class="btn btn--secondary btn--sm" data-atalho="${i}">${t}${t === '7 dias' ? '' : ' 23:59'}</button>`).join('')}<button type="button" class="btn btn--ghost btn--sm" data-sem-fim>Sem contagem</button></div>` +
    `<label class="check"><input type="checkbox" data-campo="in_offers"${o.in_offers ? ' checked' : ''}> Mostrar também na página de Ofertas</label>` +
    '<p class="field-help">O cronômetro não muda preços. O desconto vem das Promoções: use a mesma data de término.</p></div></section>' +
    `<p class="text-danger" data-erro role="alert"></p><div class="oferta-aba__acoes"><button type="submit" class="btn btn--primary" data-acao="publicar">${icon('check', 16)} Salvar e publicar</button><button type="submit" class="btn btn--secondary" data-acao="salvar">Salvar no rascunho</button></div>` +
    '</div><section class="card"><div class="card-head"><div><h2>Prévia</h2></div></div><div class="card-body" data-previa></div></section></form>' + barraPublicacao(h);

  const f = box.querySelector('form'), el = (k) => f.querySelector(`[data-campo="${k}"]`);
  const contagem = () => {
    const s = Math.max(0, Math.floor((Date.parse(o.ends_at) - Date.now()) / 1000)), p = (n) => String(n).padStart(2, '0');
    const dias = Math.floor(s / 86400);
    return [...(dias ? [[p(dias), 'Dias']] : []), [p(Math.floor(s % 86400 / 3600)), 'Horas'], [p(Math.floor(s % 3600 / 60)), 'Min'], [p(s % 60), 'Seg']].map(([n, t]) => `<span><b>${n}</b><small>${t}</small></span>`).join('');
  };
  const previa = () => {
    const [st, tom] = situacaoOferta(o), img = o.image_mobile || o.image_key;
    f.querySelector('[data-situacao]').innerHTML = badge(st, tom);
    f.querySelector('[data-previa]').innerHTML = `<div class="oferta-crono">${img ? `<img src="${esc(ctx.imagem(img, 720))}" alt="">` : ''}${o.title ? `<b class="oferta-crono__titulo">${esc(o.title)}</b>` : ''}${o.text ? `<p>${esc(o.text)}</p>` : ''}` +
      `${o.ends_at ? `<div class="oferta-crono__tempo" data-tempo>${contagem()}</div>` : ''}${o.label ? `<span class="oferta-previa__botao">${esc(o.label)}</span>` : ''}</div>`;
    for (const b of box.querySelectorAll('[data-publicar],[data-descartar],[data-publicar-parte]')) b.disabled = sujo();
  };
  const guardar = async (k, chave) => {
    const [w, a] = chave ? await medir(ctx.imagem(chave, 1000)) : [0, 0];
    const pre = k === 'image_key' ? 'image' : 'mobile';
    Object.assign(o, { [k]: chave, [pre + '_w']: w, [pre + '_h']: a });
    if (ctx.ativo()) { desenharDrop(k); previa(); }
  };
  const enviar = async (k, arquivo) => {
    if (!arquivo) return;
    f.querySelector(`[data-drop="${k}"]`).innerHTML = '<b>Enviando imagem…</b>';
    try { await guardar(k, await ctx.enviarFoto('banners', arquivo)); } catch (e) { ctx.falha(e); desenharDrop(k); }
  };
  function desenharDrop(k) {
    const z = f.querySelector(`[data-drop="${k}"]`);
    z.classList.toggle('has-image', Boolean(o[k]));
    z.innerHTML = (o[k] ? `<img src="${esc(ctx.imagem(o[k], 720))}" alt="Banner atual">` : `${icon('upload', 24)}<b>Arraste a imagem ou clique para enviar</b><span>JPG, PNG ou WebP · até 5 MB</span>`) +
      `<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Enviar banner">`;
    z.querySelector('input').onchange = (e) => enviar(k, e.target.files[0]);
    z.ondragover = (e) => { e.preventDefault(); z.classList.add('is-over'); };
    z.ondragleave = () => z.classList.remove('is-over');
    z.ondrop = (e) => { e.preventDefault(); z.classList.remove('is-over'); enviar(k, e.dataTransfer.files[0]); };
  }

  for (const c of f.querySelectorAll('[data-campo]')) c.oninput = () => {
    const k = c.dataset.campo;
    o[k] = c.type === 'checkbox' ? c.checked : k === 'ends_at' ? deLocal(c.value) : c.value.replace(/\s+/g, ' ').trim();
    previa();
  };
  const termino = (iso) => { o.ends_at = iso; el('ends_at').value = paraLocal(iso); previa(); };
  for (const b of f.querySelectorAll('[data-atalho]')) b.onclick = () => termino(fimDoDia(ATALHOS[Number(b.dataset.atalho)][1]()));
  f.querySelector('[data-sem-fim]').onclick = () => termino('');
  for (const b of f.querySelectorAll('[data-limpar]')) b.onclick = () => guardar(b.dataset.limpar, '');
  for (const b of f.querySelectorAll('[data-biblioteca]')) b.onclick = () => biblioteca(ctx, h, (chave) => guardar(b.dataset.biblioteca, chave));

  f.onsubmit = (e) => {
    e.preventDefault();
    const botao = e.submitter, erro = erroOferta(o);
    f.querySelector('[data-erro]').textContent = erro;
    if (erro) return;
    carregando(botao, async () => {
      // Publicar leva o rascunho inteiro: avisa quando há outras mudanças esperando.
      const outras = h.diferencas.filter((d) => d.parte !== 'flash_offer');
      if (botao.dataset.acao === 'publicar' && outras.length && !(await confirmar({ titulo: 'Publicar também as outras mudanças?', texto: 'O rascunho tem outras alterações que vão junto para a loja: ' + resumoDiferencas(outras), ok: 'Publicar tudo' }))) return;
      const c = structuredClone(h.config);
      c.flash_offer = { ...o };
      const s = c.sections.find((x) => x.id === 'oferta-tempo');
      if (o.active && s) s.active = true;
      try {
        await h.salvar(c);
        if (botao.dataset.acao === 'publicar') { await h.publicar(); ctx.aviso('Oferta publicada! A loja atualiza em até 1 minuto.'); }
        else ctx.aviso('Oferta salva no rascunho. Confira a prévia e publique.');
        ctx.sujo = null; ctx.recarregar();
      } catch (err) { ctx.falha(err); }
    });
  };
  for (const [k] of IMAGENS) desenharDrop(k);
  ligarBarra(box, h, ctx);
  previa();
  const relogio = setInterval(() => {
    if (!f.isConnected) return clearInterval(relogio);
    const t = f.querySelector('[data-tempo]'); if (t) t.innerHTML = contagem();
  }, 1000);
}

// Aba "Página Sobre nós" (Aparência da loja): edita o hero e o conteúdo da /sobre (título, subtítulo, texto,
// imagens de desktop/celular e os dois botões) com prévia ao vivo, e publica só a /sobre — reusando o
// rascunho/prévia/publicar de sc_home, do mesmo jeito que Configurações → Checkout. Migração 071.
import { esc, icon, badge, cabecalho, carregando, campo, confirmar, dataHora } from './ui.js';
import { SOBRE_TEXTOS, textosSobre, limparSobre, sobreBtn1Href } from './sobre-textos.mjs';
import { carregarHome } from './home-estado.js';
import { biblioteca } from './banners.js';

const CAMPOS_TEXTO = ['title', 'subtitle', 'text'];

/** Campo de texto (input ou textarea) com o padrão de hoje como placeholder. */
const campoTexto = (k, valor) => {
  const [rotulo, max, padrao] = SOBRE_TEXTOS[k];
  const ctrl = k === 'text'
    ? `<textarea data-chave="${k}" maxlength="${max}" rows="4" placeholder="${esc(padrao)}">${esc(valor || '')}</textarea>`
    : `<input data-chave="${k}" maxlength="${max}" value="${esc(valor || '')}" placeholder="${esc(padrao)}">`;
  return campo(rotulo, ctrl, 'Vazio usa o texto padrão de hoje.');
};

/** Prévia ao vivo do hero da /sobre com os textos e a imagem atuais. */
const previa = (t, cfg, ctx) => {
  const img = cfg.image_desktop ? ctx.imagem(cfg.image_desktop, 720) : '';
  return `<div class="sobre-previa${img ? ' tem-foto' : ''}">` +
    (img ? `<img class="sobre-previa__foto" src="${esc(img)}" alt="" loading="lazy">` : '') +
    '<span class="sobre-previa__shade" aria-hidden="true"></span>' +
    '<div class="sobre-previa__corpo">' +
    '<span class="sobre-previa__kicker">Sobre nós</span>' +
    `<strong class="sobre-previa__titulo">${esc(t.title)}</strong>` +
    `<span class="sobre-previa__sub">${esc(t.subtitle)}</span>` +
    `<span class="sobre-previa__texto">${esc(t.text)}</span>` +
    `<span class="sobre-previa__acoes"><span class="sobre-previa__btn sobre-previa__btn--1">${esc(t.btn1_label)}</span>` +
    `<span class="sobre-previa__btn sobre-previa__btn--2">${esc(t.btn2_label)}</span></span>` +
    '</div></div>';
};

/** Seletor de imagem (enviar, escolher da biblioteca, remover) com prévia; grava em cfg[chave]. */
export function seletorImagem(box, ctx, h, cfg, chave, atualizar) {
  const campoRaiz = box.querySelector(`[data-img="${chave}"]`);
  const preview = campoRaiz.querySelector('[data-img-preview]');
  const input = campoRaiz.querySelector('[data-chave-img]');
  const remover = campoRaiz.querySelector('[data-img-remover]');
  const pintar = () => {
    const k = cfg[chave];
    preview.innerHTML = k ? `<img src="${esc(ctx.imagem(k, 720))}" alt="" loading="lazy">` : '<span class="field-help">Nenhuma imagem escolhida.</span>';
    remover.hidden = !k;
  };
  const definir = (k) => { if (k) cfg[chave] = k; else delete cfg[chave]; if (input) input.value = k || ''; pintar(); atualizar(); };
  pintar();
  const upload = campoRaiz.querySelector('[data-img-upload]');
  if (upload) upload.onchange = async () => {
    const f = upload.files && upload.files[0];
    if (!f) return;
    try { definir(await ctx.enviarFoto('banners', f)); ctx.aviso('Imagem enviada.'); }
    catch (e) { ctx.falha(e); } finally { upload.value = ''; }
  };
  campoRaiz.querySelector('[data-img-biblioteca]').onclick = () => biblioteca(ctx, h, definir);
  remover.onclick = () => definir('');
  if (input) input.oninput = () => { const v = input.value.trim(); if (v) cfg[chave] = v; else delete cfg[chave]; pintar(); atualizar(); };
}

export const campoImagem = (chave, titulo, ajuda, valor) =>
  `<fieldset class="sobre-img" data-img="${chave}"><legend>${esc(titulo)}</legend>` +
  `<p class="field-help">${esc(ajuda)}</p>` +
  '<div class="banner-editor"><div class="banner-editor__preview" data-img-preview></div>' +
  `<div class="banner-editor__acoes"><label class="btn btn--secondary btn--sm">${icon('upload', 14)} Enviar imagem<input type="file" accept="image/jpeg,image/png,image/webp" data-img-upload hidden></label>` +
  `<button type="button" class="btn btn--ghost btn--sm" data-img-biblioteca>${icon('image', 14)} Escolher enviada</button>` +
  `<button type="button" class="btn btn--ghost btn--sm" data-img-remover${valor ? '' : ' hidden'}>${icon('close', 14)} Remover</button></div>` +
  campo('Chave da imagem', `<input data-chave-img maxlength="200" value="${esc(valor || '')}" placeholder="Chave de uma imagem já enviada à loja" autocapitalize="off" spellcheck="false">`, 'Envie, escolha uma imagem já enviada, ou cole a chave.') +
  '</div></fieldset>';

export async function sobrePagina(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  const linkLoja = ctx.loja + '/sobre';
  const publicado = limparSobre(h.publicado?.about_page);
  let salvo = limparSobre(h.config?.about_page); // rascunho, se houver; senão o publicado
  let cfg = structuredClone(salvo);
  let inicial = JSON.stringify(salvo);
  const sujo = () => JSON.stringify(limparSobre(cfg)) !== inicial;
  const pendentePublicar = () => JSON.stringify(salvo) !== JSON.stringify(publicado);
  const pendente = () => sujo() || pendentePublicar();
  ctx.sujo = sujo;

  box.innerHTML = cabecalho('Página Sobre nós',
    'Edite o topo (hero) e o conteúdo da página /sobre: título, subtítulo, texto institucional, as fotos de computador e celular e os dois botões. A seção inferior (entrega, trocas e atendimento) usa sozinha os dados reais da loja. A seção “Nossa história” da página inicial acompanha a foto, o título e o texto daqui. O visual de hoje continua até você publicar.',
    `<button type="button" class="btn btn--secondary" data-copiar>${icon('copy', 16)} Copiar link</button>` +
    `<a class="btn btn--ghost" href="${esc(linkLoja)}" target="_blank" rel="noopener">${icon('external', 16)} Ver página</a>` +
    `<button type="button" class="btn btn--primary" data-publicar>${icon('check', 16)} Publicar página Sobre</button>`) +
    '<div class="sobre-aba">' +
      '<div class="sobre-aba__form">' +
        '<section class="card"><div class="card-head"><div><h2>Topo da página</h2><p>Título, subtítulo e texto do hero.</p></div><span data-situacao></span></div><div class="card-body form">' +
          CAMPOS_TEXTO.map((k) => campoTexto(k, cfg[k])).join('') +
        '</div></section>' +
        '<section class="card"><div class="card-head"><div><h2>Imagens do hero</h2><p>Foto real autorizada (biblioteca de imagens da loja). Sem imagem, o hero usa o fundo azul-marinho.</p></div></div><div class="card-body form">' +
          campoImagem('image_desktop', 'Imagem de computador', 'Horizontal, de preferência com o produto à direita (o texto fica à esquerda, sobre o escurecimento).', cfg.image_desktop) +
          campoImagem('image_mobile', 'Imagem de celular (opcional)', 'Mais quadrada/vertical, para não cortar o produto no celular. Vazia: usa a de computador.', cfg.image_mobile) +
        '</div></section>' +
        '<section class="card"><div class="card-head"><div><h2>Botões</h2><p>Dois botões abaixo do texto.</p></div></div><div class="card-body form">' +
          campo(SOBRE_TEXTOS.btn1_label[0], `<input data-chave="btn1_label" maxlength="${SOBRE_TEXTOS.btn1_label[1]}" value="${esc(cfg.btn1_label || '')}" placeholder="${esc(SOBRE_TEXTOS.btn1_label[2])}">`) +
          campo('Botão 1 — link', `<input data-chave="btn1_href" maxlength="300" value="${esc(cfg.btn1_href || '')}" placeholder="/catalogo" autocapitalize="off" spellcheck="false">`, 'Link interno da loja (começa com "/"). Vazio: /catalogo.') +
          campo(SOBRE_TEXTOS.btn2_label[0], `<input data-chave="btn2_label" maxlength="${SOBRE_TEXTOS.btn2_label[1]}" value="${esc(cfg.btn2_label || '')}" placeholder="${esc(SOBRE_TEXTOS.btn2_label[2])}">`) +
          campo('Botão 2 — link', `<input data-chave="btn2_href" maxlength="300" value="${esc(cfg.btn2_href || '')}" placeholder="Atendimento da loja (WhatsApp)" autocapitalize="off" spellcheck="false">`, 'Vazio: usa o atendimento real da loja (WhatsApp; sem WhatsApp, a página de contato). Ou um link interno da loja ("/contato").') +
        '</div></section>' +
        '<div class="sobre-aba__acoes">' +
          `<button type="button" class="btn btn--primary" data-salvar>${icon('save', 16)} Salvar rascunho</button>` +
          `<button type="button" class="btn btn--ghost btn--sm" data-desfazer hidden>${icon('close', 14)} Desfazer alterações</button>` +
          `<button type="button" class="btn btn--ghost btn--sm" data-descartar hidden>Descartar rascunho (voltar ao publicado)</button>` +
          `<small class="field-help">Salvar guarda um rascunho (não muda a loja). Publicar aplica só a /sobre, em até 1 minuto.${h.publicadoEm ? ` Última publicação da vitrine: ${esc(dataHora(h.publicadoEm))}.` : ''}</small>` +
        '</div>' +
      '</div>' +
      '<div class="sobre-aba__previa"><section class="card"><div class="card-head"><div><h2>Prévia</h2><p>Topo da /sobre com os textos e a imagem atuais.</p></div></div>' +
        '<div class="card-body"><div data-previa></div>' +
        `<button type="button" class="btn btn--secondary" data-abrir-previa>${icon('eye', 16)} Abrir prévia em nova aba</button>` +
        '<small class="field-help" data-previa-aviso hidden>Há alterações não salvas: ao abrir a prévia, o rascunho é salvo primeiro.</small>' +
        '</div></section></div>' +
    '</div>';

  const situacao = box.querySelector('[data-situacao]');
  const previaAviso = box.querySelector('[data-previa-aviso]');
  const atualizar = () => {
    box.querySelector('[data-previa]').innerHTML = previa(textosSobre(cfg), cfg, ctx);
    situacao.innerHTML = sujo() ? badge('Alterações não publicadas', 'warning') : pendentePublicar() ? badge('Salvo, falta publicar', 'warning') : badge('No ar', 'success');
    box.querySelector('[data-desfazer]').hidden = !sujo();
    box.querySelector('[data-descartar]').hidden = !h.temRascunho;
    box.querySelector('[data-publicar]').disabled = !pendente();
    previaAviso.hidden = !sujo();
  };

  for (const inp of box.querySelectorAll('[data-chave]')) inp.oninput = () => {
    const v = inp.value.replace(/\s+/g, ' ').trim();
    if (v) cfg[inp.dataset.chave] = v; else delete cfg[inp.dataset.chave];
    atualizar();
  };
  seletorImagem(box, ctx, h, cfg, 'image_desktop', atualizar);
  seletorImagem(box, ctx, h, cfg, 'image_mobile', atualizar);

  box.querySelector('[data-copiar]').onclick = async () => {
    try { await navigator.clipboard.writeText(linkLoja); ctx.aviso('Link da /sobre copiado.'); } catch { prompt('Copie o link:', linkLoja); }
  };

  const salvarRascunho = async () => {
    await h.salvar({ ...structuredClone(h.config), about_page: limparSobre(cfg) });
    salvo = limparSobre(cfg); inicial = JSON.stringify(salvo); // novo ponto de partida: "salvo, falta publicar"
    atualizar();
  };
  const botaoSalvar = box.querySelector('[data-salvar]');
  botaoSalvar.onclick = () => carregando(botaoSalvar, async () => {
    try { await salvarRascunho(); ctx.aviso('Rascunho salvo. Use "Abrir prévia" para ver.'); } catch (e) { ctx.falha(e); }
  });
  box.querySelector('[data-desfazer]').onclick = () => { cfg = structuredClone(salvo); sobrePagina(box, ctx); };
  const desc = box.querySelector('[data-descartar]');
  desc.onclick = () => carregando(desc, async () => {
    if (!(await confirmar({ titulo: 'Descartar o rascunho?', texto: 'As alterações não publicadas (Sobre, página inicial e banners) voltam ao que está publicado. A loja continua igual.', ok: 'Descartar', perigo: true }))) return;
    try { await h.descartar(); ctx.aviso('Rascunho descartado.', 'info'); ctx.recarregar(); } catch (e) { ctx.falha(e); }
  });
  const abrirPrevia = () => { if (h.previa) window.open(`${ctx.loja}/previa-sobre/${h.previa}`, '_blank', 'noopener'); };
  box.querySelector('[data-abrir-previa]').onclick = async () => {
    if (sujo() || !h.previa) { try { await salvarRascunho(); } catch (e) { return ctx.falha(e); } }
    abrirPrevia();
  };
  const publicar = box.querySelector('[data-publicar]');
  publicar.onclick = () => carregando(publicar, async () => {
    if (!(await confirmar({ titulo: 'Publicar a página Sobre?', texto: 'O conteúdo da /sobre (e a seção “Nossa história” da página inicial) vai para a loja em até 1 minuto. O resto do rascunho (página inicial, banners) continua esperando.', ok: 'Publicar página Sobre' }))) return;
    try {
      if (sujo()) await salvarRascunho();
      await h.publicarParte('about_page');
      ctx.sujo = null; ctx.aviso('Página Sobre publicada.'); ctx.recarregar();
    } catch (e) {
      ctx.falha(/Ação inválida|Parte inválida/.test(e.message) ? Error('Rode a migração 071_sobre_publicavel.sql no Supabase para publicar só a /sobre.') : e);
    }
  });

  atualizar();
}

// Aba "Área do cliente" (Clientes): banner e textos da entrada, textos de atendimento e quais módulos aparecem em /minha-conta.
// Reusa o rascunho/prévia/publicar de sc_home, como a Página Sobre nós. Migração 080 (publicar só esta parte: 'account_page').
import { esc, icon, badge, cabecalho, carregando, campo, confirmar, dataHora } from './ui.js';
import { CONTA_TEXTOS, CONTA_MODULOS, limparConta, moduloLigado } from './conta-textos.mjs';
import { carregarHome } from './home-estado.js';
import { seletorImagem, campoImagem } from './sobre-pagina.js';

const campoTexto = (k, valor) => {
  const [rotulo, max, padrao, longo] = CONTA_TEXTOS[k];
  return campo(rotulo, longo ? `<textarea data-chave="${k}" maxlength="${max}" rows="3" placeholder="${esc(padrao)}">${esc(valor || '')}</textarea>`
    : `<input data-chave="${k}" maxlength="${max}" value="${esc(valor || '')}" placeholder="${esc(padrao)}">`, 'Vazio usa o texto padrão.');
};
const cartao = (titulo, texto, corpo, extra = '') => `<section class="card"><div class="card-head"><div><h2>${titulo}</h2><p>${texto}</p></div>${extra}</div><div class="card-body form">${corpo}</div></section>`;

export async function contaPagina(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  const link = ctx.loja + '/minha-conta';
  const publicado = limparConta(h.publicado?.account_page);
  let salvo = limparConta(h.config?.account_page); // rascunho, se houver; senão o publicado
  const cfg = structuredClone(salvo);
  const sujo = () => JSON.stringify(limparConta(cfg)) !== JSON.stringify(salvo);
  const pendentePublicar = () => JSON.stringify(salvo) !== JSON.stringify(publicado);
  ctx.sujo = sujo;

  box.innerHTML = cabecalho('Área do cliente',
    'Banner e textos da entrada e os módulos que aparecem em /minha-conta. Nada muda na loja até você publicar.',
    `<a class="btn btn--ghost" href="${esc(link)}" target="_blank" rel="noopener">${icon('external', 16)} Ver página</a>` +
    `<button type="button" class="btn btn--primary" data-publicar>${icon('check', 16)} Publicar área do cliente</button>`) +
    '<div class="sobre-aba"><div class="sobre-aba__form">' +
      cartao('Entrada', 'Tela em que o cliente digita o e-mail.', ['login_title', 'login_subtitle', 'login_button'].map((k) => campoTexto(k, cfg[k])).join('') +
        campoImagem('image', 'Banner da entrada', 'Foto esportiva horizontal, sem texto. Vazio: usa a foto da página Sobre nós e, sem ela, o fundo azul-marinho.', cfg.image), '<span data-situacao></span>') +
      cartao('Textos do atendimento', 'Aparecem acima dos formulários da conta.', ['help_text', 'exchange_text'].map((k) => campoTexto(k, cfg[k])).join('')) +
      '<div class="sobre-aba__acoes">' +
        `<button type="button" class="btn btn--primary" data-salvar>${icon('save', 16)} Salvar rascunho</button>` +
        `<button type="button" class="btn btn--ghost btn--sm" data-desfazer hidden>${icon('close', 14)} Desfazer alterações</button>` +
        `<button type="button" class="btn btn--secondary" data-previa>${icon('eye', 16)} Abrir prévia da entrada</button>` +
        `<small class="field-help">Abrir a prévia salva o rascunho primeiro. Publicar vale em até 1 minuto.${h.publicadoEm ? ` Última publicação da vitrine: ${esc(dataHora(h.publicadoEm))}.` : ''}</small>` +
      '</div>' +
    '</div><div class="sobre-aba__previa">' +
      cartao('Módulos', 'Desligar esconde o módulo; o que o cliente já salvou não é apagado. "Meus pedidos" e "Configurações" ficam sempre ligados.',
        Object.entries(CONTA_MODULOS).map(([k, [nome, texto]]) => `<div><label class="switch"><input type="checkbox" data-modulo="${k}"${moduloLigado(cfg, k) ? ' checked' : ''}> ${esc(nome)}</label><p class="field-help">${esc(texto)}</p></div>`).join('')) +
    '</div></div>';

  const $ = (s) => box.querySelector(s);
  const atualizar = () => {
    $('[data-situacao]').innerHTML = sujo() ? badge('Alterações não salvas', 'warning') : pendentePublicar() ? badge('Salvo, falta publicar', 'warning') : badge('No ar', 'success');
    $('[data-desfazer]').hidden = !sujo();
    $('[data-publicar]').disabled = !(sujo() || pendentePublicar());
  };
  for (const inp of box.querySelectorAll('[data-chave]')) inp.oninput = () => { cfg[inp.dataset.chave] = inp.value; atualizar(); };
  for (const inp of box.querySelectorAll('[data-modulo]')) inp.onchange = () => { cfg.off = [...box.querySelectorAll('[data-modulo]')].filter((x) => !x.checked).map((x) => x.dataset.modulo); atualizar(); };
  seletorImagem(box, ctx, h, cfg, 'image', atualizar);

  const salvarRascunho = async () => { const novo = limparConta(cfg); await h.salvar({ ...structuredClone(h.config), account_page: novo }); salvo = novo; atualizar(); };
  $('[data-salvar]').onclick = (e) => carregando(e.currentTarget, async () => { try { await salvarRascunho(); ctx.aviso('Rascunho salvo.'); } catch (err) { ctx.falha(err); } });
  $('[data-desfazer]').onclick = () => { ctx.sujo = null; contaPagina(box, ctx); };
  $('[data-previa]').onclick = async () => {
    if (sujo() || !h.previa) { try { await salvarRascunho(); } catch (err) { return ctx.falha(err); } }
    return window.open(`${ctx.loja}/previa-conta/${h.previa}`, '_blank', 'noopener');
  };
  $('[data-publicar]').onclick = (e) => carregando(e.currentTarget, async () => {
    if (!(await confirmar({ titulo: 'Publicar a área do cliente?', texto: 'Banner, textos e módulos vão para a loja em até 1 minuto. O resto do rascunho (página inicial, banners) continua esperando.', ok: 'Publicar' }))) return;
    try {
      if (sujo()) await salvarRascunho();
      await h.publicarParte('account_page');
      ctx.sujo = null; ctx.aviso('Área do cliente publicada.'); ctx.recarregar();
    } catch (err) { ctx.falha(/Ação inválida|Parte inválida/.test(err.message) ? Error('Rode a migração 080_area_cliente.sql no Supabase para publicar a área do cliente.') : err); }
  });
  atualizar();
}

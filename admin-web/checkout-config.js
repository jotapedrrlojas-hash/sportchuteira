// Aba "Configurações → Checkout": edita textos e aparência do checkout (finalização, Pix/cartão, pós-compra)
// com prévia ao vivo em dados fictícios, e publica só o checkout — reusando o rascunho/prévia/publicar de sc_home.
import { esc, icon, badge, cabecalho, carregando, campo, confirmar, dataHora } from './ui.js';
import { CAMPOS_TEXTO, ESTILOS_BOTAO, OPCIONAIS, RESUMO_POSICOES, LAYOUTS, limparCheckout, corValida } from './checkout-textos.mjs';
import { carregarHome } from './home-estado.js';
import { biblioteca } from './banners.js';
import { orderBumpSecao } from './order-bump.js';

// Textos por seção (a chave é a mesma do servidor; o padrão aparece como placeholder em cinza).
const TEXTOS_SECAO = {
  finalizacao: ['final_titulo', 'bloco_dados', 'bloco_endereco', 'bloco_entrega', 'bloco_pagamento', 'botao_pix', 'botao_cartao'],
  pix_cartao: ['pix_opcao_texto', 'cartao_opcao_titulo', 'pix_pagina_titulo', 'pix_copiar', 'pix_instrucao'],
  pos_compra: ['sucesso_titulo', 'sucesso_texto', 'pendente_titulo'],
};
const ESTADOS = [['dados', 'Finalização'], ['pix', 'Tela do Pix'], ['sucesso', 'Pagamento aprovado'], ['pendente', 'Em processamento']];

/** Campo de texto (input ou textarea) com o padrão de hoje como placeholder. */
const campoTexto = (k, valor) => {
  const [rotulo, max, padrao, area] = CAMPOS_TEXTO[k];
  const ctrl = area
    ? `<textarea data-chave="${k}" maxlength="${max}" rows="2" placeholder="${esc(padrao)}">${esc(valor || '')}</textarea>`
    : `<input data-chave="${k}" maxlength="${max}" value="${esc(valor || '')}" placeholder="${esc(padrao)}">`;
  return campo(rotulo, ctrl, 'Vazio usa o texto padrão de hoje.');
};

export async function checkoutConfig(box, ctx) {
  const h = await carregarHome(ctx);
  if (!ctx.ativo()) return;
  const publicado = limparCheckout(h.publicado?.checkout);
  let salvo = limparCheckout(h.config?.checkout); // rascunho, se houver; senão o publicado
  let cfg = structuredClone(salvo);
  let inicial = JSON.stringify(salvo);
  const sujo = () => JSON.stringify(limparCheckout(cfg)) !== inicial;
  const pendentePublicar = () => JSON.stringify(salvo) !== JSON.stringify(publicado);
  const pendente = () => sujo() || pendentePublicar();
  ctx.sujo = sujo;

  const checkbox = (nome, rotulo, marcado, ajuda = '') =>
    `<label class="field field--check"><input type="checkbox" data-flag="${nome}"${marcado ? ' checked' : ''}><span>${esc(rotulo)}</span>${ajuda ? `<small class="field-help">${esc(ajuda)}</small>` : ''}</label>`;
  const select = (nome, opcoes, atual) =>
    `<select data-opcao="${nome}">${opcoes.map(([v, t]) => `<option value="${v}"${atual === v || (!atual && v === opcoes[0][0]) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;

  const secaoTextos = (chaves) => chaves.map((k) => campoTexto(k, cfg[k])).join('');

  // Regras comerciais: só atalhos para as telas que já existem (nada é duplicado aqui).
  // Cada linha aparece apenas se o usuário tiver acesso àquela tela (ctx.abre confere a permissão).
  const linkComercial = (id, ic, titulo, desc) => ctx.abre(id)
    ? `<li class="link-row"><span class="link-row__ic">${icon(ic, 18)}</span>` +
      `<span class="link-row__txt"><strong>${esc(titulo)}</strong><small>${esc(desc)}</small></span>` +
      `<button type="button" class="btn btn--secondary btn--sm" data-ir="${id}">${icon('external', 14)} Abrir</button></li>`
    : '';
  const comercial = [
    linkComercial('integracoes', 'card', 'Meios de pagamento', 'Mercado Pago, Pix e gateways. Ligar, desligar e conferir as chaves.'),
    linkComercial('integracoes', 'money', 'Parcelas no cartão', 'O máximo de parcelas vem da integração do cartão (ajustado no ambiente da loja).'),
    linkComercial('integracoes', 'truck', 'Frete e prazos de entrega', 'Valores e prazos do frete da finalização (definidos no ambiente da loja).'),
    linkComercial('cupons', 'ticket', 'Cupons de desconto', 'Criar e gerenciar códigos de desconto.'),
    linkComercial('brindes', 'sparkle', 'Brindes e descontos', 'Compre e ganhe, brindes e descontos no carrinho.'),
    linkComercial('promocoes', 'percent', 'Promoções', 'Campanhas e preços promocionais.'),
  ].filter(Boolean).join('');
  const comercialCard = comercial
    ? '<div class="card"><div class="card-head"><div><h2>Regras comerciais</h2><p>Pagamentos, parcelas, frete, cupons e brindes ficam nas telas próprias — aqui é só o atalho, nada é duplicado nem alterado por aqui.</p></div></div>' +
      `<div class="card-body"><ul class="link-rows">${comercial}</ul></div></div>`
    : '';

  box.innerHTML = cabecalho('Checkout',
    'Edite os textos e a aparência da finalização, do Pix e cartão e das telas de pós-compra. Nada aqui toca cobrança, chaves ou rastreio. O visual de hoje continua até você publicar.',
    `<button type="button" class="btn btn--secondary" data-visualizar>${icon('eye', 16)} Visualizar</button>` +
    `<button type="button" class="btn btn--primary" data-publicar>${icon('check', 16)} Publicar checkout</button>`) +
    '<div class="checkout-config">' +
      '<div class="checkout-config__form">' +
        '<div class="card"><div class="card-head"><div><h2>Identidade</h2><p>Logo, cor e estilo dos botões do checkout.</p></div><span data-situacao></span></div><div class="card-body form">' +
          campo('Logo (chave da imagem)', `<input data-chave-img="logo" maxlength="200" value="${esc(cfg.logo || '')}" placeholder="Padrão: logo da loja" autocapitalize="off" spellcheck="false">`, 'Deixe vazio para usar a logo oficial. Use a chave de uma imagem já enviada à loja.') +
          campo('Cor principal', `<input type="color" data-cor value="${esc(corValida(cfg.cor_principal) ? cfg.cor_principal : '#086bff')}"><button type="button" class="btn btn--ghost btn--sm" data-cor-limpar${cfg.cor_principal ? '' : ' hidden'}>Usar a cor padrão</button>`, 'Aplica a cor aos botões e destaques só no checkout.') +
          campo('Estilo dos botões', select('estilo_botao', ESTILOS_BOTAO, cfg.estilo_botao)) +
          checkbox('cabecalho_compacto', 'Cabeçalho compacto (esconde "Compra segura")', cfg.cabecalho_compacto) +
          '<fieldset class="checkout-config__opcionais"><legend>Banner do checkout</legend>' +
          '<p class="field-help">Aparece abaixo do cabeçalho e acima das etapas. Fica desligado ou sem imagem, não ocupa espaço. No celular aparece em faixa baixa.</p>' +
          checkbox('banner_on', 'Mostrar o banner no checkout', Boolean(cfg.banner_on)) +
          '<div class="banner-editor">' +
          '<div class="banner-editor__preview" data-banner-preview></div>' +
          `<div class="banner-editor__acoes"><label class="btn btn--secondary btn--sm">${icon('upload', 14)} Enviar imagem<input type="file" accept="image/jpeg,image/png,image/webp" data-banner-upload hidden></label>` +
          `<button type="button" class="btn btn--ghost btn--sm" data-banner-biblioteca>${icon('image', 14)} Escolher enviada</button>` +
          `<button type="button" class="btn btn--ghost btn--sm" data-banner-remover${cfg.banner_img ? '' : ' hidden'}>${icon('close', 14)} Remover</button></div>` +
          campo('Imagem do banner (chave)', `<input data-chave-img="banner_img" maxlength="200" value="${esc(cfg.banner_img || '')}" placeholder="Chave de uma imagem já enviada à loja" autocapitalize="off" spellcheck="false">`, 'Envie, escolha uma imagem já enviada, ou cole a chave. Sem imagem, o banner não aparece.') +
          campo('Texto alternativo', `<input data-chave="banner_alt" maxlength="120" value="${esc(cfg.banner_alt || '')}" placeholder="Descreva a imagem (acessibilidade)">`, 'Descreve a imagem para leitores de tela.') +
          '</div>' +
          '</fieldset>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><div><h2>Finalização</h2><p>Títulos dos blocos, botões e campos opcionais.</p></div></div><div class="card-body form">' +
          campo('Formato da finalização', select('layout', LAYOUTS, cfg.layout), 'Compacto mostra Dados → Entrega → Pagamento, uma etapa por vez. "Atual" é a página única de hoje.') +
          secaoTextos(TEXTOS_SECAO.finalizacao) +
          campo('Posição do resumo', select('resumo_posicao', RESUMO_POSICOES, cfg.resumo_posicao)) +
          checkbox('total_fixo_mobile', 'No celular, manter o total e o botão sempre visíveis', cfg.total_fixo_mobile) +
          '<fieldset class="checkout-config__opcionais"><legend>Blocos opcionais</legend>' +
          '<p class="field-help">Campos obrigatórios (nome, CPF, e-mail, endereço e aceite dos termos) não podem ser removidos.</p>' +
          OPCIONAIS.map(([k, rot]) => checkbox('op_' + k, rot, cfg[k] !== false)).join('') +
          '</fieldset>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><div><h2>Pix e cartão</h2><p>Textos das opções e das telas de pagamento.</p></div></div><div class="card-body form">' +
          secaoTextos(TEXTOS_SECAO.pix_cartao) +
          '<small class="field-help">Os campos do cartão são do Mercado Pago (Brick) e não são editados aqui. A validade do Pix, o nome do recebedor e o valor vêm da integração.</small>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><div><h2>Pós-compra</h2><p>Telas de pagamento aprovado e em processamento.</p></div></div><div class="card-body form">' +
          secaoTextos(TEXTOS_SECAO.pos_compra) +
          '<small class="field-help">"Pagamento aprovado" só aparece ao cliente com a confirmação real no servidor.</small>' +
        '</div></div>' +
        comercialCard +
        '<div class="checkout-config__acoes">' +
          `<button type="button" class="btn btn--primary" data-salvar>${icon('save', 16)} Salvar rascunho</button>` +
          `<button type="button" class="btn btn--ghost btn--sm" data-desfazer hidden>${icon('close', 14)} Desfazer alterações</button>` +
          `<button type="button" class="btn btn--ghost btn--sm" data-descartar hidden>Descartar rascunho (voltar ao publicado)</button>` +
          `<small class="field-help">Salvar guarda um rascunho (não muda a loja). Publicar aplica só o checkout, em até 1 minuto.${h.publicadoEm ? ` Última publicação da vitrine: ${esc(dataHora(h.publicadoEm))}.` : ''}</small>` +
        '</div>' +
      '</div>' +
      '<div class="checkout-config__previa">' +
        '<div class="card"><div class="card-head"><div><h2>Prévia</h2><p>Telas com dados fictícios; nada é cobrado ou enviado.</p></div></div><div class="card-body form">' +
          '<p class="field-label">Tela</p><div class="seg seg--wrap" data-estados>' + ESTADOS.map(([v, t], i) => `<button type="button" class="seg__btn${i === 0 ? ' is-active' : ''}" data-estado="${v}">${esc(t)}</button>`).join('') + '</div>' +
          '<p class="field-label">Tamanho</p><div class="seg" data-dispositivo><button type="button" class="seg__btn is-active" data-dev="pc">Computador</button><button type="button" class="seg__btn" data-dev="celular">Celular</button></div>' +
          `<button type="button" class="btn btn--secondary" data-abrir-previa>${icon('eye', 16)} Abrir prévia em nova aba</button>` +
          '<small class="field-help" data-previa-aviso hidden>Há alterações não salvas: ao abrir a prévia, o rascunho é salvo primeiro.</small>' +
          '<small class="field-help">A prévia usa os mesmos componentes da loja, com dados de exemplo. Pagamento aprovado aparece só como exemplo.</small>' +
        '</div></div>' +
      '</div>' +
    '</div><div data-order-bump-secao></div>';
  orderBumpSecao(box.querySelector('[data-order-bump-secao]'), ctx).catch((e) => ctx.falha(e));

  const situacao = box.querySelector('[data-situacao]');
  const previaAviso = box.querySelector('[data-previa-aviso]');
  let estado = 'dados';
  let dispositivo = 'pc';

  const previaUrl = () => (h.previa ? `${ctx.loja}/previa-checkout/${h.previa}?estado=${estado}&dispositivo=${dispositivo}` : '');
  const atualizar = () => {
    situacao.innerHTML = sujo() ? badge('Alterações não publicadas', 'warning') : pendentePublicar() ? badge('Salvo, falta publicar', 'warning') : badge('No ar', 'success');
    box.querySelector('[data-desfazer]').hidden = !sujo();
    box.querySelector('[data-descartar]').hidden = !h.temRascunho;
    box.querySelector('[data-publicar]').disabled = !pendente();
    previaAviso.hidden = !sujo();
  };

  // Entrada de textos
  for (const inp of box.querySelectorAll('[data-chave]')) inp.oninput = () => {
    const v = inp.value.replace(/\s+/g, ' ').trim();
    if (v) cfg[inp.dataset.chave] = v; else delete cfg[inp.dataset.chave];
    atualizar();
  };
  for (const inp of box.querySelectorAll('[data-chave-img]')) inp.oninput = () => {
    const k = inp.dataset.chaveImg, v = inp.value.trim();
    if (v) cfg[k] = v; else delete cfg[k];
    if (k === 'banner_img') pintarBanner();
    atualizar();
  };
  // Banner: prévia da imagem, enviar (upload) e escolher da biblioteca de imagens já enviadas.
  const bannerPreview = box.querySelector('[data-banner-preview]');
  const bannerInput = box.querySelector('[data-chave-img="banner_img"]');
  const bannerRemover = box.querySelector('[data-banner-remover]');
  const pintarBanner = () => {
    if (!bannerPreview) return;
    const k = cfg.banner_img;
    bannerPreview.innerHTML = k ? `<img src="${esc(ctx.imagem(k, 720))}" alt="" loading="lazy">` : '<span class="field-help">Nenhuma imagem escolhida — o banner fica desligado.</span>';
    if (bannerRemover) bannerRemover.hidden = !k;
  };
  const definirBanner = (k) => {
    if (k) cfg.banner_img = k; else delete cfg.banner_img;
    if (bannerInput) bannerInput.value = k || '';
    pintarBanner(); atualizar();
  };
  pintarBanner();
  const bannerUpload = box.querySelector('[data-banner-upload]');
  if (bannerUpload) bannerUpload.onchange = async () => {
    const f = bannerUpload.files && bannerUpload.files[0];
    if (!f) return;
    try { definirBanner(await ctx.enviarFoto('banners', f)); ctx.aviso('Imagem do banner enviada.'); }
    catch (e) { ctx.falha(e); }
    finally { bannerUpload.value = ''; }
  };
  const bannerBiblioteca = box.querySelector('[data-banner-biblioteca]');
  if (bannerBiblioteca) bannerBiblioteca.onclick = () => biblioteca(ctx, h, definirBanner);
  if (bannerRemover) bannerRemover.onclick = () => definirBanner('');
  // Cor
  const cor = box.querySelector('[data-cor]');
  const corLimpar = box.querySelector('[data-cor-limpar]');
  cor.oninput = () => { cfg.cor_principal = cor.value.toLowerCase(); corLimpar.hidden = false; atualizar(); };
  corLimpar.onclick = () => { delete cfg.cor_principal; corLimpar.hidden = true; cor.value = '#086bff'; atualizar(); };
  // Selects e checkboxes
  const PADROES = { estilo_botao: 'solido', resumo_posicao: 'lado', layout: 'atual' };
  for (const sel of box.querySelectorAll('[data-opcao]')) sel.onchange = () => {
    const nome = sel.dataset.opcao, v = sel.value, padrao = PADROES[nome] ?? '';
    if (v && v !== padrao) cfg[nome] = v; else delete cfg[nome];
    atualizar();
  };
  for (const chk of box.querySelectorAll('[data-flag]')) chk.onchange = () => {
    if (chk.checked) cfg[chk.dataset.flag] = true; else delete cfg[chk.dataset.flag];
    atualizar();
  };
  for (const chk of box.querySelectorAll('[data-flag^="op_"]')) chk.onchange = () => {
    const k = chk.dataset.flag.slice(3); // os blocos opcionais são ligados por padrão: só gravamos quando desmarcados (false)
    if (chk.checked) delete cfg[k]; else cfg[k] = false;
    atualizar();
  };

  // Atalhos das regras comerciais: vão para as telas próprias (ctx.ir avisa se houver rascunho não salvo).
  box.querySelector('.checkout-config__form').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ir]'); if (b) ctx.ir(b.dataset.ir);
  });

  // Prévia: estado e dispositivo
  box.querySelector('[data-estados]').onclick = (e) => {
    const b = e.target.closest('[data-estado]'); if (!b) return;
    estado = b.dataset.estado;
    for (const x of box.querySelectorAll('[data-estados] .seg__btn')) x.classList.toggle('is-active', x === b);
  };
  box.querySelector('[data-dispositivo]').onclick = (e) => {
    const b = e.target.closest('[data-dev]'); if (!b) return;
    dispositivo = b.dataset.dev;
    for (const x of box.querySelectorAll('[data-dispositivo] .seg__btn')) x.classList.toggle('is-active', x === b);
  };
  const abrirPrevia = () => {
    const url = previaUrl(); if (!url) return;
    if (dispositivo === 'celular') window.open(url, 'previa-checkout', 'noopener,width=400,height=820');
    else window.open(url, '_blank', 'noopener');
  };
  box.querySelector('[data-abrir-previa]').onclick = async () => {
    if (sujo() || !h.previa) { try { await salvarRascunho(); } catch (e) { return ctx.falha(e); } }
    abrirPrevia();
  };

  // Salvar / desfazer / descartar / publicar
  const salvarRascunho = async () => {
    await h.salvar({ ...structuredClone(h.config), checkout: limparCheckout(cfg) });
    salvo = limparCheckout(cfg); inicial = JSON.stringify(salvo); // novo ponto de partida: "salvo, falta publicar"
    atualizar();
  };
  const botaoSalvar = box.querySelector('[data-salvar]');
  botaoSalvar.onclick = () => carregando(botaoSalvar, async () => {
    try { await salvarRascunho(); ctx.aviso('Rascunho salvo. Use "Abrir prévia" para ver.'); } catch (e) { ctx.falha(e); }
  });
  box.querySelector('[data-desfazer]').onclick = () => {
    cfg = structuredClone(salvo);
    for (const inp of box.querySelectorAll('[data-chave]')) inp.value = cfg[inp.dataset.chave] || '';
    for (const inp of box.querySelectorAll('[data-chave-img]')) inp.value = cfg[inp.dataset.chaveImg] || '';
    cor.value = corValida(cfg.cor_principal) ? cfg.cor_principal : '#086bff'; corLimpar.hidden = !cfg.cor_principal;
    for (const sel of box.querySelectorAll('[data-opcao]')) sel.value = cfg[sel.dataset.opcao] || sel.options[0].value;
    for (const chk of box.querySelectorAll('[data-flag]')) chk.checked = chk.dataset.flag.startsWith('op_') ? cfg[chk.dataset.flag.slice(3)] !== false : Boolean(cfg[chk.dataset.flag]);
    atualizar();
  };
  const desc = box.querySelector('[data-descartar]');
  desc.onclick = () => carregando(desc, async () => {
    if (!(await confirmar({ titulo: 'Descartar o rascunho?', texto: 'As alterações não publicadas (checkout, página inicial e banners) voltam ao que está publicado. A loja continua igual.', ok: 'Descartar', perigo: true }))) return;
    try { await h.descartar(); ctx.aviso('Rascunho descartado.', 'info'); ctx.recarregar(); } catch (e) { ctx.falha(e); }
  });
  box.querySelector('[data-visualizar]').onclick = async () => {
    if (sujo() || !h.previa) { try { await salvarRascunho(); } catch (e) { return ctx.falha(e); } }
    abrirPrevia();
  };
  const publicar = box.querySelector('[data-publicar]');
  publicar.onclick = () => carregando(publicar, async () => {
    if (!(await confirmar({ titulo: 'Publicar o checkout?', texto: 'Os textos e a aparência do checkout vão para a loja em até 1 minuto. O resto do rascunho (página inicial, banners) continua esperando.', ok: 'Publicar checkout' }))) return;
    try {
      if (sujo()) await salvarRascunho();
      await h.publicarParte('checkout');
      ctx.sujo = null; ctx.aviso('Checkout publicado.'); ctx.recarregar();
    } catch (e) {
      ctx.falha(/Ação inválida|Parte inválida/.test(e.message) ? Error('Rode a migração 067_checkout_publicavel.sql no Supabase para publicar só o checkout.') : e);
    }
  });

  atualizar();
}

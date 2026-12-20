// Textos dos avisos (venda paga, Pix avulso, pagamento pendente), ícone do app e resumos do dia com IA: cartões da tela Notificações.
import { esc, icon, badge, toast, carregando, campo, confirmar } from './ui.js';
import { TEXTOS, LIMITE, padrao, montarAviso, validarTexto, limparAviso } from './textos-aviso.mjs';

const API = '/api/painel/notificacoes';
let icone = '';
const balao = (m) => `<div class="aviso-previa"><img src="${esc(icone)}" alt="" width="38" height="38"><div><b>${esc(m.titulo)}</b><p>${esc(m.corpo)}</p></div></div>`;

/** Recorta a imagem em um quadrado de 512 px e devolve em base64 (o servidor confere e regrava). */
async function quadrado(arquivo) {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw Error('Não foi possível ler esta imagem. Use JPG, PNG ou WebP.'); });
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    if (lado < 180) throw Error('Use uma imagem com pelo menos 180 × 180.');
    const tela = Object.assign(document.createElement('canvas'), { width: 512, height: 512 }), c = tela.getContext('2d');
    c.fillStyle = '#05070D'; c.fillRect(0, 0, 512, 512);
    c.drawImage(img, (img.naturalWidth - lado) / 2, (img.naturalHeight - lado) / 2, lado, lado, 0, 0, 512, 512);
    return tela.toDataURL('image/jpeg', .95).split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}

const cartaoIcone = (temIcone) => `<section class="card aviso-som" data-icone><div class="card-head"><h3>${icon('image', 18)} Ícone da notificação</h3></div><div class="card-body"><div class="aviso-icone">` +
  `<img src="${esc(icone)}" alt="Ícone atual" width="72" height="72"><div class="row"><label class="btn btn--secondary">${icon('upload', 16)} Trocar imagem<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>` +
  (temIcone ? '<button type="button" class="btn btn--ghost" data-icone-padrao>Voltar ao padrão</button>' : '') + '</div></div>' +
  '<p class="muted"><small>O iPhone usa na notificação o mesmo ícone do app e guarda a imagem quando você instala. Depois de trocar: <b>1.</b> apague o app SC Painel da Tela de Início; <b>2.</b> abra o painel no Safari; <b>3.</b> toque em Compartilhar → Adicionar à Tela de Início; <b>4.</b> entre e ative as notificações de novo.</small></p></div></section>';

const EMOJIS = ['🔥', '💰', '🚀', '🎯', '⚡', '🏆', '👟', '📦', '⏰', '✅', '😎', '🤑'];
/** Aviso escrito na hora, para o próprio dono ou para todos os aparelhos ativados. */
export function cartaoDisparar({ pushover }, loja) {
  icone = `${loja}${API}/icone/192?v=${Date.now()}`; // sem cache: mostra a troca na hora
  return `<section class="card aviso-som" data-disparar><div class="card-head"><h3>${icon('bell', 18)} Disparar notificação</h3></div><div class="card-body"><form class="form">` +
    campo('Título', `<input name="titulo" maxlength="${LIMITE.titulo}" placeholder="Ex.: Bora vender! 🔥" required>`) +
    campo('Mensagem (opcional)', `<textarea name="corpo" rows="3" maxlength="${LIMITE.corpo}"></textarea>`) +
    `<div class="row aviso-chips" role="group" aria-label="Incluir emoji">${EMOJIS.map((e) => `<button type="button" class="btn btn--secondary btn--sm" data-emoji="${e}">${e}</button>`).join('')}</div>` +
    campo('Para quem', '<select class="select" name="para"><option value="">Só para mim</option><option value="equipe">Todos os aparelhos ativados (eu e a equipe)</option></select>') +
    '<label class="switch"><input type="checkbox" name="cash"> Com o som de venda</label>' +
    `<p class="muted"><small>${pushover?.ligado ? 'O som de venda sai pelo Pushover, no seu iPhone, mesmo com o painel fechado.'
      : 'O som de venda só toca com o painel aberto na tela. Para tocar com ele fechado, ligue o Pushover.' + (pushover?.motivo ? ` <b>${esc(pushover.motivo)}.</b>` : '')}</small></p>` +
    '<div><span class="field-label">Como vai aparecer</span><div data-previa></div></div>' +
    `<div class="row"><button class="btn btn--primary">${icon('bell', 16)} Disparar agora</button></div></form></div></section>`;
}
function ligarDisparar(box, ctx) {
  const form = box.querySelector('[data-disparar] form'), { titulo, corpo, para, cash } = form.elements;
  let foco = titulo;
  const previa = () => { form.querySelector('[data-previa]').innerHTML = balao({ titulo: titulo.value || 'Título', corpo: corpo.value }); };
  for (const c of [titulo, corpo]) { c.addEventListener('focus', () => { foco = c; }); c.oninput = previa; }
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-emoji]');
    if (!b || foco.value.length + b.dataset.emoji.length > foco.maxLength) return;
    foco.setRangeText(b.dataset.emoji, foco.selectionStart, foco.selectionEnd, 'end');
    previa();
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = limparAviso({ titulo: titulo.value, corpo: corpo.value });
    if (v.erro) { toast(v.erro, 'error'); return; }
    if (para.value && !(await confirmar({ titulo: 'Enviar para todos os aparelhos?', texto: 'Você e toda a equipe com notificações ativas recebem agora. Não dá para desfazer.', ok: 'Disparar' }))) return;
    carregando(form.querySelector('button.btn--primary'), async () => {
      try {
        const r = await ctx.servidor(API + '/disparar', { ...v.texto, cash: cash.checked, equipe: para.value === 'equipe' });
        if (r.pushover) toast(`Enviada pelo painel, mas o Pushover falhou (${r.pushover}). Confira as chaves na Vercel.`, 'error');
        else toast(`Notificação enviada para ${r.enviados} aparelho(s).`, 'success');
      } catch (err) { ctx.falha(err); }
    });
  };
  previa();
}

export function cartoesTextos({ textos, resumo }, turnos) {
  if (!textos.migracao) return `<div class="notice notice--warning">${icon('alert', 18)}<div>Para editar os textos, trocar o ícone e usar a IA nos resumos, rode <span class="mono">db/migrations/065_textos_notificacoes.sql</span> no SQL Editor do Supabase.</div></div>`;
  return cartaoIcone(textos.icone) + `<div class="grid-2 aviso-cartoes"><section class="card" data-textos><div class="card-head"><h3>${icon('edit', 18)} Textos dos avisos</h3></div><div class="card-body"><form class="form">` +
    campo('Aviso', `<select class="select" name="tipo">${Object.entries(TEXTOS).map(([id, t]) => `<option value="${id}">${esc(t.nome)}</option>`).join('')}</select>`) +
    '<div><span class="field-label">Começar de um estilo pronto</span><div class="row aviso-chips" data-estilos></div></div>' +
    campo('Título', `<input name="titulo" maxlength="${LIMITE.titulo}" required>`) +
    campo('Mensagem', `<textarea name="corpo" rows="4" maxlength="${LIMITE.corpo}"></textarea>`) +
    '<div><span class="field-label">Toque para incluir no texto</span><div class="row aviso-chips" data-campos></div></div>' +
    '<div><span class="field-label">Como vai aparecer</span><div data-previa></div></div>' +
    `<div class="row"><button class="btn btn--primary">${icon('check', 16)} Salvar texto</button><button type="button" class="btn btn--secondary" data-exemplo>${icon('bell', 16)} Enviar exemplo</button></div></form></div></section>` +
    `<section class="card" data-ia><div class="card-head"><h3>${icon('chart', 18)} Resumos com IA</h3>${resumo.disponivel ? (resumo.ia ? badge('Ligado', 'success') : badge('Desligado', 'neutral')) : badge('Falta a chave', 'warning')}</div><div class="card-body"><form class="form">` +
    '<p class="muted">A IA escreve os resumos das 9h, 15h e 21h com os números reais da loja, sem repetir os anteriores. Se ela falhar, vai o resumo de sempre.</p>' +
    (resumo.disponivel ? '' : `<div class="notice notice--warning">${icon('alert', 18)}<div>${esc(resumo.motivo)}</div></div>`) +
    `<label class="switch"><input type="checkbox" name="ia"${resumo.ia ? ' checked' : ''}${resumo.disponivel || resumo.ia ? '' : ' disabled'}> Escrever os resumos com IA</label>` +
    campo('Jeito de escrever (opcional)', `<textarea name="estilo" rows="3" maxlength="300" placeholder="Ex.: narrador de futebol, bem direto, me cobrando a meta">${esc(resumo.estilo)}</textarea>`) +
    `<div class="row"><button class="btn btn--primary">${icon('check', 16)} Salvar</button></div>` +
    `<div class="row"><select class="select" data-turno-ia aria-label="Resumo do exemplo">${turnos.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select>` +
    `<button type="button" class="btn btn--secondary" data-previa-ia${resumo.disponivel ? '' : ' disabled'}>${icon('eye', 16)} Ver um exemplo</button></div><div data-resultado-ia aria-live="polite"></div></form></div></section></div>`;
}

export function ligarTextos(box, ctx, { textos }, meu) {
  ligarDisparar(box, ctx);
  const form = box.querySelector('[data-textos] form');
  if (!form) return;
  const trocarIcone = async (preparar) => {
    try { await ctx.servidor(API + '/icone', { imagem: await preparar() }); toast('Ícone trocado. Reinstale o app no iPhone para ele aparecer.', 'success'); ctx.recarregar(); } catch (err) { ctx.falha(err); }
  };
  box.querySelector('[data-icone] input').onchange = (e) => { const [f] = e.target.files; if (f) trocarIcone(() => quadrado(f)); e.target.value = ''; };
  box.querySelector('[data-icone-padrao]')?.addEventListener('click', () => trocarIcone(async () => null));

  const salvos = { ...textos.modelos };
  const { tipo, titulo, corpo } = form.elements;
  let foco = corpo;
  for (const c of [titulo, corpo]) c.addEventListener('focus', () => { foco = c; });
  const previa = () => {
    const v = validarTexto(tipo.value, { titulo: titulo.value, corpo: corpo.value });
    form.querySelector('[data-previa]').innerHTML = v.erro ? `<p class="aviso-erro">${esc(v.erro)}</p>` : balao(montarAviso(tipo.value, TEXTOS[tipo.value].exemplo, v.texto));
  };
  const usar = (m) => { titulo.value = m.titulo; corpo.value = m.corpo; previa(); };
  const abrir = () => {
    const t = TEXTOS[tipo.value];
    form.querySelector('[data-estilos]').innerHTML = Object.keys(t.estilos).map((e) => `<button type="button" class="btn btn--secondary btn--sm" data-estilo="${esc(e)}">${esc(e)}</button>`).join('');
    form.querySelector('[data-campos]').innerHTML = Object.entries(t.campos).map(([c, d]) => `<button type="button" class="btn btn--secondary btn--sm" data-campo="${c}">+ ${esc(d)}</button>`).join('');
    usar(salvos[tipo.value] ?? padrao(tipo.value));
  };
  tipo.onchange = abrir;
  titulo.oninput = corpo.oninput = previa;
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.estilo) usar(TEXTOS[tipo.value].estilos[b.dataset.estilo]);
    if (b?.dataset.campo) { foco.setRangeText(`${/\S$/.test(foco.value.slice(0, foco.selectionStart)) ? ' ' : ''}{${b.dataset.campo}}`, foco.selectionStart, foco.selectionEnd, 'end'); foco.focus(); previa(); }
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = validarTexto(tipo.value, { titulo: titulo.value, corpo: corpo.value }), qual = tipo.value;
    if (v.erro) { toast(v.erro, 'error'); return; }
    carregando(form.querySelector('button.btn--primary'), async () => {
      try { await ctx.servidor(API + '/config', { modelo: { tipo: qual, ...v.texto } }); salvos[qual] = v.texto; toast('Texto salvo. Já vale para os próximos avisos.', 'success'); } catch (err) { ctx.falha(err); }
    });
  };
  form.querySelector('[data-exemplo]').onclick = (e) => {
    if (!meu) { toast('Ative as notificações neste aparelho para receber o exemplo.', 'error'); return; }
    carregando(e.currentTarget, async () => {
      try { await ctx.servidor(API + '/teste', { endpoint: meu.endpoint, modelo: { tipo: tipo.value, titulo: titulo.value, corpo: corpo.value } }); toast('Exemplo enviado para este aparelho.', 'success'); } catch (err) { ctx.falha(err); }
    });
  };
  abrir();

  const ia = box.querySelector('[data-ia] form');
  ia.onsubmit = (e) => {
    e.preventDefault();
    carregando(ia.querySelector('button.btn--primary'), async () => {
      try { await ctx.servidor(API + '/config', { resumo: { ia: ia.elements.ia.checked, estilo: ia.elements.estilo.value } }); toast('Resumos salvos.', 'success'); ctx.recarregar(); } catch (err) { ctx.falha(err); }
    });
  };
  ia.querySelector('[data-previa-ia]').onclick = (e) => carregando(e.currentTarget, async () => {
    try {
      const r = await ctx.servidor(API + '/previa-resumo', { turno: ia.querySelector('[data-turno-ia]').value, estilo: ia.elements.estilo.value });
      ia.querySelector('[data-resultado-ia]').innerHTML = balao(r) + '<p class="muted"><small>Só um exemplo: nada foi enviado.</small></p>';
    } catch (err) { ctx.falha(err); }
  });
}

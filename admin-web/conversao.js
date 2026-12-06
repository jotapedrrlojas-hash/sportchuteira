// Contador e urgência (migração 021): contador de campanha com data real de término, aviso de "últimas unidades"
// calculado com o estoque real de cada numeração e uma mensagem curta de urgência. O banco valida (sc_conversao)
// e a loja revalida ao ler (server/experiencia.mjs). Nada de números inventados: sem estoque baixo, sem aviso.
import { esc, icon, cabecalho, carregando, campo } from './ui.js';

const LUGARES = [['home', 'Página inicial (faixa abaixo do banner)'], ['produto', 'Página do produto (junto do preço)'], ['topo', 'Topo de todas as páginas (faixa fina)']];
const local = (iso) => { if (!iso) return ''; const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

export async function conversao(box, ctx) {
  const call = (acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_conversao', { acao, dados });
  let atual;
  try { atual = await call('obter'); } catch (e) {
    box.innerHTML = cabecalho('Contador e urgência') + `<div class="notice notice--warning">${icon('alert', 18)}<div>Não foi possível abrir. Se a migração 021 ainda não foi aplicada no banco, aplique-a primeiro. (${esc(e.message)})</div></div>`;
    return;
  }
  if (!ctx.ativo()) return;
  const c = atual?.config || {};
  const cd = c.countdown || {}, ls = c.low_stock || {}, msg = c.message || {};
  const places = Array.isArray(cd.places) ? cd.places : ['home', 'produto'];
  const expirado = cd.active && cd.ends_at && Date.parse(cd.ends_at) <= Date.now();
  box.innerHTML = cabecalho('Contador e urgência', 'Gatilhos de urgência e escassez com dados reais: o contador some sozinho no término e o aviso de últimas unidades usa o saldo de cada numeração.') +
    '<form class="stack" data-form><div class="grid-2">' +
    `<section class="card"><div class="card-head"><div><h2>${icon('clock', 18)} Contador de campanha</h2><p>Use com uma promoção que realmente termina na data escolhida (ex.: “Semana do Society: 15% off”).</p></div></div><div class="card-body form">` +
    (expirado ? `<div class="notice notice--warning">${icon('alert', 18)}<div>O contador salvo já terminou e não aparece mais na loja. Escolha uma nova data ou desligue.</div></div>` : '') +
    `<label class="switch"><input type="checkbox" name="cd_active"${cd.active ? ' checked' : ''}> <b>Mostrar contador na loja</b></label>` +
    campo('Título', `<input name="cd_title" maxlength="80" value="${esc(cd.title || '')}" placeholder="Semana do Society: até 15% off">`) +
    campo('Texto de apoio (opcional)', `<input name="cd_text" maxlength="160" value="${esc(cd.text || '')}" placeholder="Desconto aplicado automaticamente nos modelos participantes.">`) +
    '<div class="form-grid">' + campo('Termina em', `<input type="datetime-local" name="cd_ends" value="${esc(local(cd.ends_at))}">`, 'Horário de Brasília do seu computador.') +
    campo('Link (opcional)', `<input name="cd_href" maxlength="300" value="${esc(cd.href || '')}" placeholder="/catalogo?categoria=society">`, 'Página da loja, começando com “/”.') + '</div>' +
    `<fieldset class="fieldset"><legend class="field-label">Onde mostrar</legend>${LUGARES.map(([k, t]) => `<label class="check"><input type="checkbox" name="cd_place" value="${k}"${places.includes(k) ? ' checked' : ''}> ${t}</label>`).join('')}</fieldset>` +
    '</div></section>' +
    `<section class="card"><div class="card-head"><div><h2>${icon('box', 18)} Últimas unidades (escassez)</h2><p>Na página do produto, ao escolher uma numeração com poucas unidades livres (estoque − reservas), aparece o aviso com a quantidade real. Numerações com estoque ilimitado nunca mostram o aviso.</p></div></div><div class="card-body form">` +
    `<label class="switch"><input type="checkbox" name="ls_active"${ls.active ? ' checked' : ''}> <b>Avisar quando restarem poucas unidades</b></label>` +
    '<div class="form-grid">' + campo('Avisar a partir de', `<select name="ls_threshold">${[1, 2, 3, 4, 5, 6, 8, 10].map((n) => `<option value="${n}"${Number(ls.threshold || 3) === n ? ' selected' : ''}>${n} ${n === 1 ? 'unidade' : 'unidades'} ou menos</option>`).join('')}</select>`) +
    campo('Texto (use {n} para a quantidade)', `<input name="ls_text" maxlength="80" value="${esc(ls.text || 'Últimas {n} unidades nesta numeração')}">`) + '</div>' +
    `<p class="muted small">Prévia: <b data-previa></b></p></div></section>` +
    '</div>' +
    `<section class="card"><div class="card-head"><div><h2>${icon('alert', 18)} Mensagem de urgência</h2><p>Frase curta exibida junto do preço em todas as páginas de produto. Use apenas informações verdadeiras (ex.: “Frete grátis só até domingo”).</p></div></div><div class="card-body form">` +
    `<label class="switch"><input type="checkbox" name="msg_active"${msg.active ? ' checked' : ''}> <b>Mostrar mensagem</b></label>` +
    campo('Mensagem', `<input name="msg_text" maxlength="140" value="${esc(msg.text || '')}" placeholder="Frete grátis para todo o Brasil só até domingo.">`) +
    '</div></section>' +
    `<div class="row"><button class="btn btn--primary">${icon('check', 16)} Salvar e aplicar na loja</button><a class="btn btn--ghost" href="${esc(ctx.loja)}/" target="_blank" rel="noopener">${icon('external', 16)} Ver loja</a>` +
    `${atual?.atualizado ? `<span class="muted small">Última alteração: ${esc(new Date(atual.atualizado).toLocaleString('pt-BR'))}</span>` : ''}</div></form>`;

  const f = box.querySelector('[data-form]');
  const previa = () => { box.querySelector('[data-previa]').textContent = (f.ls_text.value || '').replaceAll('{n}', '2'); };
  f.ls_text.oninput = previa; previa();
  f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
    const ends = f.cd_ends.value ? new Date(f.cd_ends.value).toISOString() : '';
    const config = {
      countdown: { active: f.cd_active.checked, title: f.cd_title.value.trim(), text: f.cd_text.value.trim(), ends_at: ends, href: f.cd_href.value.trim(),
        places: [...f.querySelectorAll('[name="cd_place"]:checked')].map((x) => x.value) },
      low_stock: { active: f.ls_active.checked, threshold: Number(f.ls_threshold.value), text: f.ls_text.value.trim() },
      message: { active: f.msg_active.checked, text: f.msg_text.value.trim() },
    };
    if (config.countdown.active && !config.countdown.places.length) return ctx.falha(Error('Escolha onde o contador aparece.'));
    try { await call('salvar', { config }); ctx.aviso('Salvo. A loja atualiza em até 30 segundos.'); ctx.recarregar(); } catch (err) { ctx.falha(err); }
  }); };
}

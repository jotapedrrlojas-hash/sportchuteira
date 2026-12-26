// Envio à RastroCode: situação, motivo quando não dá para enviar, formulário e nova tentativa. Usado no detalhe do pedido
// (Pedidos) e em Vendas → Rastreio (RastroCode). A chave fica no servidor; quem decide se pode enviar é o servidor.
import { esc, icon, badge, dataHora, carregando, confirmar } from './ui.js';

export const API = '/api/painel/rastrocode';
/** Mesmos perfis de PERFIS_RASTROCODE no servidor, que confere de novo. */
export const PERFIS_ENVIO = ['superadmin', 'store_admin', 'gerente'];
export const ENVIOS = {
  nao_enviado: ['Não enviado', 'neutral'], pending: ['Na fila', 'info'], sending: ['Enviando', 'info'], retry: ['Aguardando nova tentativa', 'warning'],
  accepted: ['Aceito pela RastroCode', 'success'], rejected: ['Recusado', 'danger'], needs_review: ['Conferir na RastroCode', 'warning'],
};
const codigoDaResposta = (r) => { const d = r?.data ?? r; const c = typeof d?.tracking_code === 'string' ? d.tracking_code.trim() : ''; return d?.awaiting_credit === true ? '' : c; };
export const badgeEnvio = (s) => { const [t, tom] = ENVIOS[s] || [s, 'neutral']; return badge(t, tom); };
export const json = (v) => (v == null ? '' : `<pre class="rc-json">${esc(JSON.stringify(v, null, 2))}</pre>`);
const docMask = (v) => {
  const d = v.replace(/\D/g, '').slice(0, 14);
  return d.length <= 11 ? d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
    : d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{1,2})$/, '$1.$2.$3/$4-$5');
};

/** O que aconteceu, em português. Só o que o protocolo HTTP e o nosso servidor garantem; o texto da RastroCode aparece na resposta. */
export function explicarErro(codigo) {
  const c = String(codigo ?? '');
  const fixos = {
    HTTP_401: 'A RastroCode não aceitou a chave. Confira RASTROCODE_API_KEY no servidor da loja.', HTTP_403: 'A RastroCode negou o acesso. Confira a chave e a situação da conta.',
    HTTP_402: 'A RastroCode exigiu pagamento. Confira o crédito da conta.', HTTP_400: 'A RastroCode recusou os dados do pedido.', HTTP_422: 'A RastroCode recusou os dados do pedido.',
    HTTP_409: 'Conflito: este pedido pode já existir na RastroCode.', HTTP_429: 'Limite de requisições da RastroCode. Tente de novo em alguns minutos.', HTTP_503: 'RastroCode fora do ar no momento. Tente de novo em alguns minutos.',
    TIMEOUT: 'A RastroCode demorou demais para responder.', NETWORK_ERROR: 'Falha de conexão com a RastroCode.', SUCCESS_FALSE: 'A RastroCode respondeu sem confirmar a criação do pedido.',
    INTERROMPIDO: 'O envio foi interrompido antes da resposta.',
  };
  return fixos[c] ?? (/^HTTP_5/.test(c) ? 'Erro interno da RastroCode.' : 'A RastroCode não concluiu a operação.');
}

/** Seções de ação conforme a situação do envio. p.bloqueio (do servidor) explica por que não dá para enviar. */
export function acoesEnvioHtml(p, estado) {
  const aguardando = p.envio === 'retry' && p.proxima_em && new Date(p.proxima_em) > new Date();
  const podeEnviar = !p.bloqueio && ['nao_enviado', 'pending', 'retry'].includes(p.envio) && !aguardando;
  const jaTemCodigo = podeEnviar && p.rastreio;
  const motivo = aguardando ? 'A RastroCode pediu para aguardar. Nova tentativa liberada a partir de ' + dataHora(p.proxima_em) + '.'
    : !podeEnviar && !['accepted', 'rejected', 'needs_review'].includes(p.envio) ? p.bloqueio?.texto ?? 'Envio em andamento. Aguarde alguns segundos e abra o pedido de novo.' : '';
  return (motivo ? `<section class="card"><div class="card-head"><h3>${icon('truck', 18)} Enviar à RastroCode</h3></div><div class="card-body"><div class="notice">${icon('info', 18)}<div><b>Não dá para enviar agora.</b> ${esc(motivo)}</div></div></div></section>` : '') +
    (podeEnviar ? `<section class="card"><div class="card-head"><h3>${icon('truck', 18)} Enviar à RastroCode</h3></div><div class="card-body">` +
      (!estado.configurado ? `<div class="notice notice--warning">${icon('alert', 18)}<div><b>Integração sem chave.</b> Configure <span class="mono">RASTROCODE_API_KEY</span> no servidor da loja (Vercel) e faça um novo deploy para enviar.</div></div>` :
      `<form class="form" data-enviar>` + (jaTemCodigo ? `<div class="notice notice--warning">${icon('alert', 18)}<div>Este pedido já tem o código <b class="mono">${esc(p.rastreio)}</b>. Enviar cria outro envio na RastroCode.</div></div>` : '') +
      `<label class="field"><span class="field-label">CPF ou CNPJ do cliente</span><input class="input" name="documento"${p.tem_cpf ? '' : ' required'} inputmode="numeric" autocomplete="off" maxlength="18" placeholder="${p.tem_cpf ? 'Usar o CPF registrado no pedido' : '000.000.000-00'}"><small class="field-help">${p.tem_cpf ? 'Este pedido já tem CPF registrado (criptografado): deixe vazio para usá-lo, ou digite outro CPF/CNPJ.' : 'Pedido sem CPF registrado. Digite o CPF/CNPJ do comprador; ele vai só para a RastroCode e não é salvo.'}</small></label>` +
      `<div data-problemas></div><p class="muted"><small>Nome, e-mail, telefone, endereço e produtos são enviados a partir do pedido gravado. O total enviado é a soma dos produtos (sem frete), como exige a RastroCode; brindes (R$ 0) não entram na lista. Identificador: <span class="mono">SC-${esc(p.numero)}</span>.</small></p>` +
      `<div class="row"><button class="btn btn--primary">${icon('truck', 16)} Enviar pedido</button></div></form>`) + '</div></section>' : '') +
    (p.envio === 'rejected' ? `<section class="card"><div class="card-head"><h3>${icon('truck', 18)} Enviar à RastroCode</h3></div><div class="card-body"><div class="notice notice--danger">${icon('alert', 18)}<div><b>Envio recusado.</b> ${esc(explicarErro(p.erro))} Corrija o que for preciso e libere um novo envio.</div></div>${json(p.resposta)}<div class="row"><button type="button" class="btn btn--secondary" data-liberar>Liberar novo envio</button></div></div></section>` : '') +
    (p.envio === 'needs_review' ? `<section class="card"><div class="card-head"><h3>${icon('truck', 18)} Enviar à RastroCode</h3></div><div class="card-body"><div class="notice notice--warning">${icon('alert', 18)}<div><b>Resultado incerto.</b> ${esc(explicarErro(p.erro))} O pedido pode ter sido criado. Procure <span class="mono">SC-${esc(p.numero)}</span> no painel da RastroCode antes de reenviar.</div></div>` +
      `<label class="check mt-1"><input type="checkbox" data-conferido> Conferi: o pedido NÃO está na RastroCode</label><div class="row"><button type="button" class="btn btn--secondary" data-liberar disabled>Liberar novo envio</button></div></div></section>` : '') +
    (p.envio === 'accepted' ? `<section class="card"><div class="card-head"><h3>${icon('check', 18)} Aceito pela RastroCode</h3></div><div class="card-body">${p.rastreio ? `<p class="muted"><small>Código <span class="mono">${esc(p.rastreio)}</span> registrado no pedido.${['confirmed', 'preparing'].includes(p.status) ? ' Quando entregar o pacote, use “Marcar como postado” em Pedidos, na parte Entrega e rastreamento.' : ''}</small></p>`
      : codigoDaResposta(p.resposta) ? `<div class="notice mt-1">${icon('info', 18)}<div>Código <b class="mono">${esc(codigoDaResposta(p.resposta))}</b> ainda não está no pedido.<div class="row"><button type="button" class="btn btn--primary btn--sm" data-registrar>${icon('truck', 15)} Registrar código no pedido</button></div></div></div>`
      : `<p class="muted"><small>${p.resposta?.data?.awaiting_credit === true ? 'A RastroCode aguarda crédito na conta para liberar o código. Depois de colocar crédito, copie o código do painel da RastroCode e use “Registrar envio” no pedido.' : 'A resposta não trouxe código de rastreio.'}</small></p>`}${p.resposta ? `<details class="mt-1"><summary class="muted">Resposta da RastroCode</summary>${json(p.resposta)}</details>` : ''}</div></section>` : '');
}

/** Liga os botões das seções acima. pronto() é chamado quando a situação mudou. */
export function ligarAcoesEnvio(corpo, ctx, p, pronto) {
  const form = corpo.querySelector('form[data-enviar]');
  if (form) {
    form.documento.oninput = () => { form.documento.value = docMask(form.documento.value); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!(await confirmar({ titulo: 'Enviar o pedido #' + p.numero + ' à RastroCode?', texto: (/\bteste\b/i.test(p.cliente || '') ? 'ATENÇÃO: o nome do cliente indica um pedido de TESTE. ' : '') + 'Cria um envio real para ' + (p.cliente || 'o cliente') + ' e pode consumir crédito da conta.', ok: 'Enviar pedido' }))) return;
      carregando(form.querySelector('button'), async () => {
        const alvo = form.querySelector('[data-problemas]');
        alvo.innerHTML = '';
        try {
          const r = await ctx.servidor(`${API}/pedidos/${encodeURIComponent(p.numero)}/enviar`, { documento: form.documento.value });
          form.documento.value = '';
          if (r.envio === 'accepted') { ctx.aviso('Pedido #' + p.numero + ' enviado à RastroCode' + (r.rastreio ? ' · código ' + r.rastreio + ' registrado no pedido.' : '.')); }
          else { ctx.aviso('Pedido #' + p.numero + ': ' + (ENVIOS[r.envio] || [r.envio])[0] + '.', r.envio === 'retry' ? 'info' : 'error'); }
          pronto();
        } catch (err) {
          const lista = err.dados?.problemas;
          if (lista?.length) alvo.innerHTML = `<div class="notice notice--danger">${icon('alert', 18)}<div><b>${esc(err.message)}</b><ul>${lista.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div></div>`;
          else ctx.falha(err);
          if (err.dados?.envio) pronto();
        }
      });
    };
  }
  const conferido = corpo.querySelector('[data-conferido]');
  const registrar = corpo.querySelector('[data-registrar]');
  if (registrar) registrar.onclick = () => carregando(registrar, async () => {
    try {
      const r = await ctx.servidor(`${API}/pedidos/${encodeURIComponent(p.numero)}/registrar-codigo`, {});
      ctx.aviso('Código ' + r.rastreio + ' registrado no pedido #' + p.numero + '.'); pronto();
    } catch (err) { ctx.falha(err); }
  });
  const liberar = corpo.querySelector('[data-liberar]');
  if (conferido) conferido.onchange = () => { liberar.disabled = !conferido.checked; };
  if (liberar) liberar.onclick = async () => {
    if (!(await confirmar({ titulo: 'Liberar novo envio?', texto: 'O pedido volta para a fila e poderá ser enviado de novo à RastroCode.', ok: 'Liberar' }))) return;
    carregando(liberar, async () => {
      try {
        await ctx.servidor(`${API}/pedidos/${encodeURIComponent(p.numero)}/liberar`, { conferido: Boolean(conferido?.checked) });
        ctx.aviso('Pedido #' + p.numero + ' liberado para novo envio.'); pronto();
      } catch (err) { ctx.falha(err); }
    });
  };
}

/**
 * Cartão da RastroCode no detalhe do pedido (Pedidos): mostra a ação ou o motivo, nunca some em silêncio.
 * Preenche o alvo quando o servidor responde, sem segurar o resto do pedido.
 */
export async function cartaoRastrocode(alvo, ctx, p, pronto) {
  const aviso = (html, tom = '') => { alvo.innerHTML = `<section class="card"><div class="card-head"><h3>${icon('truck', 18)} Enviar à RastroCode</h3></div><div class="card-body"><div class="notice${tom}">${icon(tom ? 'alert' : 'info', 18)}<div>${html}</div></div></div></section>`; };
  if (!PERFIS_ENVIO.includes(ctx.role)) return aviso('<b>Seu perfil não envia pedidos à RastroCode.</b> Peça a um administrador ou gerente.');
  aviso('Consultando a situação do envio…');
  let r;
  try { r = await ctx.servidor(`${API}/pedidos/${encodeURIComponent(p.numero)}`); }
  catch (e) {
    aviso(`<b>Não foi possível consultar o envio.</b> ${esc(e.message)}<div class="row"><button type="button" class="btn btn--secondary btn--sm" data-rc-repetir>${icon('refresh', 15)} Tentar de novo</button><a class="btn btn--ghost btn--sm" href="#/rastreio">Abrir Rastreio</a></div>`, ' notice--warning');
    alvo.querySelector('[data-rc-repetir]').onclick = () => cartaoRastrocode(alvo, ctx, p, pronto);
    return;
  }
  if (!r.migracao) return aviso('<b>Falta rodar a migração 012</b> (<span class="mono">db/migrations/012_shipping_dispatch.sql</span>) no Supabase para liberar o envio.', ' notice--warning');
  alvo.innerHTML = acoesEnvioHtml(r.pedido, r);
  ligarAcoesEnvio(alvo, ctx, r.pedido, pronto);
}

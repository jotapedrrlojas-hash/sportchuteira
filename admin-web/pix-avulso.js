// Gerar Pix (Mercado Pago): cobrança Pix avulsa com o valor escolhido, para vender pelo WhatsApp, cobrar diferença
// de troca, frete extra etc. O access token fica só no servidor da loja; esta tela chama /api/painel/pix-avulso.
import { esc, icon, brl, badge, dataHora, cabecalho, campo, tabelaViva, painelLateral, carregando, empty, toast } from './ui.js';

const API = '/api/painel/pix-avulso';
const SITUACOES = {
  creating: ['Gerando', 'info'], pending: ['Aguardando pagamento', 'warning'], paid: ['Pago', 'success'], expired: ['Expirado', 'neutral'],
  cancelled: ['Cancelado', 'neutral'], refunded: ['Devolvido', 'neutral'], failed: ['Não gerado', 'danger'],
};
const badgeSituacao = (s) => { const [t, tom] = SITUACOES[s] || [s, 'neutral']; return badge(t, tom); };
const VALIDADES = [['30m', '30 minutos'], ['1h', '1 hora'], ['24h', '24 horas'], ['3d', '3 dias'], ['7d', '7 dias']];
let ultimaValidade = '24h';

/** Máscara do valor: digita só números e vira 1.234,56. */
const mascaraValor = (input) => {
  input.addEventListener('input', () => {
    const d = input.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 7);
    input.value = d ? (Number(d) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  });
};

export async function pixAvulso(box, ctx) {
  let estado, lista = [], erroLista = null;
  try { estado = await ctx.servidor(API + '/estado'); }
  catch (e) {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Gerar Pix') + empty({ icone: 'alert', titulo: 'Não foi possível falar com o servidor da loja', texto: esc(e.message) +
      (e.status ? '' : ' Confira se ADMIN_PANEL_ORIGIN está configurada no servidor da loja com o endereço deste painel.') });
    return;
  }
  const pronto = estado.configurado && estado.migracao;
  if (pronto) { try { lista = await ctx.servidor(API + '/cobrancas'); } catch (e) { erroLista = e; } }
  if (!ctx.ativo()) return;
  const pagosHoje = lista.filter((c) => c.situacao === 'paid' && new Date(c.pago).toDateString() === new Date().toDateString());

  box.innerHTML = cabecalho('Gerar Pix', 'Crie uma cobrança Pix pelo Mercado Pago com o valor que quiser e envie o QR Code ou o copia e cola ao cliente.') +
    (!estado.configurado ? `<div class="notice notice--warning">${icon('alert', 18)}<div>Cadastre <span class="mono">MERCADOPAGO_PUBLIC_KEY</span> e <span class="mono">MERCADOPAGO_ACCESS_TOKEN</span> nas variáveis de ambiente do servidor da loja (Vercel) e faça um novo deploy.</div></div>` : '') +
    (!estado.migracao ? `<div class="notice notice--warning">${icon('alert', 18)}<div>Rode <span class="mono">db/migrations/038_pix_avulso.sql</span> no SQL Editor do Supabase para liberar as cobranças.</div></div>` : '') +
    (pronto ? '<div class="pixav-grid"><section class="card"><div class="card-head"><h3>' + icon('money', 18) + ' Nova cobrança</h3></div><div class="card-body">' +
      '<form class="form" data-nova novalidate>' +
      campo('Valor (R$)', '<input class="input pixav-valor" name="valor" required inputmode="numeric" autocomplete="off" placeholder="0,00" aria-describedby="pixav-valor-ajuda">', 'Entre R$ 1,00 e R$ 50.000,00.') +
      campo('Descrição', '<input class="input" name="descricao" required minlength="3" maxlength="150" placeholder="Ex.: Chuteira Nike Phantom nº 41 + frete">', 'Aparece para o cliente no app do banco.') +
      '<div class="form-grid">' + campo('Nome do cliente (opcional)', '<input class="input" name="nome" maxlength="120" autocomplete="off">') +
      campo('E-mail do cliente', '<input class="input" name="email" type="email" required maxlength="160" autocomplete="off">', 'O Mercado Pago exige um e-mail do pagador.') + '</div>' +
      '<div class="form-grid">' + campo('CPF ou CNPJ (opcional)', '<input class="input" name="cpf" inputmode="numeric" maxlength="18" autocomplete="off">') +
      campo('Validade do Pix', `<select class="select" name="validade">${VALIDADES.map(([v, t]) => `<option value="${v}"${v === ultimaValidade ? ' selected' : ''}>${t}</option>`).join('')}</select>`) + '</div>' +
      '<div data-erros></div>' +
      `<div class="row"><button class="btn btn--primary">${icon('sparkle', 16)} Gerar Pix</button></div></form></div></section>` +
      `<section class="card pixav-resumo"><div class="card-head"><h3>${icon('chart', 18)} Hoje</h3></div><div class="card-body"><p class="pixav-kpi"><b>${esc(brl(pagosHoje.reduce((s, c) => s + c.valor, 0)))}</b><span>${pagosHoje.length} Pix pago${pagosHoje.length === 1 ? '' : 's'} hoje</span></p>` +
      `<p class="muted"><small>O pagamento é confirmado pelo aviso do Mercado Pago (webhook "Order"). Se demorar, abra a cobrança e clique em Atualizar.</small></p></div></section></div>` +
      '<section class="card"><div class="card-head"><h3>' + icon('history', 18) + ' Últimas cobranças</h3></div>' +
      (erroLista ? empty({ icone: 'alert', titulo: 'Não foi possível carregar as cobranças', texto: esc(erroLista.message) }) : '<div data-tabela></div>') + '</section>' : '');
  if (!pronto) return;

  const form = box.querySelector('[data-nova]');
  mascaraValor(form.valor);
  form.onsubmit = (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    carregando(btn, async () => {
      const dados = Object.fromEntries(new FormData(form));
      const alvo = form.querySelector('[data-erros]');
      alvo.innerHTML = '';
      try {
        const c = await ctx.servidor(API + '/cobrancas', dados);
        ultimaValidade = dados.validade;
        toast('Pix gerado. Envie ao cliente.', 'success');
        form.reset();
        detalhe(c, ctx);
        ctx.recarregar();
      } catch (err) {
        const erros = err.dados?.erros ?? [err.message];
        alvo.innerHTML = `<div class="notice notice--danger">${icon('alert', 18)}<div>${erros.map(esc).join('<br>')}</div></div>`;
      }
    });
  };

  const tab = box.querySelector('[data-tabela]');
  if (tab) {
    tabelaViva(tab, [
      { chave: 'criado', titulo: 'Criado', classe: 'nowrap cell-first', valor: (r) => r.criado, html: (r) => esc(dataHora(r.criado)) },
      { chave: 'descricao', titulo: 'Descrição', html: (r) => `${esc(r.descricao)}${r.nome || r.email ? `<br><small class="muted">${esc(r.nome || r.email)}</small>` : ''}` },
      { chave: 'valor', titulo: 'Valor', classe: 'num', valor: (r) => r.valor, html: (r) => `<b>${esc(brl(r.valor))}</b>` },
      { chave: 'situacao', titulo: 'Situação', valor: (r) => (SITUACOES[r.situacao] || [r.situacao])[0], html: (r) => badgeSituacao(r.situacao) },
      { chave: 'abrir', titulo: '', sort: false, classe: 'actions-col', html: (r) => `<span class="btn btn--ghost btn--sm">${r.situacao === 'pending' ? 'QR Code' : 'Detalhes'} ${icon('chevron', 14)}</span>` },
    ], lista, { vazio: 'Nenhuma cobrança gerada ainda.', aoClicar: async (r) => {
      try { detalhe(await ctx.servidor(API + '/cobrancas/' + r.id), ctx); } catch (e) { ctx.falha(e); }
    } });
    tab.querySelector('table')?.classList.add('table--cards');
  }
}

function detalhe(c, ctx) {
  let timer = null, mudou = false;
  const d = painelLateral({ titulo: 'Pix ' + brl(c.valor), subtitulo: esc(dataHora(c.criado)), largura: 'md', aoFechar: () => { clearInterval(timer); if (mudou) ctx.recarregar(); } });
  const pintar = (c) => {
    const pendente = c.situacao === 'pending' && c.copiaECola;
    const zap = `https://wa.me/?text=${encodeURIComponent(`Olá${c.nome ? ', ' + c.nome.split(' ')[0] : ''}! Segue o Pix de ${brl(c.valor)} da SportsChuteiras (${c.descricao}).\n\nPix copia e cola:\n${c.copiaECola}`)}`;
    d.corpo.innerHTML =
      `<section class="card"><div class="card-body pixav-detalhe">${badgeSituacao(c.situacao)}<p class="pixav-total">${esc(brl(c.valor))}</p><p>${esc(c.descricao)}</p>` +
      (c.situacao === 'paid' ? `<div class="notice notice--success">${icon('check', 18)}<div><b>Pago</b>${c.pago ? ' em ' + esc(dataHora(c.pago)) : ''}. Confirmado pelo Mercado Pago.</div></div>` : '') +
      (pendente ? `<img class="pixav-qr" src="${esc(c.qr)}" alt="QR Code do Pix de ${esc(brl(c.valor))}" width="240" height="240">` +
        `<label class="field"><span class="field-label">Pix copia e cola</span><textarea class="input mono pixav-codigo" rows="4" readonly>${esc(c.copiaECola)}</textarea></label>` +
        `<div class="row"><button type="button" class="btn btn--primary" data-copiar>${icon('copy', 16)} Copiar código</button>` +
        `<a class="btn btn--secondary" href="${esc(zap)}" target="_blank" rel="noopener">${icon('whatsapp', 16)} Enviar no WhatsApp</a></div>` +
        (c.expira ? `<p class="muted"><small>Válido até ${esc(dataHora(c.expira))}. Esta tela confere o pagamento a cada 10 segundos.</small></p>` : '') : '') +
      `<dl class="dl mt-1">${c.nome ? `<dt>Cliente</dt><dd>${esc(c.nome)}</dd>` : ''}<dt>E-mail</dt><dd>${esc(c.email)}</dd>` +
      (c.mercadopago ? `<dt>Mercado Pago</dt><dd class="mono">${esc(c.mercadopago)}</dd>` : '') + '</dl>' +
      `<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-atualizar>${icon('refresh', 15)} Atualizar situação</button></div></div></section>`;
    d.corpo.querySelector('[data-copiar]')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(c.copiaECola); toast('Código Pix copiado.', 'success'); }
      catch { d.corpo.querySelector('.pixav-codigo').select(); toast('Selecione e copie o código.', 'info'); }
    });
    const btn = d.corpo.querySelector('[data-atualizar]');
    btn.onclick = () => carregando(btn, atualizar);
  };
  const atualizar = async () => {
    try {
      const novo = await ctx.servidor(API + '/cobrancas/' + c.id + '/atualizar', {});
      if (novo.situacao !== c.situacao) { mudou = true; if (novo.situacao === 'paid') toast('Pix pago!', 'success'); }
      c = novo; pintar(c);
      if (c.situacao !== 'pending') clearInterval(timer);
    } catch (e) { clearInterval(timer); ctx.falha(e); }
  };
  pintar(c);
  if (c.situacao === 'pending') timer = setInterval(() => { if (document.visibilityState === 'visible') atualizar(); }, 10_000);
}

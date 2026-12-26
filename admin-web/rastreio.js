// Rastreio (RastroCode): envia os pedidos pagos para a RastroCode, que gera o rastreio da entrega.
// A chave da RastroCode fica só no servidor da loja; esta tela chama /api/painel/rastrocode com a sessão do painel.
// Documento: usa o CPF já gravado (criptografado) no pedido; se não houver, é digitado aqui e não é salvo.
import { esc, icon, brl, badge, badgePedido, dataHora, cabecalho, tabelaViva, painelLateral, carregando, empty } from './ui.js';
import { API, ENVIOS, badgeEnvio, json, explicarErro, acoesEnvioHtml, ligarAcoesEnvio } from './rastrocode-envio.js';

let filtro = { busca: '', envio: '' };

export async function rastreio(box, ctx) {
  let estado;
  try { estado = await ctx.servidor(API + '/estado'); }
  catch (e) {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Rastreio (RastroCode)') + empty({ icone: 'alert', titulo: 'Não foi possível falar com o servidor da loja', texto: esc(e.message) +
      (e.status ? '' : ' Confira se ADMIN_PANEL_ORIGIN está configurada no servidor da loja com o endereço deste painel.') });
    return;
  }
  let pedidos = [], erroLista = null;
  if (estado.migracao) {
    const q = new URLSearchParams({ busca: filtro.busca, envio: filtro.envio });
    try { pedidos = await ctx.servidor(API + '/pedidos?' + q); } catch (e) { erroLista = e; }
  }
  if (!ctx.ativo()) return;
  const pendentes = pedidos.filter((p) => ['nao_enviado', 'pending', 'retry'].includes(p.envio) && ['confirmed', 'preparing'].includes(p.status)).length;
  const revisar = pedidos.filter((p) => ['rejected', 'needs_review'].includes(p.envio)).length;
  ctx.contador('rastreio', pendentes + revisar, revisar > 0);

  box.innerHTML = cabecalho('Rastreio (RastroCode)', 'Envie os pedidos pagos para a RastroCode. Ela gera o rastreio e acompanha a entrega do cliente.',
    `<button type="button" class="btn btn--secondary btn--sm" data-saldo${estado.configurado ? '' : ' disabled'}>${icon('refresh', 16)} Testar conexão</button>`) +
    `<section class="card"><div class="card-body"><div class="rc-status">` +
      `<div>${icon('plug', 18)} <b>Conexão</b> ${estado.configurado ? badge('Chave configurada no servidor', 'success') : badge('Sem chave', 'danger')}</div>` +
      `<div>${icon('db', 18)} <b>Banco</b> ${estado.migracao ? badge('Fila de envios ativa', 'success') : badge('Migração 012 pendente', 'warning')}</div>` +
      (estado.endpoint ? `<div class="muted"><small class="mono">${esc(estado.endpoint)}</small></div>` : '') +
    `</div><div data-saldo-res></div>` +
    (!estado.configurado ? `<div class="notice notice--warning mt-1">${icon('alert', 18)}<div>Cadastre <span class="mono">RASTROCODE_API_KEY</span> nas variáveis de ambiente do servidor da loja (Vercel) e faça um novo deploy. A chave nunca é colocada no painel.</div></div>` : '') +
    (!estado.migracao ? `<div class="notice notice--warning mt-1">${icon('alert', 18)}<div>Rode <span class="mono">db/migrations/012_shipping_dispatch.sql</span> no SQL Editor do Supabase para liberar a fila de envios.</div></div>` : '') +
    '</div></section>' +
    (estado.migracao ? '<section class="card">' +
      `<form class="toolbar" data-filtro><label class="search">${icon('search', 18)}<input name="busca" type="search" maxlength="80" placeholder="Número do pedido, cliente ou código de rastreio" value="${esc(filtro.busca)}" aria-label="Buscar"></label>` +
      `<select class="select" name="envio" aria-label="Situação na RastroCode"><option value="">Todas as situações</option>${Object.entries(ENVIOS).map(([v, [t]]) => `<option value="${v}"${filtro.envio === v ? ' selected' : ''}>${t}</option>`).join('')}</select>` +
      `<button class="btn btn--primary">${icon('filter', 16)} Filtrar</button></form>` +
      (erroLista ? empty({ icone: 'alert', titulo: 'Não foi possível carregar os pedidos', texto: esc(erroLista.message) }) : '<div data-tabela></div>') +
      '</section>' : '') +
    `<p class="muted mt-2"><small>Só aparecem pedidos com pagamento confirmado (últimos 100). Quando a RastroCode aceita o pedido, o código de rastreio é gravado no pedido. Aceito ainda não é postado: depois de entregar o pacote à transportadora, marque “Postado” em Pedidos → fila “Aceito, falta postar”. Só então o pedido passa a Enviado e o cliente vê o código no rastreio da loja.</small></p>`;

  const saldo = box.querySelector('[data-saldo]');
  saldo.onclick = () => carregando(saldo, async () => {
    const alvo = box.querySelector('[data-saldo-res]');
    try {
      const r = (await ctx.servidor(API + '/estado?saldo=1')).saldo;
      alvo.innerHTML = r?.ok ? `<div class="notice notice--success mt-1">${icon('check', 18)}<div><b>Conectado à RastroCode.</b> Saldo da conta:${json(r.response)}</div></div>`
        : `<div class="notice notice--danger mt-1">${icon('alert', 18)}<div><b>A RastroCode recusou a conexão</b> (${esc(r?.code ?? 'erro')}). ${esc(explicarErro(r?.code))}</div></div>`;
    } catch (e) { ctx.falha(e); }
  });

  const tab = box.querySelector('[data-tabela]');
  if (tab) {
    tabelaViva(tab, [
      { chave: 'numero', titulo: 'Pedido', classe: 'cell-first', valor: (r) => Number(r.numero), html: (r) => `<b>#${esc(r.numero)}</b>` },
      { chave: 'cliente', titulo: 'Cliente', html: (r) => `${esc(r.cliente)}<br><small class="muted">${esc(r.cidade)}/${esc(r.uf)}</small>` },
      { chave: 'criado', titulo: 'Data', classe: 'nowrap', html: (r) => esc(dataHora(r.criado)) },
      { chave: 'centavos', titulo: 'Valor', classe: 'num', valor: (r) => Number(r.centavos), html: (r) => `<b>${esc(brl(r.centavos))}</b>` },
      { chave: 'status', titulo: 'Pedido', html: (r) => badgePedido(r.status) },
      { chave: 'envio', titulo: 'RastroCode', valor: (r) => (ENVIOS[r.envio] || [r.envio])[0], html: (r) => badgeEnvio(r.envio) },
      { chave: 'rastreio', titulo: 'Rastreio', html: (r) => (r.rastreio ? `<span class="mono">${esc(r.rastreio)}</span>` : '<span class="muted">—</span>') },
      { chave: 'abrir', titulo: '', sort: false, classe: 'actions-col', html: (r) => `<span class="btn ${['nao_enviado', 'pending', 'retry'].includes(r.envio) ? 'btn--primary' : 'btn--ghost'} btn--sm">${['nao_enviado', 'pending', 'retry'].includes(r.envio) ? 'Enviar' : 'Detalhes'} ${icon('chevron', 14)}</span>` },
    ], pedidos, { vazio: filtro.busca || filtro.envio ? 'Nenhum pedido com esses filtros.' : 'Nenhum pedido pago ainda.', aoClicar: (p) => detalhe(p, ctx, estado) });
    tab.querySelector('table')?.classList.add('table--cards');
    const f = box.querySelector('[data-filtro]');
    f.onsubmit = (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); filtro = { busca: d.busca.trim(), envio: d.envio }; ctx.recarregar(); };
    f.envio.onchange = () => f.requestSubmit();
  }
}

function detalhe(p, ctx, estado) {
  const d = painelLateral({ titulo: 'Pedido #' + p.numero, subtitulo: esc(dataHora(p.criado)) + ' · ' + badgePedido(p.status), largura: 'md' });
  d.corpo.innerHTML =
    `<section class="card"><div class="card-head"><h3>${icon('users', 18)} Pedido</h3></div><div class="card-body"><dl class="dl">` +
    `<dt>Cliente</dt><dd>${esc(p.cliente)}</dd><dt>Destino</dt><dd>${esc(p.cidade)}/${esc(p.uf)}</dd><dt>Itens</dt><dd>${esc(p.itens)}</dd><dt>Valor</dt><dd>${esc(brl(p.centavos))}</dd>` +
    `<dt>RastroCode</dt><dd>${badgeEnvio(p.envio)}</dd>${p.tentativas ? `<dt>Tentativas</dt><dd>${esc(p.tentativas)}</dd>` : ''}` +
    (p.aceito_em ? `<dt>Aceito em</dt><dd>${esc(dataHora(p.aceito_em))}</dd>` : '') + (p.erro ? `<dt>Erro</dt><dd>${esc(explicarErro(p.erro))} <small class="mono muted">${esc(p.erro)}</small></dd>` : '') +
    (p.rastreio ? `<dt>Rastreio</dt><dd class="mono">${esc(p.rastreio)}${p.transportadora ? ' · ' + esc(p.transportadora) : ''}</dd>` : '') +
    `</dl></div></section>` +
    acoesEnvioHtml(p, estado);
  ligarAcoesEnvio(d.corpo, ctx, p, () => { d.fechar(); ctx.recarregar(); });
}

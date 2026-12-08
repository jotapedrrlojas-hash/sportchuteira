// Pedido manual (vendas fechadas no WhatsApp) — migração 036 (sc_pedido_manual).
// O pedido entra pago e "A preparar", com produtos reais do catálogo, baixa de estoque e cliente salvo.
// O CPF (opcional) vai para a loja, que grava criptografado (CPF_ENCRYPTION_KEY na Vercel).
import { esc, icon, brl, painelLateral, carregando, campo } from './ui.js';
import { escolherProdutos } from './seletor-produtos.js';

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const FORMAS = [['pix', 'Pix'], ['cartao', 'Cartão (maquininha)'], ['link', 'Link de pagamento'], ['transferencia', 'Transferência'], ['dinheiro', 'Dinheiro']];
const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_pedido_manual', { acao, dados });

/** "199,90" / "199.90" / "R$ 1.299,90" → centavos (null se inválido). */
export function centavos(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
const reais = (c) => (c / 100).toFixed(2).replace('.', ',');

export function novoPedidoManual(ctx, { aoCriar = () => {} } = {}) {
  const d = painelLateral({ titulo: 'Novo pedido manual', subtitulo: 'Venda fechada no WhatsApp (ou na loja física). O pedido entra pago e vai para “A preparar”.', largura: 'lg' });
  const itens = []; // { slug, nome, variantes, sku, quantidade, preco }
  const cliente = { nome: '', telefone: '', email: '', cpf: '', cep: '', rua: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' };
  let pg = { forma: 'pix', frete: '0,00', desconto: '0,00' };
  d.proteger(() => itens.length > 0 || Boolean(cliente.nome));

  const subtotal = () => itens.reduce((s, i) => s + (centavos(i.preco) ?? 0) * i.quantidade, 0);
  const total = () => subtotal() - (centavos(pg.desconto) ?? 0) + (centavos(pg.frete) ?? 0);
  const disp = (v) => (v.ilimitado ? 'disponível' : v.disponivel > 0 ? v.disponivel + ' em estoque' : 'sem estoque');

  const linhaItem = (i, n) => `<div class="pm-item"><div class="pm-item-nome"><b>${esc(i.nome)}</b>` +
    `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-tirar="${n}" aria-label="Remover ${esc(i.nome)}">${icon('trash', 16)}</button></div>` +
    '<div class="pm-item-campos">' +
    campo('Numeração', `<select class="select" data-item="${n}:sku">${i.variantes.map((v) => `<option value="${esc(v.sku)}"${v.sku === i.sku ? ' selected' : ''}${!v.ilimitado && v.disponivel < 1 ? ' disabled' : ''}>${esc(v.tamanho)}${i.variantes.some((x) => x.cor !== v.cor) ? ' · ' + esc(v.cor) : ''} (${esc(disp(v))})</option>`).join('')}</select>`) +
    campo('Qtd.', `<input class="input" type="number" min="1" max="99" inputmode="numeric" data-item="${n}:quantidade" value="${i.quantidade}">`) +
    campo('Preço unitário (R$)', `<input class="input" inputmode="decimal" data-item="${n}:preco" value="${esc(i.preco)}">`) + '</div></div>';

  const desenhar = () => {
    d.corpo.innerHTML = '<form class="form" data-pm novalidate>' +
      `<section class="card"><div class="card-head"><h3>${icon('box', 18)} Produtos</h3></div><div class="card-body form">` +
      (itens.length ? itens.map(linhaItem).join('') : '<p class="muted">Nenhum produto ainda.</p>') +
      `<div class="row"><button type="button" class="btn btn--secondary btn--sm" data-add>${icon('plus', 16)} Adicionar produto</button></div></div></section>` +
      `<section class="card"><div class="card-head"><h3>${icon('users', 18)} Cliente</h3></div><div class="card-body form"><div class="form-grid">` +
      campo('Nome completo', `<input class="input" name="nome" maxlength="120" autocomplete="off" required value="${esc(cliente.nome)}">`) +
      campo('Celular (WhatsApp)', `<input class="input" name="telefone" inputmode="tel" maxlength="20" placeholder="(11) 91234-5678" required value="${esc(cliente.telefone)}">`) +
      campo('E-mail (opcional)', `<input class="input" name="email" type="email" maxlength="160" value="${esc(cliente.email)}">`) +
      campo('CPF (opcional)', `<input class="input" name="cpf" inputmode="numeric" maxlength="14" value="${esc(cliente.cpf)}">`, 'Gravado criptografado.') +
      '</div></div></section>' +
      `<section class="card"><div class="card-head"><h3>${icon('truck', 18)} Endereço de entrega</h3></div><div class="card-body form"><div class="form-grid">` +
      campo('CEP', `<input class="input" name="cep" inputmode="numeric" maxlength="9" required value="${esc(cliente.cep)}">`) +
      campo('Rua', `<input class="input" name="rua" maxlength="160" required value="${esc(cliente.rua)}">`) +
      campo('Número', `<input class="input" name="numero" maxlength="20" required value="${esc(cliente.numero)}">`) +
      campo('Complemento', `<input class="input" name="complemento" maxlength="80" value="${esc(cliente.complemento)}">`) +
      campo('Bairro', `<input class="input" name="bairro" maxlength="80" required value="${esc(cliente.bairro)}">`) +
      campo('Cidade', `<input class="input" name="cidade" maxlength="80" required value="${esc(cliente.cidade)}">`) +
      campo('Estado', `<select class="select" name="uf" required><option value="">Escolha</option>${UFS.map((u) => `<option${u === cliente.uf ? ' selected' : ''}>${u}</option>`).join('')}</select>`) +
      '</div></div></section>' +
      `<section class="card"><div class="card-head"><h3>${icon('money', 18)} Pagamento</h3></div><div class="card-body form"><div class="form-grid">` +
      campo('Forma de pagamento', `<select class="select" data-pg="forma">${FORMAS.map(([v, t]) => `<option value="${v}"${v === pg.forma ? ' selected' : ''}>${t}</option>`).join('')}</select>`) +
      campo('Frete (R$)', `<input class="input" inputmode="decimal" data-pg="frete" value="${esc(pg.frete)}">`) +
      campo('Desconto (R$)', `<input class="input" inputmode="decimal" data-pg="desconto" value="${esc(pg.desconto)}">`) +
      '</div><div class="totals" data-totais></div>' +
      `<p class="muted"><small>Registre só vendas já pagas. O pedido aparece em Pedidos como pago e entra nos relatórios com origem “WhatsApp”.</small></p></div></section>` +
      `<div class="row"><button class="btn btn--primary">${icon('check', 16)} Registrar pedido pago</button></div></form>`;
    totais();
    ligar();
  };
  const totais = () => {
    const t = d.corpo.querySelector('[data-totais]');
    if (!t) return;
    const desc = centavos(pg.desconto) ?? 0, frete = centavos(pg.frete) ?? 0;
    t.innerHTML = `<div><span>Produtos</span><span>${esc(brl(subtotal()))}</span></div>` + (desc ? `<div><span>Desconto</span><span class="text-success">− ${esc(brl(desc))}</span></div>` : '') +
      `<div><span>Frete</span><span>${frete ? esc(brl(frete)) : 'Grátis'}</span></div><div class="total"><span>Total</span><span>${esc(brl(total()))}</span></div>`;
  };
  const lerCliente = () => { const f = d.corpo.querySelector('[data-pm]'); if (f) for (const k of Object.keys(cliente)) if (f.elements[k]) cliente[k] = f.elements[k].value; };

  function ligar() {
    const f = d.corpo.querySelector('[data-pm]');
    for (const el of f.querySelectorAll('[data-item]')) el.oninput = el.onchange = () => {
      const [n, k] = el.dataset.item.split(':'); const i = itens[Number(n)];
      if (k === 'sku') { i.sku = el.value; const v = i.variantes.find((x) => x.sku === el.value); if (v) { i.preco = reais(v.preco_centavos); f.querySelector(`[data-item="${n}:preco"]`).value = i.preco; } }
      else if (k === 'quantidade') i.quantidade = Math.max(1, Math.min(99, Number(el.value) || 1));
      else i.preco = el.value;
      totais();
    };
    for (const el of f.querySelectorAll('[data-pg]')) el.oninput = el.onchange = () => { pg[el.dataset.pg] = el.value; totais(); };
    for (const b of f.querySelectorAll('[data-tirar]')) b.onclick = () => { lerCliente(); itens.splice(Number(b.dataset.tirar), 1); desenhar(); };
    f.querySelector('[data-add]').onclick = async (e) => {
      lerCliente();
      const [p] = (await escolherProdutos(ctx, { titulo: 'Escolher produto', subtitulo: 'Toque no produto vendido.', multiplo: false })) ?? [];
      if (!p) return;
      await carregando(e.target.closest('button'), async () => {
        try {
          const variantes = await call(ctx, 'variantes', { slug: p.slug });
          if (!variantes.length) { ctx.falha(new Error('Este produto não tem numerações ativas.')); return; }
          const v = variantes.find((x) => x.ilimitado || x.disponivel > 0) || variantes[0];
          itens.push({ slug: p.slug, nome: p.nome, variantes, sku: v.sku, quantidade: 1, preco: reais(v.preco_centavos) });
          desenhar();
        } catch (err) { ctx.falha(err); }
      });
    };
    f.onsubmit = (e) => {
      e.preventDefault(); lerCliente();
      if (!itens.length) return ctx.falha(new Error('Adicione pelo menos um produto.'));
      if (itens.some((i) => !(centavos(i.preco) > 0))) return ctx.falha(new Error('Confira o preço dos produtos (ex.: 199,90).'));
      if (centavos(pg.frete) === null || centavos(pg.desconto) === null) return ctx.falha(new Error('Confira o frete e o desconto (ex.: 15,00).'));
      const skus = itens.map((i) => i.sku);
      if (new Set(skus).size !== skus.length) return ctx.falha(new Error('O mesmo produto e numeração aparece duas vezes: junte as quantidades.'));
      const cpf = cliente.cpf.replace(/\D/g, '');
      if (cpf && cpf.length !== 11) return ctx.falha(new Error('CPF incompleto (ou deixe em branco).'));
      carregando(f.querySelector('.btn--primary'), async () => {
        let r;
        try {
          r = await call(ctx, 'criar', {
            cliente: { ...cliente, cpf: undefined }, forma: pg.forma,
            frete_centavos: centavos(pg.frete), desconto_centavos: centavos(pg.desconto),
            itens: itens.map((i) => ({ sku: i.sku, quantidade: i.quantidade, preco_centavos: centavos(i.preco) })),
          });
        } catch (err) { return ctx.falha(err); }
        let aviso = 'Pedido #' + r.numero + ' registrado como pago.';
        if (cpf) {
          try { await ctx.chamarLoja('/api/painel/cpf', { acao: 'salvar', numero: r.numero, cpf }); }
          catch (err) { aviso += ' O CPF não foi salvo: ' + err.message; }
        }
        d.fechar(); ctx.aviso(aviso, aviso.includes('não foi salvo') ? 'error' : 'success'); aoCriar(r);
      });
    };
  }
  desenhar();
}

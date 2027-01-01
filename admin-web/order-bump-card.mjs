// Card "Complete seu pedido" (order bump): o mesmo HTML na loja (server/order-bump.mjs) e na prévia do painel (order-bump.js).
// O estilo é o admin-web/order-bump-card.css, também o mesmo nos dois. Sem dependências: esc e icon vêm de quem chama.
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const UNICO = /^(unico|u|tu|tam\.? unico|tamanho unico)$/;
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** "42", "Único" ou "P": numeração com "nº", tamanho único sem rótulo. */
export const tamanhoTexto = (size) => (!size || UNICO.test(semAcento(size)) ? '' : /^\d/.test(size) ? 'nº ' + size : 'Tam. ' + size);
const variacaoTexto = (v) => [tamanhoTexto(v.size), v.color].filter(Boolean).join(' · ') || 'Único';

/** Preço promocional, preço anterior só quando existe desconto de verdade, e a economia. */
function precoHtml(v, esc, icon, { aPartir = false } = {}) {
  const economia = v.normal_cents - v.price_cents;
  return '<p class="order-bump__preco">' +
    `<s data-bump-de${economia > 0 ? '' : ' hidden'}>De ${esc(brl(v.normal_cents))}</s>` +
    `<span class="order-bump__por">${aPartir ? '<small>a partir de</small> ' : economia > 0 ? '<small>por</small> ' : ''}<b data-bump-por>${esc(brl(v.price_cents))}</b></span>` +
    `<span class="order-bump__economia" data-bump-economia${economia > 0 ? '' : ' hidden'}>${icon('check', 14)} <span>Economize ${esc(brl(economia))}</span></span></p>`;
}

const fecho = '</form>';
const abre = (acao, o, classe = '') => `<form method="post" action="/carrinho/adicional"${classe ? ` class="${classe}"` : ''}><input type="hidden" name="acao" value="${acao}"><input type="hidden" name="oferta" value="${Number(o.id) || 0}">`;

const MOTIVOS = {
  condicao: 'O carrinho não tem mais o que dava direito a esta oferta, então o desconto perdeu a validade.',
  encerrada: 'Esta oferta terminou, então o desconto perdeu a validade.',
  repetido: 'Este produto já está no seu carrinho, então o desconto da oferta não vale para ele.',
  indisponivel: 'Este produto ficou sem estoque.',
};

/**
 * o: { id, estado: 'oferta' | 'adicionado' | 'perdido', motivo, title, description, product_name, variants, variant, quantity, rating }.
 * foto: HTML da imagem. Em "perdido" nada é cobrado até o cliente escolher.
 */
export function orderBumpCard(o, { esc, icon, foto = '' }) {
  const variacoes = o.variants ?? [];
  const nota = o.rating?.count ? `<p class="order-bump__nota">${icon('star', 14)} ${esc(String(o.rating.avg).replace('.', ','))} <span>(${Number(o.rating.count)})</span></p>` : '';
  const casca = (classe, corpo, extra = '') => `<section class="order-bump${classe}" data-order-bump="${Number(o.id) || 0}" data-estado="${esc(o.estado)}" aria-label="${esc(o.title)}">${extra}<div class="order-bump__foto">${foto}</div><div class="order-bump__corpo">${corpo}</div></section>`;

  if (o.estado === 'perdido') {
    const v = o.variant;
    return casca(' order-bump--perdido', `<h2>O desconto perdeu a validade</h2><p class="order-bump__nome">${esc(o.product_name)}${v && tamanhoTexto(v.size) ? ` <small>${esc(tamanhoTexto(v.size))}</small>` : ''}</p>` +
      `<p class="order-bump__texto">${esc(MOTIVOS[o.motivo] ?? MOTIVOS.condicao)} Ele não entra na compra até você escolher.</p><div class="order-bump__acoes">` +
      abre('remover', o) + `<button class="order-bump__botao order-bump__botao--neutro">Remover</button>` + fecho +
      (v && o.motivo !== 'indisponivel' ? abre('manter', o) + `<input type="hidden" name="preco" value="${Number(v.normal_cents)}"><button class="order-bump__botao">Comprar por ${esc(brl(v.normal_cents))}</button>` + fecho : '') + '</div>');
  }

  if (o.estado === 'adicionado') {
    const v = o.variant, q = o.quantity, max = Math.min(o.max_quantity ?? 1, v.max ?? 1);
    return casca(' order-bump--adicionado', `<h2>${esc(o.title)}</h2><p class="order-bump__nome">${esc(o.product_name)}</p><p class="order-bump__variacao">${esc(variacaoTexto(v))}${q > 1 ? ` · ${q} unidades` : ''}</p>` +
      precoHtml({ normal_cents: v.normal_cents * q, price_cents: v.price_cents * q }, esc, icon) +
      `<div class="order-bump__acoes"><span class="order-bump__ok" role="status">${icon('check', 18)} Adicionado</span>` +
      (max > 1 ? abre('quantidade', o, 'order-bump__qtd') + `<button name="quantidade" value="${q - 1}" aria-label="Diminuir quantidade"${q <= 1 ? ' disabled' : ''}>−</button><b aria-label="Quantidade">${q}</b><button name="quantidade" value="${q + 1}" aria-label="Aumentar quantidade"${q >= max ? ' disabled' : ''}>+</button>` + fecho : '') +
      abre('remover', o) + '<button class="order-bump__link">Remover</button>' + fecho + '</div>');
  }

  // Oferta: nada vem marcado; com mais de uma variação, o cliente escolhe antes de adicionar.
  const unica = variacoes.length === 1;
  const menor = [...variacoes].sort((a, b) => a.price_cents - b.price_cents)[0];
  const varios = variacoes.some((v) => v.price_cents !== menor.price_cents);
  const soTamanho = new Set(variacoes.map((v) => v.color)).size === 1;
  return casca('', `<h2>${esc(o.title)}</h2><p class="order-bump__nome">${esc(o.product_name)}</p>` +
    (o.description ? `<p class="order-bump__texto">${esc(o.description)}</p>` : '') + nota + precoHtml(menor, esc, icon, { aPartir: varios }) +
    abre('adicionar', o, 'order-bump__form') +
    (unica ? `<input type="hidden" name="sku" value="${esc(variacoes[0].sku)}">`
      : `<label class="order-bump__campo"><span class="sr-only">${soTamanho ? 'Tamanho' : 'Opção'}</span><select name="sku" required data-bump-variacao><option value="">${soTamanho ? 'Escolha o tamanho' : 'Escolha a opção'}</option>` +
        variacoes.map((v) => `<option value="${esc(v.sku)}" data-de="${Number(v.normal_cents)}" data-por="${Number(v.price_cents)}">${esc(soTamanho ? v.size : variacaoTexto(v))}${varios ? ' — ' + esc(brl(v.price_cents)) : ''}</option>`).join('') + '</select></label>') +
    `<button class="order-bump__botao">${icon('plus', 18)} Adicionar</button>` + fecho,
  '<span class="order-bump__selo">Recomendado</span>' + abre('esconder', o, 'order-bump__fechar') + `<button aria-label="Esconder esta oferta">${icon('close', 18)}</button>` + fecho);
}

/** "1.234,50" ou "116" → centavos; vazio ou inválido → null. */
export const paraCentavos = (v) => {
  const s = String(v ?? '').replace(/[R$\s]/g, '');
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return s && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
/** Mesma conta do banco (sports.order_bump_price), só para a prévia. */
export const precoOferta = (modo, valor, normal) => (!valor ? normal : modo === 'price' ? Math.min(valor, normal)
  : modo === 'percent' ? Math.max(normal - Math.round(normal * valor / 100), 1) : valor < normal ? normal - valor : normal);

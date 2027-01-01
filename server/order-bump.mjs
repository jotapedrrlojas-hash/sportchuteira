/**
 * Order bump do carrinho (migração 082): uma oferta adicional por vez, escolhida e precificada pelo banco.
 * O navegador guarda só a escolha (oferta, SKU e quantidade) no cookie sc_extra; preço, estoque e direito à oferta são
 * conferidos em toda tela e de novo no pedido. Sem a migração, o carrinho e a finalização ficam exatamente como antes.
 */
import { waitUntil } from '@vercel/functions';
import { orderBumpCard } from '../admin-web/order-bump-card.mjs';
import { visitorHasher, BOT } from './funil.mjs';

export const EXTRA = 'sc_extra';
export const EXTRA_OFF = 'sc_extra_off';
const CODE = (e) => (/^[A-Z0-9_]{1,40}$/.test(e?.code ?? '') ? e.code : 'SEM_CODIGO');

/** Cookie "oferta*sku*quantidade". Qualquer coisa fora do formato é ignorada. */
export function parseExtra(value) {
  const m = /^([1-9]\d{0,14})\*([A-Za-z0-9][A-Za-z0-9._-]{0,127})\*([1-9]|10)$/.exec(String(value ?? ''));
  return m ? { id: m[1], sku: m[2], quantity: Number(m[3]) } : null;
}
export const serializeExtra = (x) => `${x.id}*${x.sku}*${x.quantity}`;

export function orderBumpRepository(db, { log = console.error } = {}) {
  let ready = null, checkedAt = 0;
  const visitante = visitorHasher(db);
  async function isReady() {
    if (ready || Date.now() - checkedAt < 60_000) return Boolean(ready);
    checkedAt = Date.now();
    const { rows: [r] } = await db.query("SELECT to_regprocedure('sports.apply_order_bump(uuid,bigint,text,integer,integer)') IS NOT NULL AS ok").catch(() => ({ rows: [] }));
    ready = Boolean(r?.ok);
    return ready;
  }
  const consultar = async (items, gifts, extra = null) => {
    const { rows: [r] } = await db.query('SELECT sports.order_bump_for_cart($1::jsonb, $2::text[], $3::bigint, $4) AS r',
      [JSON.stringify(items.map((i) => ({ sku: i.sku, quantity: i.quantity }))), gifts.map((g) => g.sku), extra?.id ?? null, extra?.sku ?? null]);
    return r?.r ?? null;
  };
  return {
    isReady,
    /** Oferta para este carrinho, ou null. Falha aqui nunca derruba o carrinho. */
    async oferta(items, gifts = []) {
      try { return items.length && await isReady() ? await consultar(items, gifts) : null; } catch (error) { log('order-bump.oferta', CODE(error)); return null; }
    },
    /** Adicional escolhido: { estado: 'adicionado' | 'perdido', quantity, ...oferta } ou null. */
    async escolhido(items, gifts, extra) {
      if (!extra || !(await isReady())) return null;
      try {
        const o = await consultar(items, gifts, extra);
        if (!o) return null;
        return { ...o, estado: o.situacao === 'ok' ? 'adicionado' : 'perdido', motivo: o.situacao,
          quantity: Math.max(1, Math.min(extra.quantity, o.variant?.max ?? 1)) };
      } catch (error) { log('order-bump.escolhido', CODE(error)); return null; }
    },
    /** Preço da oferta no item do pedido (o banco confere tudo de novo). Lança P0130 se algo mudou. */
    async aplicar(orderId, item) {
      const { rows: [r] } = await db.query('SELECT sports.apply_order_bump($1::uuid, $2::bigint, $3, $4, $5) AS r', [orderId, item.bump, item.sku, item.quantity, item.unit_price_cents]);
      return r.r;
    },
    /** Item do pedido que veio da oferta: { bump_id, sku, quantity, discount_cents } ou null. */
    async doPedido(orderId) {
      if (!(await isReady())) return null;
      const { rows: [l] } = await db.query(`SELECT l.bump_id::text, i.sku_snapshot AS sku, l.quantity, l.discount_cents FROM sports.order_bump_lines l
        JOIN sports.order_items i ON i.order_id = l.order_id AND i.variant_id = l.variant_id WHERE l.order_id = $1`, [orderId]);
      return l ?? null;
    },
    /** Métrica anônima (view | add | remove), em segundo plano: nunca atrasa nem derruba a compra. */
    registrar(req, id, evento) {
      const ua = String(req.get('user-agent') ?? '');
      if (!/^[1-9]\d{0,14}$/.test(String(id)) || !ua || BOT.test(ua)) return;
      waitUntil((async () => {
        if (!(await isReady())) return;
        await db.query('SELECT sports.order_bump_event($1::bigint, $2, $3)', [String(id), evento, await visitante({ ip: req.ip ?? '', ua })]);
      })().catch((error) => log('order-bump.metrica', CODE(error))));
    },
  };
}

/** Área do card no carrinho (vazia quando não há oferta; ui.js troca só este pedaço ao adicionar ou remover). */
export const orderBumpArea = (o, { esc, icon, thumb, aviso = '' }) => `<div class="order-bump-area" data-bump-area aria-live="polite">${aviso}` +
  (o ? orderBumpCard(o, { esc, icon, foto: thumb({ storage_key: o.image, alt_text: o.product_name }) }) : '') + '</div>';

/**
 * Experiência comercial (migração 021): contador de campanha, mensagens de urgência com estoque real
 * e atributos por tipo de produto (bola, bolsa, garrafa, chuteira…).
 *
 * Degrada com segurança: sem a migração 021, nada disso aparece e a loja segue como antes.
 */
import { safeHref } from './vitrine-data.mjs';

const str = (v, max) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const safeCode = (error) => (/^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO');
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Nome público de cada atributo, na ordem em que aparece na página do produto. */
export const ATTRIBUTE_LABELS = [
  ['tipo_trava', 'Tipo de trava'], ['cano', 'Cano'], ['tamanho_bola', 'Tamanho da bola'], ['finalidade', 'Finalidade'],
  ['material', 'Material'], ['composicao', 'Composição'], ['capacidade', 'Capacidade'], ['dimensoes', 'Dimensões'],
  ['peso', 'Peso'], ['tamanho', 'Tamanho'], ['indicacao', 'Indicação'], ['garantia', 'Garantia'],
];
const PLACES = ['home', 'produto', 'topo'];

/** Normaliza a configuração salva no painel. O contador some sozinho depois do término. */
export function normalizeConversion(raw, now = Date.now()) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const ends = Date.parse(c.countdown?.ends_at ?? '');
  const countdown = c.countdown?.active === true && Number.isFinite(ends) && ends > now && str(c.countdown?.title, 80).length >= 3
    ? {
      title: str(c.countdown.title, 80), text: str(c.countdown.text, 160), ends_at: new Date(ends).toISOString(),
      href: c.countdown.href ? safeHref(c.countdown.href, '') : '',
      places: Array.isArray(c.countdown.places) ? PLACES.filter((p) => c.countdown.places.includes(p)) : ['home', 'produto'],
    }
    : null;
  const threshold = Number(c.low_stock?.threshold);
  const lowStock = c.low_stock?.active === true && Number.isInteger(threshold) && threshold >= 1 && threshold <= 10 && str(c.low_stock?.text, 80).includes('{n}')
    ? { threshold, text: str(c.low_stock.text, 80) } : null;
  const message = c.message?.active === true && str(c.message?.text, 140).length >= 5 ? { text: str(c.message.text, 140) } : null;
  return { countdown, lowStock, message };
}

/** Texto de "últimas unidades" com o saldo real (null se não se aplica). */
export function lowStockText(lowStock, freeUnits) {
  if (!lowStock || !Number.isInteger(freeUnits) || freeUnits < 1 || freeUnits > lowStock.threshold) return null;
  return lowStock.text.replaceAll('{n}', String(freeUnits));
}

export function experienceRepository(db, { log = console.error, ttl = 30_000 } = {}) {
  let ready = null;
  let checkedAt = 0;
  let cache = { at: 0, value: null };
  async function isReady() {
    if (ready || Date.now() - checkedAt < 60_000) return Boolean(ready);
    checkedAt = Date.now();
    const { rows: [r] } = await db.query(`SELECT to_regclass('sports.conversion_settings') IS NOT NULL
      AND to_regclass('sports.public_variant_stock') IS NOT NULL AND to_regclass('sports.public_product_attributes') IS NOT NULL AS ok`).catch(() => ({ rows: [] }));
    ready = Boolean(r?.ok);
    return ready;
  }
  const safe = async (fallback, fn) => {
    try { return (await isReady()) ? await fn() : fallback; } catch (error) { log('experiencia', safeCode(error)); return fallback; }
  };
  return {
    /** Contador, últimas unidades e mensagem (cache curto por instância). */
    conversion: () => safe(normalizeConversion({}), async () => {
      if (cache.value && Date.now() - cache.at < ttl) return normalizeConversion(cache.value);
      const { rows: [r] } = await db.query('SELECT config FROM sports.conversion_settings WHERE singleton');
      cache = { at: Date.now(), value: r?.config ?? {} };
      return normalizeConversion(cache.value);
    }),
    /** Atributos do produto, na ordem pública: [[rótulo, valor]]. */
    attributes: (slug) => safe([], async () => {
      if (!SLUG.test(slug ?? '')) return [];
      const { rows: [r] } = await db.query('SELECT attributes FROM sports.public_product_attributes WHERE slug = $1', [slug]);
      const a = r?.attributes ?? {};
      return ATTRIBUTE_LABELS.filter(([k]) => typeof a[k] === 'string' && a[k].trim()).map(([k, label]) => [label, str(a[k], 120)]);
    }),
    /** Saldo livre por numeração/cor: { "40|Preta": 2 } (estoque ilimitado não entra). */
    stock: (slug) => safe({}, async () => {
      if (!SLUG.test(slug ?? '')) return {};
      const { rows } = await db.query('SELECT size_label, color_label, free_units FROM sports.public_variant_stock WHERE slug = $1 AND NOT unlimited_stock', [slug]);
      return Object.fromEntries(rows.map((r) => [`${r.size_label}|${r.color_label}`, Number(r.free_units)]));
    }),
  };
}

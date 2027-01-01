/**
 * Funil próprio e anônimo (migração 019). O navegador avisa, via navigator.sendBeacon('/e'), quando alguém
 * vê uma página, vê um produto, busca, adiciona ao carrinho ou abre a finalização. Nada de cookie ou IP guardado:
 * só um resumo diário (sal do dia + IP + navegador) que deixa de poder ser ligado a alguém quando o sal é apagado.
 * Pedidos pagos e receita vêm do banco de pedidos, não destes eventos.
 * Sem a migração 019 o endpoint responde 204 e não grava nada.
 */
import { waitUntil } from '@vercel/functions';
import express from 'express';
import { createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';

export const FUNNEL_EVENTS = ['page_view', 'view_item', 'search', 'add_to_cart', 'begin_checkout'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|axios|node-fetch/i;

/** Valida o corpo enviado pelo navegador. Retorna null se não for um evento aceito. */
export function parseFunnelEvent(raw) {
  let d;
  try { d = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  if (!d || typeof d !== 'object' || !FUNNEL_EVENTS.includes(d.e)) return null;
  const slug = typeof d.slug === 'string' && d.slug.length <= 100 && SLUG.test(d.slug) ? d.slug : null;
  const int = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
  const term = d.e === 'search' && typeof d.q === 'string' ? d.q.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 100) : '';
  if (d.e === 'search' && !term) return null;
  // Campanha (utm_source/utm_campaign) só na visita de chegada; mesmas regras da atribuição do pedido.
  const utm = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 100) : '');
  const source = d.e === 'page_view' ? utm(d.us) : '', campaign = d.e === 'page_view' ? utm(d.uc) : '';
  return { event: d.e, slug, term: term || null, results: d.e === 'search' ? int(d.n, 1_000_000) : null, value: int(d.v, 100_000_000),
    utmSource: source && campaign ? source : null, utmCampaign: source && campaign ? campaign : null };
}

/** Resumo diário e anônimo do visitante (sal do dia + IP + navegador): (pedido) => 16 caracteres. */
export function visitorHasher(db) {
  let salt = { day: '', value: '' };
  return async ({ ip = '', ua = '' } = {}) => {
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    if (salt.day !== day) {
      const { rows: [r] } = await db.query('SELECT sports.funnel_salt() AS s');
      salt = { day, value: r.s };
    }
    return createHash('sha256').update(`${salt.value}|${ip}|${ua}`).digest('hex').slice(0, 16);
  };
}

export function createFunnel({ db, log = console.error }) {
  const router = express.Router();
  let ready = null; let checkedAt = 0; let utmColumns = false;
  const visitante = visitorHasher(db);

  async function isReady() {
    if (ready || Date.now() - checkedAt < 60_000) return Boolean(ready);
    checkedAt = Date.now();
    const { rows: [r] } = await db.query("SELECT to_regclass('sports.funnel_events') IS NOT NULL AS ok").catch(() => ({ rows: [] }));
    ready = Boolean(r?.ok);
    if (ready) {
      const { rows: [c] } = await db.query(`SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'sports' AND table_name = 'funnel_events' AND column_name = 'utm_campaign') AS ok`).catch(() => ({ rows: [] }));
      utmColumns = Boolean(c?.ok);
    }
    return ready;
  }
  /** Grava um evento (usado pelo endpoint e pelos testes). */
  async function record(ev, { ip = '', ua = '' } = {}) {
    if (!ev || !(await isReady())) return false;
    const visitor = await visitante({ ip, ua });
    if (utmColumns && ev.utmCampaign) {
      await db.query('INSERT INTO sports.funnel_events (event, visitor, product_slug, search_term, results, value_cents, utm_source, utm_campaign) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [ev.event, visitor, ev.slug, ev.term, ev.results, ev.value, ev.utmSource, ev.utmCampaign]);
    } else {
      await db.query('INSERT INTO sports.funnel_events (event, visitor, product_slug, search_term, results, value_cents) VALUES ($1, $2, $3, $4, $5, $6)',
        [ev.event, visitor, ev.slug, ev.term, ev.results, ev.value]);
    }
    return true;
  }

  const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: false, legacyHeaders: false, handler: (_q, r) => r.status(204).end() });
  router.post('/e', limiter, express.text({ type: () => true, limit: '2kb' }), async (req, res) => {
    res.status(204).end();
    const ua = String(req.get('user-agent') ?? '');
    const fetchSite = req.get('sec-fetch-site');
    if (!ua || BOT.test(ua) || (fetchSite && fetchSite !== 'same-origin')) return;
    // A resposta já foi: sem o waitUntil, a Vercel suspende a instância no meio da gravação e o evento se perde.
    waitUntil(record(parseFunnelEvent(req.body), { ip: req.ip ?? '', ua }).catch((error) => {
      log('funil.evento', /^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO');
    }));
  });
  return { router, record, isReady };
}

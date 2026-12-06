/**
 * Atribuição de campanha (migração 023): quem chega por um link com utm_source e utm_campaign (anúncio da Meta,
 * do TikTok etc.) leva a campanha num cookie próprio da loja por 30 dias (último clique). Quando o pedido é criado,
 * a campanha é gravada em sports.order_attribution e aparece em Painel → Campanhas (UTM).
 * O cookie guarda só os nomes da campanha (nada de identificador da pessoa).
 */
export const UTM_COOKIE = 'sc_utm';
const KEYS = ['source', 'medium', 'campaign', 'content', 'term'];
const MAX_AGE = 60 * 60 * 24 * 30;

/** Limpa um valor de UTM: sem caracteres de controle, espaços normalizados, até 100 caracteres. */
const clean = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100) : '');

/** UTMs de uma query (?utm_source=...&utm_campaign=...). Sem origem ou campanha, não há atribuição. */
export function parseUtm(query = {}) {
  const u = Object.fromEntries(KEYS.map((k) => [k, clean(Array.isArray(query['utm_' + k]) ? query['utm_' + k][0] : query['utm_' + k])]));
  if (!u.source || !u.campaign) return null;
  // Origem, mídia e campanha em minúsculas: "Meta" e "meta" são a mesma campanha no painel.
  for (const k of ['source', 'medium', 'campaign']) u[k] = u[k].toLowerCase();
  return u;
}

export const encodeUtm = (u) => KEYS.map((k) => encodeURIComponent(u[k] ?? '')).join('|');
export function decodeUtm(value) {
  const parts = String(value ?? '').split('|');
  if (parts.length !== KEYS.length) return null;
  try { return parseUtm(Object.fromEntries(KEYS.map((k, i) => ['utm_' + k, decodeURIComponent(parts[i])]))); } catch { return null; }
}

function readCookie(req, name) {
  const part = req.headers.cookie?.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  if (!part) return '';
  try { return decodeURIComponent(part.slice(name.length + 1)); } catch { return ''; }
}

/** Middleware: guarda a campanha do link (último clique) em páginas abertas com GET. */
export function captureUtm(req, res, next) {
  if (req.method === 'GET') {
    const u = parseUtm(req.query);
    if (u) {
      const secure = req.secure || req.get('x-forwarded-proto') === 'https' ? '; Secure' : '';
      res.append('Set-Cookie', `${UTM_COOKIE}=${encodeURIComponent(encodeUtm(u))}; Max-Age=${MAX_AGE}; Path=/; HttpOnly; SameSite=Lax${secure}`);
    }
  }
  next();
}

/** Campanha guardada neste navegador (ou null). */
export const utmFrom = (req) => decodeUtm(readCookie(req, UTM_COOKIE));

/** Grava a campanha do pedido. Sem a migração 023 ou sem campanha, não faz nada. Nunca impede o pedido. */
export function attributionRecorder(db, { log = console.error } = {}) {
  let ready = null; let checkedAt = 0;
  return async function record(orderId, req) {
    const u = utmFrom(req);
    if (!u) return false;
    try {
      if (!ready && Date.now() - checkedAt > 60_000) {
        checkedAt = Date.now();
        const { rows: [r] } = await db.query("SELECT to_regclass('sports.order_attribution') IS NOT NULL AS ok");
        ready = Boolean(r?.ok);
      }
      if (!ready) return false;
      await db.query(`INSERT INTO sports.order_attribution (order_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term)
        VALUES ($1, $2, nullif($3, ''), $4, nullif($5, ''), nullif($6, '')) ON CONFLICT (order_id) DO NOTHING`,
      [orderId, u.source, u.medium, u.campaign, u.content, u.term]);
      return true;
    } catch (error) {
      log('checkout.atribuicao.erro', /^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO');
      return false;
    }
  };
}

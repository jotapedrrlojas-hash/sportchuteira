/**
 * Cupom guardado neste navegador (cookie sc_cupom, 30 dias): o pop-up de WhatsApp grava BEMVINDO15 e o carrinho e a
 * finalização aplicam sozinhos quando a compra atinge o mínimo. O cookie guarda só o CÓDIGO; o desconto é sempre
 * recalculado pelo banco (sports.coupon_evaluate), então trocar o cookie à mão não dá desconto nenhum além do que um
 * cupom válido já daria digitando no campo. Não é HttpOnly de propósito: o pop-up lê para não aparecer a quem já tem cupom.
 */
export const COUPON_COOKIE = 'sc_cupom';
export const WELCOME_COUPON = 'BEMVINDO15';
const MAX_AGE = 60 * 60 * 24 * 30;

export const normalizeCoupon = (value) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);

export function savedCoupon(req) {
  const part = req.headers.cookie?.split(';').map((s) => s.trim()).find((s) => s.startsWith(COUPON_COOKIE + '='));
  if (!part) return '';
  try { return normalizeCoupon(decodeURIComponent(part.slice(COUPON_COOKIE.length + 1))); } catch { return ''; }
}

const secureFlag = (req) => (req.secure || req.get?.('x-forwarded-proto') === 'https' ? '; Secure' : '');
export function saveCoupon(req, res, code) {
  const c = normalizeCoupon(code);
  if (c.length < 3) return;
  res.append('Set-Cookie', `${COUPON_COOKIE}=${c}; Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${secureFlag(req)}`);
}
export const forgetCoupon = (req, res) => res.append('Set-Cookie', `${COUPON_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag(req)}`);

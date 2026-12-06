/**
 * Logos das formas de pagamento (Pix e bandeiras de cartão), servidos de /assets/pagamento/*.svg.
 * Fontes: Pix — logo oficial do Banco Central (Wikimedia Commons, domínio público);
 * bandeiras — github.com/aaronfagan/svg-credit-card-payment-icons (Apache-2.0, estilo flat-rounded).
 * Só aparecem as bandeiras de `cardBrands` (store-config.mjs), ou seja, o que o gateway realmente aceita.
 */
import { cardBrands } from './store-config.mjs';

export const PAYMENT_ICONS = {
  pix: 'Pix', visa: 'Visa', mastercard: 'Mastercard', elo: 'Elo', amex: 'American Express',
  hipercard: 'Hipercard', diners: 'Diners Club', discover: 'Discover', hiper: 'Hiper',
};

/** Lista de logos. `card` permite ao checkout desligar as bandeiras quando o cartão não está disponível naquele pedido. */
export function paymentBadges({ card = true, className = '' } = {}) {
  const keys = ['pix', ...(card ? cardBrands : [])].filter((k) => PAYMENT_ICONS[k]);
  return `<ul class="pay-badges${className ? ' ' + className : ''}" aria-label="Formas de pagamento aceitas">` +
    keys.map((k) => `<li class="pay-badge pay-badge--${k}"><img src="/assets/pagamento/${k}.svg" alt="${PAYMENT_ICONS[k]}" title="${PAYMENT_ICONS[k]}" width="46" height="30" loading="lazy" decoding="async"></li>`).join('') + '</ul>';
}

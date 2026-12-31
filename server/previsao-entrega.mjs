/**
 * Previsão de entrega de um pedido já pago, só com prazos reais: com o envio registrado, o prazo da transportadora;
 * antes disso, o prazo do frete escolhido. Usada na página do pedido (checkout) e na conta do cliente.
 */
import { addDeliveryDays, todayInBrazil } from './frete.mjs';

// Dias com o calendário da cotação (todos os dias, menos feriados nacionais), a partir da data em São Paulo.
export const dataEntrega = (from, n) => new Date(addDeliveryDays(todayInBrazil(new Date(from)), n) + 'T12:00:00Z');

/** Date ou null. frete: opção escolhida ({ days, maxDays }), se ainda existir. */
export function previsaoEntrega({ shipment, pagoEm, frete }) {
  if (shipment?.shipped_at && shipment.estimated_business_days) return dataEntrega(shipment.shipped_at, shipment.estimated_business_days);
  return frete && pagoEm ? dataEntrega(pagoEm, frete.maxDays ?? frete.days) : null;
}

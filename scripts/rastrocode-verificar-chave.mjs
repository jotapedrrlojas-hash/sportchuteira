/**
 * Verifica a chave da Rastrocode consultando o saldo (GET /api/v1/balance).
 * Não cria pedidos. Uso: node --env-file=.env scripts/rastrocode-verificar-chave.mjs
 */
import { createRastrocodeClient } from '../server/rastrocode.mjs';

const client = createRastrocodeClient({
  apiKey: process.env.RASTROCODE_API_KEY?.trim(),
  baseUrl: process.env.RASTROCODE_API_BASE_URL || 'https://app.rastrocode.site',
});
if (!client) {
  console.error('RASTROCODE_API_KEY ausente ou em formato inválido.');
  process.exit(1);
}
const result = await client.balance();
if (result.ok) {
  console.log('Chave aceita pela Rastrocode (HTTP ' + result.status + '). Resposta do saldo:');
  console.log(JSON.stringify(result.response, null, 2));
} else {
  console.error('Consulta recusada ou indisponível: ' + result.code + (result.status === 401 || result.status === 403 ? ' — confira se a chave é a nova.' : ''));
  process.exit(2);
}

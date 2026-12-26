/**
 * RastroCode de mentira para o ambiente LOCAL (scripts/dev-local.mjs com RASTROCODE_FALSO=<status HTTP>). Não faz rede e
 * nunca é usado em produção. O formato de sucesso é o observado em produção (ver server/rastrocode.mjs).
 */
export const rastrocodeFalso = (status = 201) => async (url, { method, body } = {}) => {
  const ok = status < 300;
  const pedido = method === 'POST' ? JSON.parse(body) : null;
  const dados = !pedido ? { exemplo_local: true } : ok
    ? { success: true, data: { status: 'paid', tracking_code: 'LOCAL' + pedido.transaction_id.replace(/\D/g, '').padStart(6, '0'), transaction_id: pedido.transaction_id, awaiting_credit: false } }
    : { exemplo_local: 'recusado' };
  return { ok: ok || !pedido, status: pedido ? status : 200, headers: new Headers(), json: async () => dados };
};

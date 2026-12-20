/**
 * Pushover (https://pushover.net/api): app de iPhone que toca um som próprio com o painel fechado, o que a web não permite.
 * Usado só para venda paga, Pix avulso pago e avisos disparados no painel com o som de venda. Vai para o celular do dono.
 *   PUSHOVER_TOKEN — chave do aplicativo criado em pushover.net (30 letras e números)
 *   PUSHOVER_USER  — chave do usuário, na tela inicial de pushover.net (30 letras e números)
 *   PUSHOVER_SOM   — opcional: nome do som enviado no site do Pushover; sem ela, a caixa registradora que já vem no app
 */
const CHAVE = /^[A-Za-z0-9]{30}$/;

/** null = não configurado; { error } = configurado errado (sem mostrar valores). */
export function pushoverConfig(env = process.env) {
  const token = env.PUSHOVER_TOKEN?.trim(), user = env.PUSHOVER_USER?.trim(), som = env.PUSHOVER_SOM?.trim() || 'cashregister';
  if (!token && !user) return null;
  if (!token || !user) return { error: `Falta ${token ? 'PUSHOVER_USER' : 'PUSHOVER_TOKEN'} na Vercel` };
  for (const [nome, v] of [['PUSHOVER_TOKEN', token], ['PUSHOVER_USER', user]]) if (!CHAVE.test(v)) return { error: `${nome} inválido: são 30 letras e números` };
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(som)) return { error: 'PUSHOVER_SOM inválido: use o nome do som, sem espaços' };
  return { token, user, som };
}

export function createPushover({ token, user, som }, { fetch: chamar = fetch, tempoMs = 8000 } = {}) {
  return {
    /** { ok } ou { ok: false, codigo }. Nunca lança erro: quem chama manda o aviso pelo painel no lugar. */
    async send({ titulo, corpo }) {
      try {
        const r = await chamar('https://api.pushover.net/1/messages.json', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(tempoMs),
          body: JSON.stringify({ token, user, sound: som, title: [...titulo].slice(0, 250).join(''), message: [...(corpo || titulo)].slice(0, 1024).join('') }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.status === 1) return { ok: true };
        return { ok: false, codigo: j.token === 'invalid' ? 'token_invalido' : j.user === 'invalid' ? 'usuario_invalido' : r.status === 429 ? 'limite' : 'http_' + r.status };
      } catch { return { ok: false, codigo: 'sem_resposta' }; }
    },
  };
}

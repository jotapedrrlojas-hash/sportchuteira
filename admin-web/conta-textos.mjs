// Configuração da área do cliente (parte `account_page` de sc_home). Campo vazio = texto/imagem padrão.
// Compartilhado pelo painel (admin-web/conta-pagina.js) e pelo servidor (server/conta-cliente.mjs, server/vitrine-data.mjs).

const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*){0,3}$/;
const imageKey = (v) => { const s = str(v, 200); return KEY.test(s) && !s.includes('..') ? s : ''; };

/** Textos editáveis: chave → [rótulo, limite, padrão, textarea?]. */
export const CONTA_TEXTOS = {
  login_title: ['Título da entrada', 40, 'Sua conta, seu jogo.'],
  login_subtitle: ['Subtítulo da entrada', 80, 'Entre ou crie sua conta.'],
  login_button: ['Botão da entrada', 30, 'Continuar com e-mail'],
  help_text: ['Texto do atendimento', 240, 'Conte o que aconteceu. A loja responde aqui na sua conta e pelos canais de atendimento.', true],
  exchange_text: ['Texto de trocas e devoluções', 240, 'Escolha o pedido e diga o que você precisa. O atendimento confere e passa as instruções antes de qualquer envio.', true],
};

/** Módulos que o painel pode desligar: chave → [rótulo, o que muda na loja]. Pedidos e Configurações ficam sempre ligados. */
export const CONTA_MODULOS = {
  cadastro: ['Cadastro antes da primeira compra', 'Desligado: só entra quem já comprou.'],
  favoritos: ['Favoritos', 'Favoritos salvos na conta e iguais em todos os aparelhos.'],
  enderecos: ['Meus endereços', 'Endereços salvos, usados para preencher a finalização.'],
  cupons: ['Meus cupons', 'Cupom guardado para a próxima compra e cupons já usados.'],
  trocas: ['Trocas e devoluções', 'Solicitação de troca, devolução ou defeito ligada ao pedido.'],
  atendimento: ['Mensagem ao atendimento', 'Formulário que abre um chamado. WhatsApp e e-mail continuam visíveis.'],
};

export const txtConta = (cfg, k) => (cfg && typeof cfg[k] === 'string' && cfg[k]) || CONTA_TEXTOS[k][2];
export const moduloLigado = (cfg, k) => !(Array.isArray(cfg?.off) && cfg.off.includes(k));

/** Valida o que veio do painel. Devolve só o que for válido e diferente do padrão. */
export function limparConta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, [, max, padrao]] of Object.entries(CONTA_TEXTOS)) {
    const s = str(raw[k], max);
    if (s && s !== padrao) out[k] = s;
  }
  const img = imageKey(raw.image); if (img) out.image = img;
  const off = Object.keys(CONTA_MODULOS).filter((k) => Array.isArray(raw.off) && raw.off.includes(k));
  if (off.length) out.off = off;
  return out;
}

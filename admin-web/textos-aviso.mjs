// Textos das notificações que o dono edita em Painel → Notificações. Usado pelo servidor (server/notificacoes-painel.mjs)
// e pela prévia do painel: os dois montam a mensagem com a mesma função.
// Sem nome, telefone ou e-mail de cliente nos campos: a notificação aparece na tela bloqueada.
export const LIMITE = { titulo: 120, corpo: 500 };
const HOJE = { vendas_hoje: 'Vendas de hoje', total_hoje: 'Faturamento de hoje' };
export const TEXTOS = {
  venda: {
    nome: 'Venda paga', campos: { valor: 'Valor do pedido', pedido: 'Número do pedido', metodo: 'Pix ou cartão', produto: 'Produto', ...HOJE },
    exemplo: { valor: 'R$ 349,90', pedido: '1042', metodo: 'Pix', produto: 'Chuteira Campo Pro (41)', vendas_hoje: '3 vendas', total_hoje: 'R$ 1.049,70' },
    estilos: {
      Completo: { titulo: '💰 Venda paga · {valor}', corpo: 'Pedido #{pedido} · {metodo}\n{produto}\nHoje: {vendas_hoje} · {total_hoje}' },
      Direto: { titulo: 'Venda aprovada!', corpo: 'Valor: {valor}' },
      Animado: { titulo: '⚽ GOOOL! {valor} na conta', corpo: '{produto}\nPlacar de hoje: {vendas_hoje} · {total_hoje}' },
    },
  },
  pix_avulso: {
    nome: 'Pix avulso pago', campos: { valor: 'Valor do Pix', ...HOJE },
    exemplo: { valor: 'R$ 150,00', vendas_hoje: '3 vendas', total_hoje: 'R$ 1.049,70' },
    estilos: {
      Completo: { titulo: '💰 Pix avulso pago · {valor}', corpo: 'Cobrança gerada no painel (Vendas → Gerar Pix).\nPedidos da loja hoje: {vendas_hoje} · {total_hoje}' },
      Direto: { titulo: 'Pix recebido!', corpo: 'Valor: {valor}' },
      Animado: { titulo: '⚡ Caiu o Pix: {valor}', corpo: 'Cobrança avulsa paga. Segue o jogo!' },
    },
  },
  pagamento: {
    nome: 'Pagamento pendente', campos: { situacao: 'Pix gerado ou cartão iniciado', valor: 'Valor do pedido', pedido: 'Número do pedido', produto: 'Produto' },
    exemplo: { situacao: '🧾 Pix gerado', valor: 'R$ 349,90', pedido: '1043', produto: 'Chuteira Society Max (40)' },
    estilos: {
      Completo: { titulo: '{situacao} · {valor}', corpo: 'Pedido #{pedido} aguardando pagamento\n{produto}' },
      Direto: { titulo: '{situacao}', corpo: 'Valor: {valor}' },
      Animado: { titulo: '👀 Tem {valor} na marca do pênalti', corpo: '{situacao} · pedido #{pedido}\n{produto}' },
    },
  },
};
export const padrao = (tipo) => TEXTOS[tipo].estilos.Completo;

const CAMPO = /\{([a-z_]+)\}/g;
/** Troca os campos pelos valores. Trecho (entre " · ") com campo sem valor some, e linha vazia também. */
export function preencher(texto, dados) {
  return texto.split('\n').map((linha) => linha.split(' · ')
    .filter((t) => [...t.matchAll(CAMPO)].every(([, c]) => dados[c] != null && dados[c] !== ''))
    .map((t) => t.replace(CAMPO, (_, c) => String(dados[c]))).join(' · ')).filter((l) => l.trim()).join('\n');
}
/** Mensagem pronta do tipo, com o texto salvo ou o padrão. */
export function montarAviso(tipo, dados, salvo = null) {
  const m = salvo?.titulo ? salvo : padrao(tipo);
  return { titulo: preencher(m.titulo, dados) || preencher(padrao(tipo).titulo, dados), corpo: preencher(m.corpo ?? '', dados) };
}
/** Título e mensagem escritos à mão: { texto } limpo ou { erro } para mostrar. */
export function limparAviso(entrada) {
  if (typeof entrada?.titulo !== 'string' || typeof (entrada.corpo ?? '') !== 'string') return { erro: 'Texto inválido.' };
  const titulo = entrada.titulo.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const corpo = (entrada.corpo ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim();
  if (!titulo) return { erro: 'Escreva o título.' };
  if (titulo.length > LIMITE.titulo || corpo.length > LIMITE.corpo) return { erro: `Texto longo demais (título até ${LIMITE.titulo} letras, mensagem até ${LIMITE.corpo}).` };
  return { texto: { titulo, corpo } };
}
/** Igual, para os textos com campos ({valor}, {pedido}...) que o dono salva. */
export function validarTexto(tipo, entrada) {
  if (typeof tipo !== 'string' || !Object.hasOwn(TEXTOS, tipo)) return { erro: 'Tipo de aviso inválido.' };
  const v = limparAviso(entrada);
  if (v.erro) return v;
  const errado = [...(v.texto.titulo + '\n' + v.texto.corpo).matchAll(/\{([^{}\n]*)\}/g)].find(([, c]) => !Object.hasOwn(TEXTOS[tipo].campos, c));
  if (errado) return { erro: `O campo ${errado[0]} não existe neste aviso.` };
  return v;
}

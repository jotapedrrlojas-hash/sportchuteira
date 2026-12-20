/**
 * Resumos do dia (9h, 15h e 21h) escritos por IA — API da Anthropic pelo SDK oficial.
 * Os números vêm sempre do banco: a IA só escreve o texto. Se ela usar um número que não está nos dados, demorar ou
 * falhar, quem chamou manda o resumo fixo no lugar (o aviso nunca deixa de sair por causa da IA).
 * Usa a mesma ANTHROPIC_API_KEY das avaliações. Nenhum dado de cliente vai para a IA, só totais e nomes de produtos.
 */
import { IaError } from './avaliacoes-ia.mjs';

const SISTEMA = `Você escreve a notificação de resumo de vendas que o dono da SportsChuteiras, loja brasileira de chuteiras, recebe no iPhone.
Escreva em português do Brasil, com personalidade: criativo, curto, como um parceiro que acompanha a loja de perto.

- Título: até 60 caracteres, com o número mais importante do período.
- Mensagem: até 280 caracteres, em 2 a 4 linhas curtas. Inclua o faturamento quando houver, uma comparação ou destaque, e termine com uma ação prática que os dados peçam.
- Copie os números exatamente como estão nos dados, em algarismos. Não calcule, arredonde nem invente número, prazo, desconto ou fato.
- Faturamento não é lucro. Só fale de lucro, prejuízo, ROAS ou ROI se estiverem nos dados, com o mesmo nome e sentido (prejuízo e ROI negativo continuam negativos).
- Dia fraco: seja honesto e motivador, sem fingir que foi bom e sem drama.
- Se o dono pedir um estilo, é ele que manda no tom e nos temas. As regras de números e de tamanho continuam valendo.
- Não use metáforas de futebol, a menos que o estilo peça.
- Cada resumo é único: não repita a ideia, a piada, a abertura nem a estrutura dos anteriores.
- No máximo 3 emojis. Sem hashtag e sem markdown.`;
const ESQUEMA = { type: 'object', properties: { titulo: { type: 'string' }, corpo: { type: 'string' } }, required: ['titulo', 'corpo'], additionalProperties: false };
const PERIODO = { manha: 'manhã: balanço de ontem e meta de hoje', tarde: 'tarde: parcial de hoje até agora', noite: 'noite: fechamento de hoje' };

const numeros = (t) => String(t).match(/\d+(?:[.,]\d+)*/g) ?? [];
/** Números do texto que não existem nos dados (qualquer um = texto recusado). */
export function numerosInventados(texto, fatos) {
  const validos = new Set(numeros(fatos));
  return numeros(texto).filter((n) => !validos.has(n));
}

export function createResumoIA({ client, model = 'claude-opus-5-5', tempoMs = 18_000 }) {
  /** base = resumo fixo (titulo, corpo); anteriores = últimos resumos enviados; estilo = pedido do dono. */
  return async function escrever({ turno, base, anteriores = [], estilo = '' }) {
    const fatos = `${base.titulo}\n${base.corpo}`;
    let res;
    try {
      res = await client.beta.messages.create({
        model, max_tokens: 4000, system: SISTEMA,
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
        messages: [{ role: 'user', content: `Período: ${PERIODO[turno]}.\n\n<dados>\n${fatos}\n</dados>\n\n` +
          `<resumos_anteriores>\n${anteriores.map((a) => `${a.titulo}\n${a.corpo}`).join('\n---\n') || 'nenhum'}\n</resumos_anteriores>` +
          (estilo ? `\n\n<estilo_pedido_pelo_dono>\n${estilo}\n</estilo_pedido_pelo_dono>` : '') }],
      }, { timeout: tempoMs, maxRetries: 0 }); // a função da Vercel tem 30 s: uma tentativa e, se falhar, o texto fixo
    } catch (e) {
      throw new IaError(e?.status === 401 ? 'chave_invalida' : e?.status === 429 ? 'limite' : e?.status ? 'api_' + e.status : 'sem_resposta');
    }
    if (res.stop_reason !== 'end_turn') throw new IaError(res.stop_reason === 'refusal' ? 'recusado' : 'incompleto');
    let r;
    try { r = JSON.parse(res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { throw new IaError('resposta_invalida'); }
    const titulo = String(r.titulo ?? '').replace(/\s+/g, ' ').trim(), corpo = String(r.corpo ?? '').trim();
    if (!titulo || !corpo || titulo.length > 110 || corpo.length > 600) throw new IaError('tamanho');
    if (numerosInventados(titulo + '\n' + corpo, fatos).length) throw new IaError('numero_inventado');
    return { titulo, corpo };
  };
}

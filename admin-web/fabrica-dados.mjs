// Fábrica de Criativos: contas puras da tela (testadas em tests/fabrica-criativos.test.mjs).

/** Código que a equipe cola no Studio: endereço do banco, chave pública e a chave secreta daquele computador. */
export const codigoDeConexao = ({ url, apikey, chave }) =>
  'SCF1.' + btoa(JSON.stringify({ u: url, k: apikey, s: chave })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Junta as peças do mesmo lote e do mesmo Studio, na ordem em que chegam (mais novas primeiro). Peça sem lote fica sozinha. */
export function agrupar(pecas) {
  const grupos = new Map();
  for (const p of pecas) {
    const id = p.lote ? p.estudio + ':' + p.lote : 'peca:' + p.id;
    if (!grupos.has(id)) grupos.set(id, { id, nome: (p.lote && p.lote_nome) || p.nome, lote: Boolean(p.lote), pecas: [] });
    grupos.get(id).pecas.push(p);
  }
  return [...grupos.values()].map((g) => {
    const validas = g.pecas.filter((p) => p.status !== 'cancelado');
    return { ...g, pecas: g.pecas.toReversed(), criado_em: g.pecas[0].criado_em, prontas: g.pecas.filter((p) => p.status === 'concluido').length,
      ativo: g.pecas.some((p) => p.status === 'fila' || p.status === 'processando'),
      progresso: validas.length ? validas.reduce((s, p) => s + (p.status === 'concluido' ? 1 : p.status === 'processando' ? p.progresso : 0), 0) / validas.length : 0 };
  });
}

export const FILTROS = {
  todas: ['Todas', () => true],
  andamento: ['Em produção', (p) => p.status === 'fila' || p.status === 'processando'],
  revisar: ['Para revisar', (p) => p.status === 'concluido' && p.decisao === 'pendente'],
  aprovadas: ['Aprovadas', (p) => p.status === 'concluido' && p.decisao === 'aprovado'],
  rejeitadas: ['Rejeitadas', (p) => p.status === 'concluido' && p.decisao === 'rejeitado'],
  erro: ['Com erro', (p) => p.status === 'erro' || p.status === 'cancelado'],
};

/** O Studio põe o formato no fim do nome; na tela ele já aparece ao lado do tipo. */
export const nomeCurto = (p) => p.nome.replaceAll(p.formato, '').trim() || p.nome;

export const nomeDoArquivo = (p) =>
  (p.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll(p.formato, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 80) || 'criativo') +
  `-${p.formato}-${p.id}.${p.tipo === 'video' ? 'mp4' : 'png'}`;

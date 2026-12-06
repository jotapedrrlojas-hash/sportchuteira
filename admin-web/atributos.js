// Atributos por tipo de produto (migração 021): cada departamento tem seus campos (trava e cano na chuteira,
// tamanho e material na bola, capacidade e dimensões na bolsa e na garrafa…). Aparecem em "Características"
// na página do produto. O banco aceita só as chaves conhecidas e textos curtos (sc_produto_atributos).
import { esc, icon, cabecalho, carregando, campo, empty } from './ui.js';

const ROTULOS = { tipo_trava: 'Tipo de trava', cano: 'Cano', tamanho_bola: 'Tamanho da bola', finalidade: 'Finalidade', material: 'Material', composicao: 'Composição', capacidade: 'Capacidade', dimensoes: 'Dimensões', peso: 'Peso', tamanho: 'Tamanho', indicacao: 'Indicação', garantia: 'Garantia' };
const EXEMPLOS = { tipo_trava: 'Travas fixas de borracha', cano: 'Cano baixo', tamanho_bola: 'Oficial (5)', finalidade: 'Jogo e treino', material: 'Sintético', composicao: '80% algodão, 20% poliéster', capacidade: '750 ml', dimensoes: '45 × 25 × 25 cm', peso: '420 g', tamanho: 'Único (34 a 44)', indicacao: 'Grama sintética', garantia: '90 dias contra defeito de fabricação' };
const POR_DEPARTAMENTO = {
  chuteiras: ['tipo_trava', 'cano', 'material', 'indicacao', 'garantia'],
  bolas: ['tamanho_bola', 'material', 'finalidade', 'peso', 'garantia'],
  bolsas: ['capacidade', 'dimensoes', 'material', 'garantia'],
  garrafas: ['capacidade', 'material', 'garantia'],
  acessorios: ['tamanho', 'material', 'composicao', 'indicacao', 'garantia'],
};
let escolhido = null;

export async function atributos(box, ctx) {
  const call = (acao, dados) => ctx.request('/rest/v1/rpc/sc_produto_atributos', { acao, dados });
  let dados = null;
  if (escolhido) {
    try { dados = await call('obter', { slug: escolhido }); } catch (e) { ctx.falha(e); escolhido = null; }
  }
  if (!ctx.ativo()) return;
  const chaves = dados ? [...new Set([...(POR_DEPARTAMENTO[dados.departamento] || Object.keys(ROTULOS)), ...Object.keys(dados.atributos || {})])] : [];
  const outras = Object.keys(ROTULOS).filter((k) => !chaves.includes(k));
  box.innerHTML = cabecalho('Características dos produtos', 'Campos específicos de cada tipo de produto, exibidos em “Características” na página do produto. Campo vazio não aparece na loja.') +
    '<div class="grid-3-1"><section class="card"><div class="card-body stack">' +
    `<div class="suggest">${campo('Produto', `<input data-busca maxlength="100" placeholder="Digite o nome do produto" autocomplete="off" value="${esc(escolhido || '')}">`)}<div class="suggest-list" data-sug hidden></div></div>` +
    (dados ? `<form class="form" data-form><p class="muted">Tipo: <b>${esc(dados.categoria)}</b> · campos sugeridos para ${esc(dados.departamento)}.</p><div class="form-grid">` +
      chaves.map((k) => campo(ROTULOS[k], `<input name="${k}" maxlength="120" value="${esc(dados.atributos?.[k] || '')}" placeholder="${esc(EXEMPLOS[k])}">`)).join('') + '</div>' +
      (outras.length ? `<details><summary class="muted">Outros campos</summary><div class="form-grid mt-2">${outras.map((k) => campo(ROTULOS[k], `<input name="${k}" maxlength="120" placeholder="${esc(EXEMPLOS[k])}">`)).join('')}</div></details>` : '') +
      `<div class="row"><button class="btn btn--primary">${icon('check', 16)} Salvar características</button><a class="btn btn--ghost" href="${esc(ctx.loja)}/produto/${encodeURIComponent(escolhido)}" target="_blank" rel="noopener">${icon('external', 16)} Ver na loja</a></div></form>`
      : empty({ icone: 'tag', titulo: 'Escolha um produto', texto: 'Busque pelo nome para editar as características.' })) +
    '</div></section><aside class="card"><div class="card-head"><h2>Campos por tipo</h2></div><div class="card-body small">' +
    Object.entries(POR_DEPARTAMENTO).map(([d, ks]) => `<p><b>${esc(d[0].toUpperCase() + d.slice(1))}:</b> ${esc(ks.map((k) => ROTULOS[k].toLowerCase()).join(', '))}.</p>`).join('') + '</div></aside></div>';

  const inp = box.querySelector('[data-busca]'), sug = box.querySelector('[data-sug]');
  let timer;
  inp.oninput = () => {
    clearTimeout(timer);
    const q = inp.value.trim();
    if (q.length < 2) { sug.hidden = true; return; }
    timer = setTimeout(async () => {
      try {
        const itens = (await ctx.v2('produtos', { busca: q })).itens || [];
        sug.innerHTML = itens.length ? itens.slice(0, 10).map((p) => `<button type="button" data-slug="${esc(p.slug)}"><span><b>${esc(p.nome)}</b><small class="mono">${esc(p.slug)} · ${esc(p.categoria || '')}</small></span></button>`).join('') : '<p class="muted">Nenhum produto encontrado.</p>';
        sug.hidden = false;
        for (const b of sug.querySelectorAll('[data-slug]')) b.onclick = () => { escolhido = b.dataset.slug; ctx.recarregar(); };
      } catch { /* busca é só ajuda */ }
    }, 250);
  };
  const f = box.querySelector('[data-form]');
  if (f) f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
    const atributos = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v).trim()]));
    try { await call('salvar', { slug: escolhido, atributos }); ctx.aviso('Características salvas. Já aparecem na página do produto.'); ctx.recarregar(); } catch (err) { ctx.falha(err); }
  }); };
}

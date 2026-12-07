// Importação e exportação de preços e saldos por SKU (CSV ";"). Mostra as diferenças e aplica em uma transação.
import { exportar } from './relatorios.js';
import { esc, icon, num, brl, cabecalho, carregando, tabela, confirmar } from './ui.js';

function lerCsv(texto) {
  const linhas = []; let row = [], valor = '', aberto = false, fechado = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aberto && ch === '"' && texto[i + 1] === '"') { valor += '"'; i++; continue; }
    if (ch === '"' && aberto) { aberto = false; fechado = true; continue; }
    if (!aberto && (ch === ';' || ch === '\n' || ch === '\r')) {
      row.push(valor); valor = ''; fechado = false;
      if (ch !== ';') { if (ch === '\r' && texto[i + 1] === '\n') i++; if (row.some((s) => s.length)) linhas.push(row); row = []; }
      continue;
    }
    if (!aberto && ch === '"' && !valor && !fechado) { aberto = true; continue; }
    if (!aberto && (fechado || ch === '"')) throw Error('Aspas inválidas no CSV.');
    valor += ch;
  }
  if (aberto) throw Error('Campo sem fechamento no CSV.');
  row.push(valor); if (row.some((s) => s.length)) linhas.push(row);
  return linhas;
}

export async function importacao(box, ctx) {
  box.innerHTML = cabecalho('Importar e exportar CSV', 'Atualize preços e saldos de muitos SKUs de uma vez. Exporte, edite na planilha e importe: o painel mostra o que vai mudar antes de aplicar.') +
    '<div class="grid-2">' +
    `<section class="card"><div class="card-head"><div><h2>1. Exportar catálogo</h2><p>Todos os SKUs com preço (em centavos), saldo e reservado.</p></div></div><div class="card-body"><button type="button" class="btn btn--secondary" data-exportar>${icon('download', 16)} Exportar CSV</button></div></section>` +
    `<section class="card"><div class="card-head"><div><h2>2. Importar alterações</h2><p>Colunas obrigatórias: <span class="mono">sku</span>, <span class="mono">preco_centavos</span>, <span class="mono">saldo</span>. Até 500 linhas. Nos SKUs sob encomenda (estoque ilimitado) só o preço muda.</p></div></div>` +
    `<form class="card-body form" data-importar><div class="dropzone"><input name="arquivo" type="file" accept=".csv,text/csv" required aria-label="Arquivo CSV">${icon('upload', 24)}<b data-nome>Escolha ou arraste o arquivo CSV</b><span>Separado por ponto e vírgula · até 1 MB</span></div>` +
    `<div class="row"><button class="btn btn--primary">${icon('search', 16)} Conferir alterações</button></div></form></section></div><section data-previa class="mt-3" aria-live="polite"></section>`;
  const previa = box.querySelector('[data-previa]'), f = box.querySelector('[data-importar]'), down = box.querySelector('[data-exportar]');
  const registros = async () => {
    const rows = [];
    for (let pagina = 0; pagina <= 9999; pagina++) { const lote = await ctx.operacao('variantes_csv', { pagina }); rows.push(...lote); if (lote.length < 100) return rows; }
    throw Error('Catálogo excedeu o limite de exportação.');
  };
  f.arquivo.onchange = () => { previa.replaceChildren(); f.querySelector('[data-nome]').textContent = f.arquivo.files[0]?.name || 'Escolha ou arraste o arquivo CSV'; };
  down.onclick = () => carregando(down, async () => {
    try { const rows = await registros(); const cols = ['sku', 'preco_centavos', 'saldo', 'reservado', 'produto', 'tamanho', 'cor', 'ilimitado']; exportar('catalogo-estoque', cols, rows.map((r) => cols.map((k) => r[k]))); ctx.aviso(num(rows.length) + ' SKU(s) exportado(s).'); }
    catch (e) { ctx.falha(e); }
  });
  f.onsubmit = (e) => { e.preventDefault(); previa.replaceChildren(); carregando(f.querySelector('.btn--primary'), async () => {
    const arquivo = f.arquivo.files[0];
    try {
      if (!arquivo || arquivo.size > 1024 * 1024) throw Error('Escolha um CSV de até 1 MB.');
      const [cab, ...linhas] = lerCsv((await arquivo.text()).replace(/^﻿/, ''));
      const cols = ['sku', 'preco_centavos', 'saldo'].map((k) => cab?.indexOf(k) ?? -1);
      if (cols.includes(-1) || new Set(cab).size !== cab.length || !linhas.length || linhas.length > 500) throw Error('Confira o cabeçalho (sku;preco_centavos;saldo) e o limite de 500 linhas.');
      const base = new Map((await registros()).map((r) => [r.sku, r])), itens = [], precos = [], vistos = new Set();
      for (const [n, linha] of linhas.entries()) {
        const [sku, p, q] = cols.map((i) => linha[i]?.trim() ?? ''), atual = base.get(sku);
        const erro = Error('Confira o SKU, o preço e o saldo na linha ' + (n + 2) + (sku ? ' (' + sku + ')' : '') + '.');
        if (linha.length !== cab.length || !atual || vistos.has(sku) || !/^\d+$/.test(p) || Number(p) < 100 || Number(p) > 100000000) throw erro;
        vistos.add(sku);
        // Sob encomenda (ilimitado): só o preço muda; o saldo é ignorado (troque o tipo de estoque na aba do produto).
        if (atual.ilimitado) { if (Number(p) !== atual.preco_centavos) precos.push({ sku, preco_centavos: String(Number(p)), preco_anterior: atual.preco_centavos, ilimitado: true }); continue; }
        if (atual.saldo == null || !/^\d+$/.test(q) || Number(q) < atual.reservado || Number(q) > 1000000) throw erro;
        if (Number(p) !== atual.preco_centavos || Number(q) !== atual.saldo) itens.push({ sku, preco_centavos: Number(p), saldo: Number(q), preco_anterior: atual.preco_centavos, saldo_anterior: atual.saldo });
      }
      if (arquivo !== f.arquivo.files[0]) return;
      const todos = [...itens, ...precos];
      if (!todos.length) { previa.innerHTML = `<div class="notice notice--success">${icon('check', 18)}<div>O arquivo corresponde aos valores atuais. Nada a alterar.</div></div>`; return; }
      previa.innerHTML = `<section class="card"><div class="card-head"><div><h2>Alterações a confirmar</h2><p>${num(todos.length)} SKU(s) mudam${precos.length ? ` (${num(precos.length)} sob encomenda: só o preço)` : ''}. Nada foi aplicado ainda.</p></div><button type="button" class="btn btn--primary" data-aplicar>${icon('check', 16)} Aplicar em ${num(todos.length)} SKU(s)</button></div><div class="card-body card-body--flush">` +
        tabela([
          { chave: 'sku', titulo: 'SKU', html: (v) => `<span class="mono">${esc(v.sku)}</span>`, sort: false },
          { chave: 'p', titulo: 'Preço', sort: false, html: (v) => (v.preco_anterior === v.preco_centavos ? esc(brl(v.preco_centavos)) : `<span class="price-old">${esc(brl(v.preco_anterior))}</span><b>${esc(brl(v.preco_centavos))}</b>`) },
          { chave: 's', titulo: 'Saldo', sort: false, html: (v) => (v.ilimitado ? '<span class="muted">Sob encomenda</span>' : v.saldo_anterior === v.saldo ? esc(num(v.saldo)) : `${esc(num(v.saldo_anterior))} → <b>${esc(num(v.saldo))}</b>`) },
        ], todos) + '</div></section>';
      const ap = previa.querySelector('[data-aplicar]');
      ap.onclick = async () => {
        if (!(await confirmar({ titulo: 'Aplicar alterações?', texto: num(todos.length) + ' SKU(s) terão preço e/ou saldo atualizados na loja. Tudo é aplicado de uma vez (ou nada, se houver conflito).', ok: 'Aplicar' }))) return;
        carregando(ap, async () => {
          try {
            let n = 0;
            // Primeiro os preços sob encomenda (migração 027); depois preços e saldos controlados, em uma transação cada.
            if (precos.length) n += await ctx.request('/rest/v1/rpc/sc_estoque_produto', { acao: 'precos', dados: { itens: precos.map(({ ilimitado, ...i }) => i) } })
              .catch((e) => { throw /sc_estoque_produto|PGRST202|could not find the function/i.test(e.message) ? Error('Para mudar preço de SKUs sob encomenda, rode a migração 027_preco_estoque_produto.sql no SQL Editor do Supabase.') : e; });
            if (itens.length) n += await ctx.operacao('importar_saldos', { itens });
            previa.innerHTML = `<div class="notice notice--success">${icon('check', 18)}<div><b>${num(n)} SKU(s) atualizados.</b></div></div>`; ctx.aviso(n + ' SKU(s) atualizados.'); f.reset(); f.querySelector('[data-nome]').textContent = 'Escolha ou arraste o arquivo CSV'; }
          catch (err) { ctx.falha(err); }
        });
      };
    } catch (err) { previa.innerHTML = `<div class="notice notice--danger">${icon('alert', 18)}<div>${esc(err.message)}</div></div>`; }
  }); };
}

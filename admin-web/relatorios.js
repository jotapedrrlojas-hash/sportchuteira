// Exportação CSV (separador ";", BOM UTF-8 para o Excel; células com fórmula são neutralizadas).
export function exportar(nome, colunas, registros) {
  const celula = (v) => { let s = String(v ?? ''); if (/^[\s]*[=+@-]/.test(s)) s = "'" + s; return '"' + s.replaceAll('"', '""') + '"'; };
  const csv = [colunas, ...registros].map((r) => r.map(celula).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = nome + '.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

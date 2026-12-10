// Leitura dos contatos colados (ou de um CSV) para a importação em massa de leads. Sem dependências do painel,
// para poder ser testada isoladamente. Aceita a planilha do Google Forms (com cabeçalho), colunas separadas por
// tabulação (copiar do Google Planilhas/Excel), ponto e vírgula ou vírgula, ou só uma lista de números.

export const MAX_CONTATOS = 2000;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SO_FONE = /^[\d\s()+\-./]+$/;

/** WhatsApp no formato do banco: 55 + DDD + número (celular com 9 ou fixo). Retorna null se não for válido. */
export function normalizarWhatsapp(valor) {
  let d = String(valor ?? '').replace(/\D/g, '');
  if (d.length === 12 && d[0] === '0') d = d.slice(1); // 0 + DDD + celular (discagem com o zero)
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return /^55[1-9][0-9]9?[0-9]{8}$/.test(d) ? d : null;
}

/** Divide uma linha em colunas, respeitando aspas ("Silva, João"). */
function colunas(linha, sep) {
  const out = [];
  let atual = '', aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (aspas) {
      if (ch === '"' && linha[i + 1] === '"') { atual += '"'; i++; } else if (ch === '"') aspas = false; else atual += ch;
    } else if (ch === '"' && !atual.trim()) aspas = true;
    else if (ch === sep) { out.push(atual.trim()); atual = ''; } else atual += ch;
  }
  out.push(atual.trim());
  return out;
}

// Cada linha pode vir num formato (lista digitada à mão mistura vírgula e ponto e vírgula).
const separador = (linha) => (linha.includes('\t') ? '\t' : linha.includes(';') ? ';' : ',');
const TELEFONE_NO_TEXTO = /\+?\(?\d{2,3}\)?[\s.-]*\d[\d\s.-]{6,12}\d/;

/** Cabeçalho do formulário: acha as colunas de nome, WhatsApp e e-mail pelo título. */
function mapaCabecalho(cels) {
  const norm = cels.map((c) => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
  const achar = (re, evitar) => norm.findIndex((c) => re.test(c) && !(evitar && evitar.test(c)));
  const mapa = {
    whatsapp: achar(/whats|zap|celular|telefone|fone|phone|contato|numero/, /e-?mail/),
    email: achar(/e-?mail/),
    nome: achar(/nome|name/, /usuario|user|instagram|@/),
  };
  return mapa.whatsapp >= 0 || mapa.email >= 0 ? mapa : null;
}

/** Sem cabeçalho: descobre em cada linha o que é e-mail, telefone e nome. */
function porConteudo(cels) {
  let nome = null, whatsapp = null, email = null, bruto = '';
  for (const c of cels) {
    if (!c) continue;
    if (!email && EMAIL.test(c)) { email = c.toLowerCase(); continue; }
    if (SO_FONE.test(c) && /\d{8}/.test(c.replace(/\D/g, ''))) { if (!whatsapp) { bruto = c; whatsapp = normalizarWhatsapp(c); } continue; }
    if (!nome && /\p{L}/u.test(c) && !c.includes('@')) nome = c;
  }
  // "Maria 11 91234-5678" (sem separador): separa o número do nome.
  if (!whatsapp && !bruto && nome) {
    const m = nome.match(TELEFONE_NO_TEXTO);
    if (m) { bruto = m[0]; whatsapp = normalizarWhatsapp(m[0]); nome = nome.replace(m[0], ' ').replace(/[\s,;:-]+$|^[\s,;:-]+/g, '').replace(/\s+/g, ' ') || null; }
  }
  return { nome, whatsapp, email, bruto };
}

/**
 * Lê o texto e devolve { linhas: [{ linha, nome, whatsapp, email, erro }], validos, cabecalho }.
 * erro: 'invalido' (sem WhatsApp nem e-mail válido) ou 'repetido' (mesmo contato numa linha anterior).
 */
export function lerContatos(texto) {
  const brutas = String(texto ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const cheias = brutas.map((l, i) => [l, i + 1]).filter(([l]) => l.trim());
  if (!cheias.length) return { linhas: [], validos: [], cabecalho: false };
  let mapa = null, inicio = 0;
  const sepCabecalho = separador(cheias[0][0]);
  const primeira = colunas(cheias[0][0], sepCabecalho);
  if (!primeira.some((c) => EMAIL.test(c) || normalizarWhatsapp(c))) { mapa = mapaCabecalho(primeira); if (mapa) inicio = 1; }

  const vistos = new Set();
  const linhas = cheias.slice(inicio).map(([texto, linha]) => {
    const cels = colunas(texto, mapa ? sepCabecalho : separador(texto)); // com títulos, o formato do arquivo vale para todas
    let c;
    if (mapa) {
      const pega = (i) => (i >= 0 ? cels[i] ?? '' : '');
      const e = pega(mapa.email).toLowerCase();
      c = { nome: pega(mapa.nome) || null, whatsapp: normalizarWhatsapp(pega(mapa.whatsapp)), email: EMAIL.test(e) ? e : null, bruto: pega(mapa.whatsapp) };
    } else c = porConteudo(cels);
    const nome = c.nome ? c.nome.replace(/\s+/g, ' ').trim().slice(0, 80) : null;
    let erro = null;
    if (!c.whatsapp && !c.email) erro = 'invalido';
    else if ((c.whatsapp && vistos.has('w' + c.whatsapp)) || (c.email && vistos.has('e' + c.email))) erro = 'repetido';
    if (!erro) { if (c.whatsapp) vistos.add('w' + c.whatsapp); if (c.email) vistos.add('e' + c.email); }
    return { linha, nome, whatsapp: c.whatsapp, email: c.email, bruto: c.bruto || texto.slice(0, 60), erro };
  });
  return { linhas, validos: linhas.filter((l) => !l.erro), cabecalho: Boolean(mapa) };
}

/** Lê um arquivo CSV/TXT em UTF-8; se vier do Excel em Windows-1252 (acentos quebrados), relê nessa codificação. */
export async function textoDoArquivo(arquivo) {
  const buf = await arquivo.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buf);
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8;
}

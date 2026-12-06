// Leitura de depoimentos colados do WhatsApp (conversa exportada ou mensagens copiadas).
// Função pura, sem rede: o painel mostra a prévia e o administrador confere antes de importar.
//
// Formatos aceitos:
//  - Android:  "06/12/2026 14:32 - João Silva: Chegou rápido, ótima!"
//  - iPhone:   "[06/12/2026, 14:32:10] João Silva: Chegou rápido, ótima!"
//  - Blocos separados por linha em branco, com "Nome: ..." e "Nota: 5" opcionais, ou "Nome - texto".
// Linhas seguintes sem data continuam a mensagem anterior. Mensagens seguidas da mesma pessoa viram um depoimento.
// A nota só é preenchida quando aparece no texto (⭐⭐⭐⭐⭐, "5/5", "nota 5", "5 estrelas"); senão fica em branco.

const LINHA = /^\[?(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}:\d{2})(?::\d{2})?\]?\s*(?:-\s*)?([^:]{1,60}):\s?(.*)$/;
const SISTEMA = /(<m[íi]dia oculta>|mensagem apagada|mensagens e liga[çc][õo]es s[ãa]o protegidas|criptografia de ponta a ponta|image omitted|imagem ocultada|sticker omitted|figurinha omitida|áudio ocultado|audio omitted)/i;

/** "João Silva Santos" → "João S." (nome público curto; nunca o telefone). */
export function nomePublico(nome) {
  const limpo = String(nome || '').replace(/[~+\d()\-\s]{7,}/g, ' ').replace(/[^\p{L}\p{M}\s'.-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const partes = limpo.split(' ').filter(Boolean);
  if (!partes.length) return '';
  const primeiro = partes[0][0].toUpperCase() + partes[0].slice(1);
  return partes.length > 1 ? `${primeiro} ${partes[partes.length - 1][0].toUpperCase()}.` : primeiro;
}

/** Nota escrita no texto, ou null. */
export function notaDoTexto(texto) {
  const t = String(texto || '');
  const estrelas = (t.match(/[⭐★🌟]/gu) || []).length;
  if (estrelas >= 1 && estrelas <= 5) return estrelas;
  const m = t.match(/\b([1-5])\s*(?:\/\s*5|de\s*5|estrelas?)\b/i) || t.match(/\bnota\s*:?\s*([1-5])\b/i);
  return m ? Number(m[1]) : null;
}

const limparTexto = (t) => String(t || '').replace(/[⭐★🌟]/gu, '').replace(/\bnota\s*:?\s*[1-5]\b/gi, '').replace(/\s+/g, ' ')
  .replace(/\s*,(\s*,)+/g, ',').replace(/^[\s,.-]+|[\s,-]+$/g, '').trim();
const dataIso = (d, m, a) => {
  const ano = a.length === 2 ? 2000 + Number(a) : Number(a);
  const dt = new Date(Date.UTC(ano, Number(m) - 1, Number(d)));
  return dt.getUTCDate() === Number(d) && dt.getUTCMonth() === Number(m) - 1 ? dt.toISOString().slice(0, 10) : '';
};

export function lerWhatsapp(texto, { ignorar = [] } = {}) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n');
  const ignorados = new Set(ignorar.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const msgs = [];
  let atual = null;
  let formatoChat = false;
  for (const linha of linhas) {
    const m = linha.match(LINHA);
    if (m) {
      formatoChat = true;
      const [, d, mes, a, , autor, msg] = m;
      atual = { autor: autor.trim(), data: dataIso(d, mes, a), texto: msg };
      msgs.push(atual);
    } else if (atual && formatoChat) {
      atual.texto += '\n' + linha;
    }
  }
  let itens = [];
  if (formatoChat) {
    for (const msg of msgs) {
      if (SISTEMA.test(msg.texto) || ignorados.has(msg.autor.toLowerCase())) continue;
      const ult = itens[itens.length - 1];
      if (ult && ult.autor === msg.autor) { ult.texto += ' ' + msg.texto; continue; }
      itens.push({ ...msg });
    }
  } else {
    // Blocos livres separados por linha em branco.
    for (const bloco of String(texto || '').replace(/\r/g, '').split(/\n\s*\n/)) {
      const ls = bloco.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!ls.length) continue;
      let autor = '', nota = null, data = '';
      const corpo = [];
      for (const l of ls) {
        const kv = l.match(/^(nome|cliente|nota|data)\s*:\s*(.+)$/i);
        if (kv && /nome|cliente/i.test(kv[1])) autor = kv[2];
        else if (kv && /nota/i.test(kv[1])) nota = notaDoTexto('nota ' + kv[2]);
        else if (kv && /data/i.test(kv[1])) { const d = kv[2].match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); data = d ? dataIso(d[1], d[2], d[3]) : ''; }
        else corpo.push(l);
      }
      if (!autor && corpo.length) {
        const dash = corpo[0].match(/^([^\-–:]{2,40})\s*[-–:]\s+(.+)$/);
        if (dash) { autor = dash[1]; corpo[0] = dash[2]; }
      }
      itens.push({ autor, data, texto: corpo.join(' '), nota });
    }
  }
  return itens.map((i) => {
    const nota = i.nota ?? notaDoTexto(i.texto);
    const comentario = limparTexto(i.texto).slice(0, 2000);
    return { nome: nomePublico(i.autor).slice(0, 60), nota, comentario, data: i.data || '', incluir: comentario.length >= 10 };
  }).filter((i) => i.comentario.length > 0);
}

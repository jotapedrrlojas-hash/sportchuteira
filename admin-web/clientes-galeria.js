// Galeria "Quem comprou, recebeu" (migração 033, sc_clientes): fotos e vídeos curtos de clientes com a compra.
// Foto: convertida aqui no navegador para WebP (até 1600 px), o que também remove EXIF/GPS antes do envio.
// Vídeo: MP4/MOV de até 30 s e 50 MB, com capa (WebP) tirada do próprio vídeo. Sem compressão de vídeo no navegador
// (exigiria biblioteca pesada): grave em 1080p ou menos.
import { esc, icon, badge, cabecalho, painelLateral, carregando, confirmar, empty, campo } from './ui.js';
import { escolherProdutos } from './seletor-produtos.js';

const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_clientes', { acao, dados });
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesAno = (m) => (m ? MESES[Number(m.slice(5, 7)) - 1] + '/' + m.slice(0, 4) : '');
const FOTO = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const VIDEO = ['video/mp4', 'video/quicktime'];
const MAX_VIDEO = 50 * 1024 * 1024;
const MAX_SEG = 30;
const semMigracao = `<div class="notice notice--warning">${icon('alert', 18)}<div>Rode a migração <span class="mono">033_clientes_receberam.sql</span> no SQL Editor do Supabase para liberar a galeria.</div></div>`;

const blobDe = (canvas, q = 0.85) => new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(Error('Não foi possível converter a imagem.'))), 'image/webp', q));
function desenhar(fonte, w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(fonte, 0, 0, c.width, c.height);
  return c;
}

/** Foto → WebP sem metadados (o canvas não leva EXIF/GPS). HEIC só abre em navegadores que leem HEIC (Safari). */
export async function prepararFoto(arquivo) {
  const tipo = arquivo.type || (/\.(heic|heif)$/i.test(arquivo.name) ? 'image/heic' : '');
  if (!FOTO.includes(tipo)) throw Error('Use foto JPG, PNG, WebP ou HEIC.');
  if (arquivo.size > 30 * 1024 * 1024) throw Error('Foto acima de 30 MB.');
  let bmp;
  try { bmp = await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); }
  catch { throw Error(tipo.includes('hei') ? 'Este navegador não abre HEIC. Abra o painel pelo Safari (iPhone/Mac) ou converta a foto para JPG.' : 'Não foi possível abrir a foto.'); }
  const c = desenhar(bmp, bmp.width, bmp.height, 1600);
  bmp.close?.();
  const blob = await blobDe(c, 0.85);
  return { arquivo: new File([blob], 'foto.webp', { type: 'image/webp' }), largura: c.width, altura: c.height, previa: URL.createObjectURL(blob) };
}

/** Vídeo: confere duração e tamanho e tira a capa do quadro em ~1 s. */
export function prepararVideo(arquivo) {
  return new Promise((ok, falha) => {
    if (!VIDEO.includes(arquivo.type)) return falha(Error('Use vídeo MP4 ou MOV.'));
    if (arquivo.size > MAX_VIDEO) return falha(Error('Vídeo acima de 50 MB. Grave em 1080p (ou menos) e com até 30 segundos.'));
    const url = URL.createObjectURL(arquivo);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    const erro = () => { URL.revokeObjectURL(url); falha(Error('Este navegador não abre o vídeo. No iPhone, use Ajustes › Câmera › Formatos › "Mais compatível" ou envie em MP4.')); };
    v.onerror = erro;
    v.onloadedmetadata = () => {
      if (!(v.duration > 0) || !v.videoWidth) return erro();
      if (v.duration > MAX_SEG + 1) { URL.revokeObjectURL(url); return falha(Error(`Vídeo com ${Math.round(v.duration)} s. O limite é ${MAX_SEG} s: corte o vídeo e envie de novo.`)); }
      v.currentTime = Math.min(1, v.duration / 2);
    };
    v.onseeked = async () => {
      try {
        const c = desenhar(v, v.videoWidth, v.videoHeight, 1080);
        const capa = await blobDe(c, 0.8);
        ok({ arquivo, capa: new File([capa], 'capa.webp', { type: 'image/webp' }), largura: v.videoWidth, altura: v.videoHeight,
          duracao: Math.round(v.duration * 10) / 10, previa: URL.createObjectURL(capa) });
      } catch (e) { falha(e); } finally { URL.revokeObjectURL(url); }
    };
  });
}

export async function clientesGaleria(box, ctx) {
  let itens;
  try { itens = await call(ctx, 'listar'); } catch {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Clientes que receberam', 'Fotos e vídeos de clientes com a compra.') + semMigracao;
    return;
  }
  if (!ctx.ativo()) return;
  const publicados = itens.filter((i) => i.status === 'publicado').length;
  const card = (i, n) => `<article class="card cv-adm">
      <div class="cv-adm-media">${i.tipo === 'video' || i.arquivo ? `<img src="${esc(ctx.imagem(i.tipo === 'video' ? i.poster : i.arquivo, 360))}" alt="" loading="lazy">` : ''}${i.tipo === 'video' ? `<span class="cv-adm-tag">${icon('play', 14)} ${i.duracao ? esc(String(i.duracao).replace('.', ',')) + ' s' : 'Vídeo'}</span>` : ''}</div>
      <div class="card-body"><p><b>${esc(i.nome)}</b> · ${esc(i.cidade)}/${esc(i.uf)} · ${esc(mesAno(i.mes))}</p>
        <p>${i.status === 'publicado' ? badge('Publicado', 'success') : badge('Rascunho', 'neutral')} ${i.destaque ? badge('Destaque', 'info') : ''} ${i.pedido ? `<small class="muted">Pedido #${esc(i.pedido)}</small>` : ''}</p>
        ${i.produtos.length ? `<p class="small muted">${i.produtos.map((p) => esc(p.name)).join(', ')}</p>` : '<p class="small muted">Sem produto ligado</p>'}
        ${i.legenda ? `<p class="small">“${esc(i.legenda)}”</p>` : ''}
        <div class="acoes">
          <button type="button" class="btn btn--secondary btn--sm" data-editar="${i.id}">${icon('edit', 14)} Editar</button>
          <button type="button" class="btn btn--ghost btn--sm" data-status="${i.id}" data-para="${i.status === 'publicado' ? 'rascunho' : 'publicado'}">${i.status === 'publicado' ? 'Despublicar' : 'Publicar'}</button>
          <button type="button" class="btn btn--ghost btn--sm" data-destaque="${i.id}" aria-pressed="${i.destaque}">${icon('star', 14)} ${i.destaque ? 'Tirar destaque' : 'Destacar'}</button>
          <button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${n}" data-dir="-1" aria-label="Mover para cima" ${n === 0 ? 'disabled' : ''}>${icon('up', 14)}</button>
          <button type="button" class="btn btn--ghost btn--icon btn--sm" data-mover="${n}" data-dir="1" aria-label="Mover para baixo" ${n === itens.length - 1 ? 'disabled' : ''}>${icon('down', 14)}</button>
          <button type="button" class="btn btn--ghost btn--icon btn--sm" data-excluir="${i.id}" aria-label="Excluir">${icon('trash', 14)}</button>
        </div></div></article>`;
  box.innerHTML = cabecalho('Clientes que receberam', `Fotos e vídeos de quem recebeu a compra. Aparecem em /clientes, na página inicial (destaques primeiro), na página do produto ligado e no carrinho. ${publicados} publicado(s) de ${itens.length}.`,
    `<button type="button" class="btn btn--primary" data-novo>${icon('upload', 16)} Enviar fotos e vídeos</button>`) +
    '<div class="notice notice--info">' + icon('info', 18) + '<div>Use só fotos e vídeos que o cliente autorizou publicar. Na loja aparecem apenas o primeiro nome, a cidade, a UF e o mês. Fotos são convertidas para WebP e perdem a localização (EXIF) antes do envio.</div></div>' +
    (itens.length ? `<div class="cv-adm-grid mt-2">${itens.map(card).join('')}</div>`
      : empty({ icone: 'image', titulo: 'Nenhum envio ainda', texto: 'Peça aos clientes uma foto com a chuteira (ou um vídeo curto) e publique aqui.', acao: `<button type="button" class="btn btn--primary" data-novo>${icon('upload', 16)} Enviar fotos e vídeos</button>` }));

  for (const b of box.querySelectorAll('[data-novo]')) b.onclick = () => envioEmLote(ctx);
  for (const b of box.querySelectorAll('[data-editar]')) b.onclick = () => editor(ctx, itens.find((i) => i.id === Number(b.dataset.editar)));
  for (const b of box.querySelectorAll('[data-status]')) b.onclick = () => carregando(b, async () => {
    try { await call(ctx, 'status', { id: Number(b.dataset.status), status: b.dataset.para }); ctx.aviso(b.dataset.para === 'publicado' ? 'Publicado na loja.' : 'Retirado da loja.'); ctx.recarregar(); } catch (e) { ctx.falha(e); }
  });
  for (const b of box.querySelectorAll('[data-destaque]')) b.onclick = () => carregando(b, async () => {
    try { await call(ctx, 'destaque', { id: Number(b.dataset.destaque), destaque: b.getAttribute('aria-pressed') !== 'true' }); ctx.recarregar(); } catch (e) { ctx.falha(e); }
  });
  for (const b of box.querySelectorAll('[data-mover]')) b.onclick = () => carregando(b, async () => {
    const n = Number(b.dataset.mover); const m = n + Number(b.dataset.dir);
    const ids = itens.map((i) => i.id);
    [ids[n], ids[m]] = [ids[m], ids[n]];
    try { await call(ctx, 'ordenar', { ids }); ctx.recarregar(); } catch (e) { ctx.falha(e); }
  });
  for (const b of box.querySelectorAll('[data-excluir]')) b.onclick = async () => {
    if (!(await confirmar({ titulo: 'Excluir este envio?', texto: 'Sai da loja e o arquivo é apagado do Storage. Não dá para desfazer.', ok: 'Excluir', perigo: true }))) return;
    carregando(b, async () => {
      try {
        const r = await call(ctx, 'excluir', { id: Number(b.dataset.excluir) });
        const apagados = await Promise.all((r.arquivos ?? []).map((k) => ctx.apagarArquivoCliente(k)));
        ctx.aviso(apagados.every(Boolean) ? 'Envio excluído.' : 'Envio excluído da loja. Não consegui apagar o arquivo do Storage (confira a migração 033).');
        ctx.recarregar();
      } catch (e) { ctx.falha(e); }
    });
  };
}

/** Edição de um envio já salvo (a mídia não muda: para trocar, exclua e envie de novo). */
function editor(ctx, item) {
  const hoje = new Date().toISOString().slice(0, 7);
  const d = painelLateral({ titulo: 'Editar envio', subtitulo: 'A mídia não muda na edição; para trocar, exclua e envie de novo.', largura: 'lg' });
  let produtos = (item.produtos ?? []).map((p) => ({ slug: p.slug, name: p.name }));
  d.corpo.innerHTML = `<form class="form" novalidate>
    <div class="cv-adm-previa"><img src="${esc(ctx.imagem(item.tipo === 'video' ? item.poster : item.arquivo, 360))}" alt=""></div>
    <div class="grid-2">${campo('Primeiro nome', `<input name="nome" maxlength="30" required value="${esc(item.nome)}" autocomplete="off">`, 'Só o primeiro nome aparece na loja.')}
      ${campo('Mês da entrega', `<input type="month" name="mes" required max="${hoje}" value="${esc(item.mes ?? hoje)}">`)}</div>
    <div class="grid-2">${campo('Cidade', `<input name="cidade" maxlength="60" required value="${esc(item.cidade)}">`)}
      ${campo('UF', `<select name="uf" required>${opcoesUf(item.uf)}</select>`)}</div>
    ${campo('Produtos (opcional)', `<div data-produtos></div><button type="button" class="btn btn--secondary btn--sm" data-escolher>${icon('search', 14)} Escolher produtos</button>`, 'O envio aparece na página desses produtos.')}
    ${campo('Legenda (opcional)', `<input name="legenda" maxlength="160" value="${esc(item.legenda ?? '')}" placeholder="Ex.: Chegou em 4 dias, perfeita!">`)}
    ${campo('Pedido relacionado (opcional)', `<input name="pedido" inputmode="numeric" maxlength="12" value="${esc(item.pedido ?? '')}" placeholder="Número do pedido">`, 'Fica só no painel, nunca aparece na loja.')}
    <div class="grid-2">${campo('Situação', `<select name="status"><option value="rascunho"${item.status !== 'publicado' ? ' selected' : ''}>Rascunho</option><option value="publicado"${item.status === 'publicado' ? ' selected' : ''}>Publicado</option></select>`)}
      <label class="check mt-2"><input type="checkbox" name="destaque"${item.destaque ? ' checked' : ''}> Destaque (aparece primeiro na página inicial)</label></div>
    <p class="field-error" role="alert" data-erro></p>
    <div class="form-actions"><button class="btn btn--primary" data-salvar>${icon('check', 16)} Salvar</button></div></form>`;
  const f = d.corpo.querySelector('form');
  const erro = (t) => { d.corpo.querySelector('[data-erro]').textContent = t || ''; };
  const pintarProdutos = () => { d.corpo.querySelector('[data-produtos]').innerHTML = etiquetas(produtos); };
  pintarProdutos();
  d.corpo.querySelector('[data-escolher]').onclick = async () => {
    const r = await escolherProdutos(ctx, { titulo: 'Produtos deste envio', selecionados: produtos.map((p) => p.slug), multiplo: true, max: 20 });
    if (r) { produtos = r.map((p) => ({ slug: p.slug, name: p.name ?? p.nome ?? p.slug })); pintarProdutos(); }
  };
  f.onsubmit = (e) => {
    e.preventDefault(); erro('');
    const v = (n) => f.elements[n].value.trim();
    if (!v('nome') || !v('cidade') || !v('uf') || !v('mes')) return erro('Preencha nome, cidade, UF e mês.');
    carregando(d.corpo.querySelector('[data-salvar]'), async () => {
      try {
        await call(ctx, 'salvar', { id: item.id, nome: v('nome'), cidade: v('cidade'), uf: v('uf'), mes: v('mes'), legenda: v('legenda'), pedido: v('pedido'),
          status: v('status'), destaque: f.elements.destaque.checked, produtos: produtos.map((p) => p.slug) });
        ctx.aviso('Alterações salvas.');
        d.fechar(); ctx.recarregar();
      } catch (err) { erro(err.message); }
    });
  };
}

const opcoesUf = (sel = '') => `<option value="">UF</option>${UFS.map((u) => `<option${sel === u ? ' selected' : ''}>${u}</option>`).join('')}`;
const etiquetas = (produtos) => (produtos.length ? produtos.map((p) => `<span class="tag">${esc(p.name)}</span>`).join(' ') : '<small class="muted">Nenhum</small>');
const ehVideo = (a) => a.type.startsWith('video/') || /\.mov$/i.test(a.name);
const MAX_LOTE = 20;

/**
 * Envio em lote: escolhe (ou arrasta) vários arquivos de uma vez; cada arquivo vira um envio.
 * Mês, produtos, situação e destaque valem para todos; nome, cidade, UF, legenda e pedido são de cada linha.
 * Salva um por vez: o que falhar fica na lista (com o motivo) para corrigir e tentar de novo, sem duplicar o que já entrou.
 */
function envioEmLote(ctx) {
  const hoje = new Date().toISOString().slice(0, 7);
  let linhas = [], seq = 0, produtos = [], salvos = 0, enviando = false;
  const d = painelLateral({ titulo: 'Enviar fotos e vídeos de clientes', subtitulo: `Escolha um ou vários arquivos de uma vez (até ${MAX_LOTE}). Cada foto ou vídeo vira um envio.`, largura: 'lg',
    aoFechar: () => { for (const l of linhas) if (l.midia?.previa) URL.revokeObjectURL(l.midia.previa); if (salvos) ctx.recarregar(); } });
  d.proteger(() => enviando || linhas.some((l) => l.estado !== 'salvo'));
  d.corpo.innerHTML = `<form class="form" novalidate>
    <div class="dropzone"><input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,video/mp4,video/quicktime,.mov" aria-label="Fotos e vídeos" data-arquivos>${icon('upload', 24)}<b>Escolha ou arraste as fotos e vídeos</b><span>Foto JPG, PNG, WebP ou HEIC · vídeo MP4/MOV de até ${MAX_SEG} s e 50 MB. Dá para adicionar mais depois.</span></div>
    <fieldset class="fieldset"><legend class="field-label">Vale para todos</legend>
      <div class="grid-2">${campo('Mês da entrega', `<input type="month" name="mes" required max="${hoje}" value="${hoje}">`)}
        ${campo('Situação', '<select name="status"><option value="rascunho">Rascunho</option><option value="publicado" selected>Publicado</option></select>')}</div>
      ${campo('Produtos (opcional)', `<div data-produtos></div><button type="button" class="btn btn--secondary btn--sm" data-escolher>${icon('search', 14)} Escolher produtos</button>`, 'Os envios aparecem na página desses produtos. Dá para ajustar um por um depois, em Editar.')}
      <label class="check"><input type="checkbox" name="destaque"> Destaque (aparecem primeiro na página inicial)</label>
    </fieldset>
    <div class="row cv-lote-topo" data-topo hidden><b data-contagem></b><button type="button" class="btn btn--ghost btn--sm" data-repetir>${icon('copy', 14)} Repetir nome, cidade e UF do 1º nos vazios</button></div>
    <div class="cv-lote" data-linhas></div>
    <p class="field-error" role="alert" data-erro></p>
    <div class="form-actions"><button class="btn btn--primary" data-salvar disabled>${icon('check', 16)} Salvar envios</button></div></form>`;
  const f = d.corpo.querySelector('form');
  const lista = d.corpo.querySelector('[data-linhas]');
  const btnSalvar = d.corpo.querySelector('[data-salvar]');
  const erro = (t) => { d.corpo.querySelector('[data-erro]').textContent = t || ''; };
  const pintarProdutos = () => { d.corpo.querySelector('[data-produtos]').innerHTML = etiquetas(produtos); };
  pintarProdutos();
  d.corpo.querySelector('[data-escolher]').onclick = async () => {
    const r = await escolherProdutos(ctx, { titulo: 'Produtos destes envios', selecionados: produtos.map((p) => p.slug), multiplo: true, max: 20 });
    if (r) { produtos = r.map((p) => ({ slug: p.slug, name: p.name ?? p.nome ?? p.slug })); pintarProdutos(); }
  };

  const pendentes = () => linhas.filter((l) => l.estado !== 'salvo');
  const resumo = () => {
    const prontas = linhas.filter((l) => l.estado === 'pronto').length;
    d.corpo.querySelector('[data-topo]').hidden = !linhas.length;
    d.corpo.querySelector('[data-contagem]').textContent = `${linhas.length} arquivo(s)` + (salvos ? ` · ${salvos} salvo(s)` : '');
    btnSalvar.disabled = enviando || !prontas;
    btnSalvar.lastChild.textContent = prontas > 1 ? ` Salvar ${prontas} envios` : ' Salvar envio';
  };
  const el = (l) => lista.querySelector(`[data-linha="${l.id}"]`);
  const pintarMidia = (l) => {
    const m = el(l)?.querySelector('[data-midia]'); if (!m) return;
    const tag = l.midia?.tipo === 'video' ? `<span class="cv-adm-tag">${icon('play', 12)} ${String(l.midia.duracao).replace('.', ',')} s</span>` : '';
    m.innerHTML = l.midia ? `<img src="${esc(l.midia.previa)}" alt="">${tag}` : `<span class="muted small">${l.estado === 'preparando' ? 'Preparando…' : icon('alert', 18)}</span>`;
  };
  const pintarEstado = (l) => {
    const e = el(l); if (!e) return;
    const s = e.querySelector('[data-estado]');
    s.className = 'small cv-lote-estado' + (l.estado === 'erro' ? ' is-erro' : l.estado === 'salvo' ? ' is-ok' : '');
    s.innerHTML = l.estado === 'salvo' ? `${icon('check', 14)} Salvo` : l.estado === 'enviando' ? 'Enviando…' : esc(l.mensagem || '');
    e.classList.toggle('is-salvo', l.estado === 'salvo');
    for (const i of e.querySelectorAll('input, select, button')) i.disabled = l.estado === 'salvo' || l.estado === 'enviando';
  };
  const linhaHtml = (l) => `<div class="cv-lote-item" data-linha="${l.id}">
      <div class="cv-lote-midia" data-midia></div>
      <div class="cv-lote-campos">
        <p class="small muted cv-lote-nome">${esc(l.arquivo.name)}</p>
        <div class="cv-lote-grid">
          <input class="input" name="nome" data-k="nome" maxlength="30" placeholder="Nome" aria-label="Primeiro nome do cliente" autocomplete="off">
          <input class="input" name="cidade" data-k="cidade" maxlength="60" placeholder="Cidade" aria-label="Cidade">
          <select class="select" name="uf" data-k="uf" aria-label="UF">${opcoesUf()}</select>
          <input class="input" name="pedido" data-k="pedido" inputmode="numeric" maxlength="12" placeholder="Pedido" aria-label="Número do pedido (opcional)">
          <input class="input" name="legenda" data-k="legenda" maxlength="160" placeholder="Legenda (opcional)" aria-label="Legenda">
        </div>
        <p data-estado class="small cv-lote-estado"></p>
      </div>
      <button type="button" class="btn btn--ghost btn--icon btn--sm" data-tirar aria-label="Tirar ${esc(l.arquivo.name)} da lista">${icon('trash', 14)}</button>
    </div>`;

  const adicionar = async (arquivos) => {
    erro('');
    const espaco = MAX_LOTE - linhas.length;
    if (arquivos.length > espaco) erro(`Até ${MAX_LOTE} arquivos por vez: ${arquivos.length - Math.max(espaco, 0)} ficaram de fora. Salve estes e envie o restante em seguida.`);
    const novas = arquivos.slice(0, Math.max(espaco, 0)).map((a) => ({ id: ++seq, arquivo: a, estado: 'preparando', midia: null, dados: {} }));
    if (!novas.length) return;
    linhas.push(...novas);
    lista.insertAdjacentHTML('beforeend', novas.map(linhaHtml).join(''));
    for (const l of novas) { pintarMidia(l); pintarEstado(l); }
    resumo();
    // Um por vez: preparar vídeo usa o player do navegador e foto grande ocupa memória.
    for (const l of novas) {
      if (!linhas.includes(l)) continue;
      try {
        const a = l.arquivo;
        l.midia = ehVideo(a) ? { tipo: 'video', ...(await prepararVideo(a.type ? a : new File([a], a.name, { type: 'video/quicktime' }))) } : { tipo: 'foto', ...(await prepararFoto(a)) };
        l.estado = 'pronto'; l.mensagem = '';
        if (!linhas.includes(l)) URL.revokeObjectURL(l.midia.previa);
      } catch (e) { l.estado = 'erro'; l.mensagem = e.message; l.semMidia = true; }
      pintarMidia(l); pintarEstado(l); resumo();
    }
  };
  const campoArquivos = d.corpo.querySelector('[data-arquivos]');
  campoArquivos.onchange = () => { const a = [...campoArquivos.files]; campoArquivos.value = ''; adicionar(a); };
  const drop = d.corpo.querySelector('.dropzone');
  drop.addEventListener('dragover', () => drop.classList.add('is-over'));
  for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, () => drop.classList.remove('is-over'));

  // Linha marcada em vermelho volta a valer quando o dado é corrigido (arquivo inválido continua fora).
  const liberar = (l) => { if (l.estado === 'erro' && !l.semMidia) { l.estado = 'pronto'; l.mensagem = ''; pintarEstado(l); resumo(); } };
  lista.addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    const l = linhas.find((x) => x.id === Number(e.target.closest('[data-linha]').dataset.linha));
    l.dados[k] = e.target.value;
    liberar(l);
  });
  lista.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tirar]'); if (!b || enviando) return;
    const box = b.closest('[data-linha]');
    const l = linhas.find((x) => x.id === Number(box.dataset.linha));
    if (l.midia?.previa) URL.revokeObjectURL(l.midia.previa);
    linhas = linhas.filter((x) => x !== l); box.remove(); resumo();
  });
  d.corpo.querySelector('[data-repetir]').onclick = () => {
    const base = pendentes()[0]; if (!base) return;
    for (const l of pendentes().slice(1)) for (const k of ['nome', 'cidade', 'uf']) {
      if ((l.dados[k] ?? '').trim() || !(base.dados[k] ?? '').trim()) continue;
      l.dados[k] = base.dados[k];
      const i = el(l)?.querySelector(`[data-k="${k}"]`); if (i) i.value = base.dados[k];
      liberar(l);
    }
  };

  f.onsubmit = async (e) => {
    e.preventDefault(); erro('');
    const mes = f.elements.mes.value;
    if (!mes) return erro('Informe o mês da entrega.');
    const fila = linhas.filter((l) => l.estado === 'pronto');
    if (linhas.some((l) => l.estado === 'preparando')) return erro('Espere terminar de preparar os arquivos.');
    const t = (l, k) => (l.dados[k] ?? '').trim();
    const faltando = fila.filter((l) => !t(l, 'nome') || !t(l, 'cidade') || !t(l, 'uf'));
    if (faltando.length) {
      for (const l of faltando) { l.estado = 'erro'; l.mensagem = 'Preencha nome, cidade e UF.'; pintarEstado(l); }
      el(faltando[0])?.querySelector('[data-k="nome"]')?.focus();
      resumo();
      return erro(faltando.length === 1 ? 'Falta nome, cidade ou UF em 1 arquivo.' : `Falta nome, cidade ou UF em ${faltando.length} arquivos.`);
    }
    enviando = true; resumo();
    const comuns = { mes, status: f.elements.status.value, destaque: f.elements.destaque.checked, produtos: produtos.map((p) => p.slug) };
    let falhas = 0;
    for (const l of fila) {
      l.estado = 'enviando'; pintarEstado(l);
      const enviados = [];
      try {
        const m = l.midia;
        const dados = { ...comuns, id: null, nome: t(l, 'nome'), cidade: t(l, 'cidade'), uf: t(l, 'uf'), legenda: t(l, 'legenda'), pedido: t(l, 'pedido'),
          tipo: m.tipo, largura: m.largura, altura: m.altura };
        dados.arquivo = await ctx.enviarArquivoCliente(m.arquivo); enviados.push(dados.arquivo);
        if (m.tipo === 'video') { dados.poster = await ctx.enviarArquivoCliente(m.capa); enviados.push(dados.poster); dados.duracao = m.duracao; }
        await call(ctx, 'salvar', dados);
        l.estado = 'salvo'; salvos++;
      } catch (err) {
        // Não deixa arquivo solto no Storage se o cadastro falhou.
        await Promise.all(enviados.map((k) => ctx.apagarArquivoCliente(k)));
        l.estado = 'erro'; l.mensagem = err.message; falhas++;
      }
      pintarEstado(l); resumo();
    }
    enviando = false; resumo();
    if (!pendentes().length) {
      ctx.aviso(salvos === 1 ? 'Envio salvo.' : `${salvos} envios salvos.`);
      d.fechar();
      return;
    }
    if (salvos) ctx.aviso(salvos === 1 ? '1 envio salvo.' : `${salvos} envios salvos.`);
    erro(falhas ? `${falhas === 1 ? '1 arquivo não entrou' : falhas + ' arquivos não entraram'}. Corrija o que aparece em vermelho e salve de novo: os que já entraram não são enviados outra vez.`
      : 'Os arquivos com problema ficaram na lista: tire-os ou feche a janela.');
  };
}

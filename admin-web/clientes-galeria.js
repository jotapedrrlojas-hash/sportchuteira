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
    `<button type="button" class="btn btn--primary" data-novo>${icon('plus', 16)} Novo envio</button>`) +
    '<div class="notice notice--info">' + icon('info', 18) + '<div>Use só fotos e vídeos que o cliente autorizou publicar. Na loja aparecem apenas o primeiro nome, a cidade, a UF e o mês. Fotos são convertidas para WebP e perdem a localização (EXIF) antes do envio.</div></div>' +
    (itens.length ? `<div class="cv-adm-grid mt-2">${itens.map(card).join('')}</div>`
      : empty({ icone: 'image', titulo: 'Nenhum envio ainda', texto: 'Peça aos clientes uma foto com a chuteira (ou um vídeo curto) e publique aqui.', acao: `<button type="button" class="btn btn--primary" data-novo>${icon('plus', 16)} Novo envio</button>` }));

  for (const b of box.querySelectorAll('[data-novo]')) b.onclick = () => editor(ctx, null);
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

function editor(ctx, item) {
  const novo = !item;
  const hoje = new Date().toISOString().slice(0, 7);
  const d = painelLateral({ titulo: novo ? 'Novo envio de cliente' : 'Editar envio', subtitulo: novo ? 'Foto (JPG, PNG, WebP, HEIC) ou vídeo (MP4/MOV, até 30 s e 50 MB).' : 'A mídia não muda na edição; para trocar, exclua e envie de novo.', largura: 'lg' });
  let produtos = (item?.produtos ?? []).map((p) => ({ slug: p.slug, name: p.name }));
  let midia = null;
  d.corpo.innerHTML = `<form class="form" novalidate>
    ${novo ? campo('Foto ou vídeo', `<input type="file" name="arquivo" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,video/mp4,video/quicktime,.mov" required>`, 'A foto é otimizada e perde a localização (EXIF) antes do envio.') : ''}
    <div class="cv-adm-previa" data-previa>${item ? `<img src="${esc(ctx.imagem(item.tipo === 'video' ? item.poster : item.arquivo, 360))}" alt="">` : ''}</div>
    <div class="grid-2">${campo('Primeiro nome', `<input name="nome" maxlength="30" required value="${esc(item?.nome ?? '')}" autocomplete="off">`, 'Só o primeiro nome aparece na loja.')}
      ${campo('Mês da entrega', `<input type="month" name="mes" required max="${hoje}" value="${esc(item?.mes ?? hoje)}">`)}</div>
    <div class="grid-2">${campo('Cidade', `<input name="cidade" maxlength="60" required value="${esc(item?.cidade ?? '')}">`)}
      ${campo('UF', `<select name="uf" required><option value="">Escolha</option>${UFS.map((u) => `<option${item?.uf === u ? ' selected' : ''}>${u}</option>`).join('')}</select>`)}</div>
    ${campo('Produtos (opcional)', `<div data-produtos></div><button type="button" class="btn btn--secondary btn--sm" data-escolher>${icon('search', 14)} Escolher produtos</button>`, 'O envio aparece na página desses produtos.')}
    ${campo('Legenda (opcional)', `<input name="legenda" maxlength="160" value="${esc(item?.legenda ?? '')}" placeholder="Ex.: Chegou em 4 dias, perfeita!">`)}
    ${campo('Pedido relacionado (opcional)', `<input name="pedido" inputmode="numeric" maxlength="12" value="${esc(item?.pedido ?? '')}" placeholder="Número do pedido">`, 'Fica só no painel, nunca aparece na loja.')}
    <div class="grid-2">${campo('Situação', `<select name="status"><option value="rascunho"${item?.status !== 'publicado' ? ' selected' : ''}>Rascunho</option><option value="publicado"${item?.status === 'publicado' ? ' selected' : ''}>Publicado</option></select>`)}
      <label class="check mt-2"><input type="checkbox" name="destaque"${item?.destaque ? ' checked' : ''}> Destaque (aparece primeiro na página inicial)</label></div>
    <p class="field-error" role="alert" data-erro></p>
    <div class="form-actions"><button class="btn btn--primary" data-salvar>${icon('check', 16)} Salvar</button></div></form>`;
  const f = d.corpo.querySelector('form');
  const erro = (t) => { d.corpo.querySelector('[data-erro]').textContent = t || ''; };
  const pintarProdutos = () => { d.corpo.querySelector('[data-produtos]').innerHTML = produtos.length ? produtos.map((p) => `<span class="tag">${esc(p.name)}</span>`).join(' ') : '<small class="muted">Nenhum</small>'; };
  pintarProdutos();
  d.corpo.querySelector('[data-escolher]').onclick = async () => {
    const r = await escolherProdutos(ctx, { titulo: 'Produtos deste envio', selecionados: produtos.map((p) => p.slug), multiplo: true, max: 20 });
    if (r) { produtos = r.map((p) => ({ slug: p.slug, name: p.name ?? p.nome ?? p.slug })); pintarProdutos(); }
  };
  if (novo) f.elements.arquivo.onchange = async () => {
    erro(''); midia = null;
    const a = f.elements.arquivo.files[0];
    if (!a) return;
    const previa = d.corpo.querySelector('[data-previa]');
    previa.innerHTML = '<p class="muted">Preparando…</p>';
    try {
      const video = a.type.startsWith('video/') || /\.mov$/i.test(a.name);
      midia = video ? { tipo: 'video', ...(await prepararVideo(a.type ? a : new File([a], a.name, { type: 'video/quicktime' }))) } : { tipo: 'foto', ...(await prepararFoto(a)) };
      previa.innerHTML = `<img src="${esc(midia.previa)}" alt="Prévia"><p class="small muted">${midia.tipo === 'video' ? 'Vídeo de ' + String(midia.duracao).replace('.', ',') + ' s · capa gerada do vídeo' : 'Foto otimizada: ' + midia.largura + '×' + midia.altura + ' px, ' + Math.round(midia.arquivo.size / 1024) + ' KB'}</p>`;
    } catch (e) { previa.innerHTML = ''; f.elements.arquivo.value = ''; erro(e.message); }
  };
  f.onsubmit = (e) => {
    e.preventDefault(); erro('');
    const v = (n) => f.elements[n].value.trim();
    if (novo && !midia) return erro('Escolha a foto ou o vídeo.');
    if (!v('nome') || !v('cidade') || !v('uf') || !v('mes')) return erro('Preencha nome, cidade, UF e mês.');
    carregando(d.corpo.querySelector('[data-salvar]'), async () => {
      const enviados = [];
      try {
        const dados = { id: item?.id ?? null, nome: v('nome'), cidade: v('cidade'), uf: v('uf'), mes: v('mes'), legenda: v('legenda'), pedido: v('pedido'),
          status: v('status'), destaque: f.elements.destaque.checked, produtos: produtos.map((p) => p.slug) };
        if (novo) {
          dados.tipo = midia.tipo; dados.largura = midia.largura; dados.altura = midia.altura;
          dados.arquivo = await ctx.enviarArquivoCliente(midia.arquivo); enviados.push(dados.arquivo);
          if (midia.tipo === 'video') { dados.poster = await ctx.enviarArquivoCliente(midia.capa); enviados.push(dados.poster); dados.duracao = midia.duracao; }
        }
        await call(ctx, 'salvar', dados);
        ctx.aviso(novo ? 'Envio salvo.' : 'Alterações salvas.');
        d.fechar(); ctx.recarregar();
      } catch (err) {
        // Não deixa arquivo solto no Storage se o cadastro falhou.
        await Promise.all(enviados.map((k) => ctx.apagarArquivoCliente(k)));
        erro(err.message);
      }
    });
  };
}

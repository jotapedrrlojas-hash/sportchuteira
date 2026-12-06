// Integrações e Campanhas (UTM) — migração 023 (sc_marketing).
// Integrações: status real informado pelo servidor da loja + IDs dos pixels (Meta, TikTok, Google) salvos aqui.
// Campanhas: links prontos para Meta Ads e TikTok Ads e resultado por campanha (visitas, pedidos pagos e receita).
import { esc, icon, brl, num, badge, cabecalho, painelLateral, carregando, campo, dataHora, empty, confirmar } from './ui.js';
import { escolherProdutos } from './seletor-produtos.js';

const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_marketing', { acao, dados });
const semMigracao = `<div class="notice notice--warning">${icon('alert', 18)}<div>Rode a migração <span class="mono">023_marketing_integracoes.sql</span> no SQL Editor do Supabase para liberar esta tela.</div></div>`;
const ESTADO = { ligado: ['Ligado', 'success'], desligado: ['Desligado', 'neutral'], atencao: ['Atenção', 'warning'] };

/* ================================================================== INTEGRAÇÕES */
const PIXELS = [
  ['meta', 'Pixel da Meta (Facebook e Instagram Ads)', '123456789012345', 'Gerenciador de Eventos da Meta → Fontes de dados → seu pixel → copie o ID (só números).'],
  ['tiktok', 'Pixel do TikTok Ads', 'C4ABCDEF12345678', 'TikTok Ads Manager → Ferramentas → Eventos → Eventos da web → seu pixel → copie o ID.'],
  ['ga4', 'Google Analytics 4 (opcional)', 'G-ABC123XYZ', 'Google Analytics → Administrador → Fluxos de dados → seu site → ID de métricas (começa com G-).'],
];

export async function integracoes(box, ctx) {
  let d;
  try { d = await call(ctx, 'integracoes'); } catch (err) {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Integrações', 'Serviços conectados à loja.') + semMigracao;
    return;
  }
  if (!ctx.ativo()) return;
  const itens = d.status?.itens ?? [];
  const pixelItem = (id) => itens.find((i) => i.id === id);
  // Pixel: variável do servidor tem prioridade; senão vale o ID salvo aqui.
  const estadoPixel = (id) => {
    const s = pixelItem(id);
    if (s?.origem === 'env') return { estado: 'ligado', detalhe: 'Definido na variável de ambiente do servidor (tem prioridade sobre o painel).', valor: s.valor, fixo: true };
    if (d.pixels[id]) return { estado: 'ligado', detalhe: 'Salvo no painel. A loja usa este ID em até 1 minuto.', valor: d.pixels[id] };
    return { estado: 'desligado', detalhe: s?.detalhe || 'Não configurado.' };
  };
  const linha = (nome, estado, detalhe, valor = '') => `<li class="integ"><span class="integ-nome"><b>${esc(nome)}</b><small>${esc(detalhe)}</small>${valor ? `<small class="mono">${esc(valor)}</small>` : ''}</span>${badge(...ESTADO[estado] ?? ['—', 'neutral'])}</li>`;
  const grupos = [...new Set(itens.map((i) => i.grupo))];

  box.innerHTML = cabecalho('Integrações', 'Situação real dos serviços da loja, informada pelo servidor. Chaves e senhas ficam só no servidor (Vercel) e nunca aparecem aqui.') +
    (d.reportado ? `<p class="muted"><small>Status informado pela loja em ${esc(dataHora(d.reportado))}. Ele é atualizado sempre que a loja é publicada ou reiniciada.</small></p>`
      : `<div class="notice notice--warning">${icon('alert', 18)}<div>A loja ainda não informou o status. Ele aparece depois da próxima publicação na Vercel (com a migração 023 já aplicada).</div></div>`) +
    '<div class="grid-2 mt-2"><div class="stack">' +
    // Pixels (editáveis)
    `<section class="card"><div class="card-head"><div><h2>Anúncios: pixels</h2><p>Com o pixel, a Meta e o TikTok recebem visualização de produto, carrinho, início de checkout e compra paga — e os anúncios otimizam para vendas.</p></div></div>` +
    `<form class="card-body form" data-pixels><ul class="integ-lista">${PIXELS.map(([id, nome]) => { const e = estadoPixel(id); return linha(nome, e.estado, e.detalhe, e.valor); }).join('')}</ul>` +
    PIXELS.map(([id, nome, ex, ajuda]) => { const e = estadoPixel(id); return campo(esc(nome), `<input name="${id}" value="${esc(d.pixels[id])}" placeholder="${esc(ex)}" autocomplete="off" class="mono"${e.fixo ? ' disabled' : ''}>`, esc(e.fixo ? 'Para trocar, altere a variável de ambiente na Vercel.' : ajuda)); }).join('') +
    `<div class="notice">${icon('info', 18)}<div>Os pixels só carregam para quem aceita a medição no aviso de cookies (LGPD). A compra é enviada uma vez por pedido, apenas quando o pagamento é confirmado.</div></div>` +
    `<div class="row"><button class="btn btn--primary">${icon('check', 16)} Salvar pixels</button></div></form></section>` +
    '</div><div class="stack">' +
    grupos.filter((g) => g !== 'Anúncios e medição').map((g) => `<section class="card"><div class="card-head"><div><h2>${esc(g)}</h2></div></div><div class="card-body"><ul class="integ-lista">` +
      itens.filter((i) => i.grupo === g).map((i) => linha(i.nome, i.estado, i.detalhe, i.valor)).join('') + '</ul></div></section>').join('') +
    `<section class="card"><div class="card-head"><div><h2>Medição</h2></div></div><div class="card-body"><ul class="integ-lista">` +
      itens.filter((i) => i.grupo === 'Anúncios e medição' && !PIXELS.some(([id]) => id === i.id)).map((i) => linha(i.nome, i.estado, i.detalhe, i.valor)).join('') + '</ul>' +
      `<p class="mt-2"><a href="#/campanhas">${icon('megaphone', 16)} Ver resultados por campanha</a></p></div></section>` +
    '</div></div>' +
    `<div class="notice mt-2">${icon('info', 18)}<div>Pagamentos, frete, rastreio e dados da empresa dependem de chaves secretas e são configurados nas variáveis de ambiente da Vercel. Depois de alterar uma variável, publique a loja de novo para o status atualizar aqui.</div></div>`;

  const f = box.querySelector('[data-pixels]');
  f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
    const v = Object.fromEntries(new FormData(f));
    try { await call(ctx, 'salvar_pixels', { meta: v.meta ?? d.pixels.meta, tiktok: v.tiktok ?? d.pixels.tiktok, ga4: v.ga4 ?? d.pixels.ga4 }); ctx.aviso('Pixels salvos. A loja passa a usá-los em até 1 minuto.'); ctx.recarregar(); }
    catch (err) { ctx.falha(err); }
  }); };
}

/* ================================================================== CAMPANHAS (UTM) */
const PLATAFORMAS = {
  meta: { nome: 'Meta Ads', sub: 'Facebook e Instagram', source: 'meta', medium: 'cpc' },
  tiktok: { nome: 'TikTok Ads', sub: 'Anúncios no TikTok', source: 'tiktok', medium: 'cpc' },
  google: { nome: 'Google Ads', sub: 'Pesquisa e Shopping', source: 'google', medium: 'cpc' },
  instagram: { nome: 'Instagram orgânico', sub: 'Bio, stories e posts', source: 'instagram', medium: 'social' },
  whatsapp: { nome: 'WhatsApp', sub: 'Listas e status', source: 'whatsapp', medium: 'mensagem' },
  influenciador: { nome: 'Influenciador', sub: 'Parcerias e cupons', source: 'influenciador', medium: 'parceria' },
  email: { nome: 'E-mail', sub: 'Newsletter', source: 'email', medium: 'email' },
  outro: { nome: 'Outro', sub: 'Qualquer origem', source: '', medium: '' },
};
// Campos dinâmicos: a própria plataforma troca pelo nome do anúncio e do conjunto/grupo de anúncios.
const DINAMICOS = {
  meta: { utm_content: '{{ad.name}}', utm_term: '{{adset.name}}' },
  tiktok: { utm_content: '__CID_NAME__', utm_term: '__AID_NAME__' },
};
const DESTINOS = [['/', 'Página inicial'], ['/catalogo', 'Todas as chuteiras'], ['/colecao/premium', 'Coleção Premium'], ['/colecao/ofertas', 'Ofertas']];
const slug = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const pct = (a, b) => (b ? (Math.round((a * 1000) / b) / 10).toLocaleString('pt-BR') + '%' : '—');

/** Parâmetros UTM da campanha (com os campos dinâmicos da plataforma, sem codificar as chaves {{ }} e __X__). */
export function parametrosUtm(c) {
  const p = [['utm_source', c.origem], ['utm_medium', c.meio], ['utm_campaign', c.utm_campaign], ...Object.entries(DINAMICOS[c.plataforma] ?? {})];
  return p.map(([k, v]) => k + '=' + (/^(\{\{[a-z_.]+\}\}|__[A-Z_]+__)$/.test(v) ? v : encodeURIComponent(v))).join('&');
}
export function linkCampanha(loja, c) {
  const destino = c.destino || '/';
  return loja.replace(/\/$/, '') + destino + (destino.includes('?') ? '&' : '?') + parametrosUtm(c);
}

async function copiar(ctx, texto) {
  try { await navigator.clipboard.writeText(texto); ctx.aviso('Copiado.'); } catch { ctx.falha(Error('Não foi possível copiar. Selecione o texto manualmente.')); }
}

function mostrarLink(ctx, c) {
  const plat = PLATAFORMAS[c.plataforma] ?? PLATAFORMAS.outro;
  const url = linkCampanha(ctx.loja, c), site = ctx.loja.replace(/\/$/, '') + (c.destino || '/'), params = parametrosUtm(c);
  const d = painelLateral({ titulo: c.nome, subtitulo: plat.nome + ' · identificador ' + c.utm_campaign, largura: 'lg' });
  const bloco = (rotulo, valor, ajuda = '') => `<div class="field"><span class="field-label">${rotulo}</span><div class="copy-box"><span class="mono quebra">${esc(valor)}</span><button type="button" class="btn btn--secondary btn--sm" data-copiar="${esc(valor)}">Copiar</button></div>${ajuda ? `<small class="field-help">${ajuda}</small>` : ''}</div>`;
  const passos = {
    meta: '<ol class="passos"><li>No Gerenciador de Anúncios, abra o <b>anúncio</b> (não a campanha).</li><li>Em <b>Destino → URL do site</b>, cole a página.</li><li>Em <b>Parâmetros de URL</b>, cole os parâmetros. A Meta troca <span class="mono">{{ad.name}}</span> e <span class="mono">{{adset.name}}</span> pelos nomes do anúncio e do conjunto.</li><li>Faça o mesmo em todos os anúncios da campanha.</li></ol>',
    tiktok: '<ol class="passos"><li>No TikTok Ads Manager, abra o <b>anúncio</b>.</li><li>Em <b>Destino → URL</b>, cole o link completo (já com os parâmetros).</li><li>O TikTok troca <span class="mono">__CID_NAME__</span> e <span class="mono">__AID_NAME__</span> pelos nomes do anúncio e do grupo de anúncios.</li><li>Faça o mesmo em todos os anúncios da campanha.</li></ol>',
  }[c.plataforma] ?? '<ol class="passos"><li>Use o link completo onde for divulgar (bio, mensagem, botão, e-mail).</li><li>Cada pedido feito a partir dele em até 30 dias conta para esta campanha.</li></ol>';
  d.corpo.innerHTML = '<div class="stack">' +
    (c.plataforma === 'meta' ? bloco('URL do site', site) + bloco('Parâmetros de URL', params) + bloco('Link completo (para testar)', url)
      : bloco('Link completo do anúncio', url)) +
    `<section class="fieldset"><h3>Como usar</h3>${passos}</section>` +
    `<div class="notice">${icon('info', 18)}<div>Abra o link uma vez para testar: a visita aparece nesta tela em alguns minutos. Pedidos pagos de quem chegou por ele (em até 30 dias, último clique) entram no resultado da campanha.</div></div></div>`;
  d.corpo.addEventListener('click', (e) => { const b = e.target.closest('[data-copiar]'); if (b) copiar(ctx, b.dataset.copiar); });
}

function novaCampanha(ctx, aoCriar) {
  const d = painelLateral({ titulo: 'Nova campanha', subtitulo: 'Gera o link com UTM para o anúncio e passa a medir visitas, pedidos e receita.', largura: 'lg' });
  let plataforma = 'meta', utmManual = false;
  d.corpo.innerHTML = '<form class="form">' +
    `<div class="field"><span class="field-label">Onde vai anunciar</span><div class="plat-grid">${Object.entries(PLATAFORMAS).map(([k, p]) => `<button type="button" class="plat${k === plataforma ? ' is-on' : ''}" data-plat="${k}" aria-pressed="${k === plataforma}"><b>${esc(p.nome)}</b><small>${esc(p.sub)}</small></button>`).join('')}</div></div>` +
    campo('Nome da campanha', '<input name="nome" required minlength="2" maxlength="120" placeholder="Black Friday Society">') +
    campo('Identificador (utm_campaign)', '<input name="utm" required maxlength="80" class="mono" placeholder="black-friday-society">', 'Gerado pelo nome. Só letras minúsculas, números e hífen. Não muda depois de criado.') +
    '<div class="form-grid">' + campo('Origem (utm_source)', '<input name="origem" required maxlength="100" class="mono">') + campo('Mídia (utm_medium)', '<input name="meio" required maxlength="100" class="mono">') + '</div>' +
    `<div class="field"><span class="field-label">Página de destino</span><div class="chips" data-destinos>${DESTINOS.map(([v, n], i) => `<button type="button" class="chip" data-destino="${esc(v)}" aria-pressed="${i === 0}">${esc(n)}</button>`).join('')}<button type="button" class="chip" data-destino-produto>${icon('image', 14)} Um produto</button></div>` +
    '<input name="destino" value="/" maxlength="300" class="mono mt-1" aria-label="Caminho da página de destino"><small class="field-help">Caminho dentro da loja, começando com “/”.</small></div>' +
    `<output data-previa></output>` +
    `<div class="drawer-foot"><button type="button" class="btn btn--secondary" data-fechar>Cancelar</button><button class="btn btn--primary">${icon('check', 16)} Criar campanha</button></div></form>`;
  const f = d.corpo.querySelector('form');
  const previa = () => {
    const c = { plataforma, origem: f.origem.value.trim(), meio: f.meio.value.trim(), utm_campaign: f.utm.value.trim(), destino: f.destino.value.trim() || '/' };
    d.corpo.querySelector('[data-previa]').innerHTML = c.utm_campaign && c.origem && c.meio
      ? `<div class="field"><span class="field-label">Prévia do link</span><div class="copy-box"><span class="mono quebra">${esc(linkCampanha(ctx.loja, c))}</span></div></div>` : '';
  };
  const aplicarPlataforma = () => {
    const p = PLATAFORMAS[plataforma];
    f.origem.value = p.source; f.meio.value = p.medium;
    for (const b of d.corpo.querySelectorAll('[data-plat]')) { const on = b.dataset.plat === plataforma; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
    previa();
  };
  d.corpo.addEventListener('click', async (e) => {
    const p = e.target.closest('[data-plat]');
    if (p) { plataforma = p.dataset.plat; return aplicarPlataforma(); }
    const dest = e.target.closest('[data-destino]');
    const prod = e.target.closest('[data-destino-produto]');
    if (dest || prod) {
      if (prod) {
        const r = await escolherProdutos(ctx, { titulo: 'Produto de destino', subtitulo: 'O anúncio leva direto para a página deste produto.', multiplo: false, publicados: true });
        if (!r?.length) return;
        f.destino.value = '/produto/' + r[0].slug;
      } else f.destino.value = dest.dataset.destino;
      for (const b of d.corpo.querySelectorAll('[data-destinos] .chip')) b.setAttribute('aria-pressed', String(b === (dest || prod)));
      previa();
    }
  });
  f.nome.oninput = () => { if (!utmManual) f.utm.value = slug(f.nome.value); previa(); };
  f.utm.oninput = () => { utmManual = true; f.utm.value = f.utm.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'); previa(); };
  f.origem.oninput = f.meio.oninput = f.destino.oninput = previa;
  aplicarPlataforma();
  d.proteger(() => Boolean(f.nome.value));
  f.onsubmit = (e) => { e.preventDefault(); carregando(f.querySelector('.btn--primary'), async () => {
    const c = { nome: f.nome.value.trim(), plataforma, utm_campaign: slug(f.utm.value), origem: f.origem.value.trim().toLowerCase(), meio: f.meio.value.trim().toLowerCase(), destino: f.destino.value.trim() || '/' };
    if (!c.destino.startsWith('/') || c.destino.startsWith('//')) return ctx.falha(Error('A página de destino precisa começar com “/” (uma página desta loja).'));
    try {
      await call(ctx, 'criar', c);
      d.proteger(null); d.fechar(); ctx.aviso('Campanha criada. Copie o link e cole no anúncio.');
      aoCriar(c);
    } catch (err) { ctx.falha(err); }
  }); };
}

let periodo = 30;
export async function campanhasUtm(box, ctx) {
  let d;
  try { d = await call(ctx, 'campanhas', { dias: periodo }); } catch (err) {
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Campanhas (UTM)', 'Links de anúncio e resultado por campanha.') + semMigracao;
    return;
  }
  if (!ctx.ativo()) return;
  const lista = d.campanhas, ativas = lista.filter((c) => c.ativa);
  const tot = ativas.reduce((a, c) => ({ visitas: a.visitas + c.visitas, pagos: a.pagos + c.pagos, receita: a.receita + Number(c.receita_centavos) }), { visitas: 0, pagos: 0, receita: 0 });
  const plat = (c) => PLATAFORMAS[c.plataforma]?.nome || c.origem || '—';
  const linhaCampanha = (c) => `<tr${c.ativa ? '' : ' class="is-off"'}><td class="cell-first"><b>${esc(c.nome)}</b><br><small class="muted">${esc(plat(c))}${c.utm_campaign ? ' · <span class="mono">' + esc(c.utm_campaign) + '</span>' : ''}</small>${c.ativa ? '' : ' ' + badge('Arquivada', 'neutral')}</td>` +
    `<td class="num">${num(c.visitas)}</td><td class="num">${num(c.pedidos)}</td><td class="num">${num(c.pagos)}</td><td class="num strong">${esc(brl(c.receita_centavos))}</td>` +
    `<td class="num">${pct(c.pagos, c.visitas)}</td><td class="num">${c.pagos ? esc(brl(Math.round(c.receita_centavos / c.pagos))) : '—'}</td>` +
    `<td class="acoes">${c.utm_campaign ? `<button type="button" class="btn btn--secondary btn--sm" data-link="${c.id}">${icon('external', 14)} Link</button>` : '<small class="muted">Sem identificador</small>'}` +
    `<button type="button" class="btn btn--ghost btn--sm" data-arquivar="${c.id}" data-ativa="${c.ativa}">${c.ativa ? 'Arquivar' : 'Reativar'}</button></td></tr>`;

  box.innerHTML = cabecalho('Campanhas (UTM)', 'Crie o link de cada anúncio (Meta, TikTok e outros) e acompanhe visitas, pedidos pagos e receita de cada campanha.',
    `<button type="button" class="btn btn--primary" data-nova>${icon('plus', 16)} Nova campanha</button>`) +
    `<div class="chips" role="group" aria-label="Período">${[7, 30, 90].map((n) => `<button type="button" class="chip" data-dias="${n}" aria-pressed="${n === periodo}">Últimos ${n} dias</button>`).join('')}</div>` +
    `<section class="kpis mt-2">` +
      [['Visitas de campanhas', num(tot.visitas), 'visitantes únicos por dia'], ['Pedidos pagos', num(tot.pagos), 'de quem chegou por campanha'],
        ['Receita de campanhas', brl(tot.receita), 'pedidos pagos no período'], ['Conversão', pct(tot.pagos, tot.visitas), 'pedidos pagos ÷ visitas']]
        .map(([t, v, s]) => `<article class="kpi"><span class="kpi-top">${esc(t)}</span><strong>${esc(v)}</strong><small class="muted">${esc(s)}</small></article>`).join('') + '</section>' +
    `<section class="card mt-2"><div class="card-head"><div><h2>Suas campanhas</h2><p>Visitas vêm do contador anônimo da loja; pedidos e receita vêm dos pagamentos confirmados (último clique em até 30 dias).</p></div></div>` +
    (lista.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Campanha</th><th class="num">Visitas</th><th class="num">Pedidos</th><th class="num">Pagos</th><th class="num">Receita</th><th class="num">Conversão</th><th class="num">Ticket médio</th><th></th></tr></thead><tbody>${lista.map(linhaCampanha).join('')}</tbody></table></div>`
      : `<div class="card-body">${empty({ icone: 'megaphone', titulo: 'Nenhuma campanha ainda', texto: 'Crie uma campanha, copie o link e cole no anúncio da Meta ou do TikTok.' })}</div>`) + '</section>' +
    (d.outras.length ? `<section class="card mt-2"><div class="card-head"><div><h2>Outras campanhas detectadas</h2><p>Links com UTM que chegaram à loja sem estar cadastrados aqui (ex.: criados direto no gerenciador de anúncios).</p></div></div>` +
      `<div class="table-wrap"><table class="table"><thead><tr><th>utm_campaign</th><th class="num">Visitas</th><th class="num">Pedidos</th><th class="num">Pagos</th><th class="num">Receita</th></tr></thead><tbody>` +
      d.outras.map((o) => `<tr><td class="mono">${esc(o.utm_campaign)}</td><td class="num">${num(o.visitas)}</td><td class="num">${num(o.pedidos)}</td><td class="num">${num(o.pagos)}</td><td class="num">${esc(brl(o.receita_centavos))}</td></tr>`).join('') + '</tbody></table></div></section>' : '') +
    `<div class="notice mt-2">${icon('info', 18)}<div>Para os anúncios otimizarem para vendas, configure também o pixel da Meta e do TikTok em <a href="#/integracoes">Integrações</a>. ${d.medindo_desde ? 'Visitas por campanha medidas desde ' + esc(new Date(d.medindo_desde + 'T12:00:00').toLocaleDateString('pt-BR')) + '.' : 'Ainda não chegou nenhuma visita por link de campanha.'}</div></div>`;

  box.querySelector('[data-nova]').onclick = () => novaCampanha(ctx, (c) => { ctx.recarregar(); mostrarLink(ctx, c); });
  for (const b of box.querySelectorAll('[data-dias]')) b.onclick = () => { periodo = Number(b.dataset.dias); ctx.recarregar(); };
  for (const b of box.querySelectorAll('[data-link]')) b.onclick = () => mostrarLink(ctx, lista.find((c) => String(c.id) === b.dataset.link));
  for (const b of box.querySelectorAll('[data-arquivar]')) b.onclick = async () => {
    const ativa = b.dataset.ativa === 'true';
    if (ativa && !(await confirmar({ titulo: 'Arquivar campanha?', texto: 'O link continua funcionando e os resultados ficam guardados. Ela só sai do topo da lista.', ok: 'Arquivar' }))) return;
    carregando(b, async () => { try { await call(ctx, ativa ? 'arquivar' : 'reativar', { id: b.dataset.arquivar }); ctx.recarregar(); } catch (err) { ctx.falha(err); } });
  };
}

// Fábrica de Criativos (migração 084): o que o VOIDNEXUM Studio produz no computador da equipe aparece aqui.
// O painel só mostra, decide e baixa. Renderizar continua no Studio, que é quem abre a conexão e envia os arquivos.
import { esc, icon, badge, cabecalho, painelLateral, carregando, confirmar, empty, campo, relativo, dataHora } from './ui.js';
import { agrupar, codigoDeConexao, FILTROS, nomeCurto, nomeDoArquivo } from './fabrica-dados.mjs';

const call = (ctx, acao, dados = {}) => ctx.request('/rest/v1/rpc/sc_fabrica', { acao, dados });
const megas = (b) => (b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: b < 10485760 ? 1 : 0 }) + ' MB';
const STATUS = { fila: ['Na fila', 'neutral'], processando: ['Produzindo', 'info'], concluido: ['Pronta', 'neutral'], erro: ['Com erro', 'danger'], cancelado: ['Cancelada', 'neutral'] };
const DECISAO = { pendente: ['Para revisar', 'warning'], aprovado: ['Aprovada', 'success'], rejeitado: ['Rejeitada', 'danger'] };
const INTERVALO = 10_000, PRODUZINDO = 5_000;
const LOTES_POR_VEZ = 20;

// Prévias já baixadas ficam na memória enquanto o painel estiver aberto (o bucket é privado: não há endereço público).
const previas = new Map();
const previa = (ctx, chave) => {
  if (!previas.has(chave)) {
    if (previas.size > 300) { const [velha, url] = previas.entries().next().value; previas.delete(velha); url.then(URL.revokeObjectURL, () => {}); }
    previas.set(chave, ctx.arquivoFabrica(chave).then((b) => URL.createObjectURL(b)));
    previas.get(chave).catch(() => previas.delete(chave));
  }
  return previas.get(chave);
};
const baixar = async (ctx, p) => {
  const url = URL.createObjectURL(await ctx.arquivoFabrica(p.arquivo));
  const a = document.createElement('a');
  a.href = url; a.download = nomeDoArquivo(p);
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

let filtro = 'todas';

export async function fabrica(box, ctx) {
  let dados;
  try { dados = await call(ctx, 'listar'); } catch (e) {
    if (e.code !== 'PGRST202' && e.code !== '42883') throw e;
    if (!ctx.ativo()) return;
    box.innerHTML = cabecalho('Fábrica de Criativos', 'Imagens e vídeos produzidos no Studio.') +
      `<div class="notice notice--warning">${icon('alert', 18)}<div>Rode a migração <span class="mono">084_fabrica_criativos.sql</span> no SQL Editor do Supabase para liberar esta tela.</div></div>`;
    return;
  }
  if (!ctx.ativo()) return;
  let pecas = dados.pecas ?? [];
  let semRede = false, limite = LOTES_POR_VEZ;

  box.innerHTML = cabecalho('Fábrica de Criativos', 'Imagens e vídeos produzidos no Studio, para revisar e baixar.', dados.pode_conectar ? `<button type="button" class="btn btn--secondary" data-studios>${icon('monitor', 16)} Studios</button>` : '') +
    '<div data-estudios role="status"></div><div class="chips chips--fab" data-filtros role="group" aria-label="Filtrar peças"></div><div data-lotes></div>';
  const parte = (n) => box.querySelector(`[data-${n}]`);

  // Cada parte só é redesenhada quando muda: a atualização automática não pisca nem tira o foco de um botão.
  const desenhado = {};
  const por = (n, html) => {
    if (desenhado[n] === html) return;
    const foco = document.activeElement?.closest?.(`[data-${n}] button`);
    const alvo = foco && [...foco.attributes].find((a) => a.name.startsWith('data-'));
    desenhado[n] = html; parte(n).innerHTML = html;
    if (alvo) parte(n).querySelector(`[${alvo.name}="${CSS.escape(alvo.value)}"]`)?.focus({ preventScroll: true });
  };
  const online = (id) => !semRede && dados.estudios.some((e) => e.id === id && e.online);

  const cartao = (p) => {
    const rodando = p.status === 'fila' || p.status === 'processando';
    const parada = rodando && !online(p.estudio);
    const pronta = p.status === 'concluido';
    const [texto, tom] = pronta ? DECISAO[p.decisao] : parada ? ['Parada', 'warning'] : STATUS[p.status];
    const [l, a] = p.formato.split('x').map(Number);
    const detalhe = [p.tipo === 'video' ? 'Vídeo' : 'Imagem', `${l}×${a}`, p.duracao ? p.duracao.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s' : '', p.tamanho ? megas(p.tamanho) : ''].filter(Boolean).join(' · ');
    return `<article class="card fab-peca">
      <button type="button" class="fab-midia" data-ver="${p.id}" ${pronta && p.arquivo ? '' : 'disabled'} aria-label="Abrir ${esc(p.nome)}">
        ${p.previa ? `<img alt="" data-previa="${esc(p.previa)}">` : icon(p.tipo === 'video' ? 'play' : 'image', 28)}
        ${p.previa && p.tipo === 'video' ? `<span class="fab-play">${icon('play', 18)}</span>` : ''}</button>
      <div class="fab-info"><b title="${esc(p.nome)}">${esc(nomeCurto(p))}</b><small class="muted">${esc(detalhe)}</small>
        <p>${badge(texto, tom)}</p>
        ${p.status === 'processando' ? `<div class="fab-barra"><progress max="1" value="${p.tipo === 'video' ? p.progresso : ''}" aria-label="Progresso"></progress><small class="muted">${p.tipo === 'video' ? Math.round(p.progresso * 100) + '%' : ''} ${esc(parada ? 'aguardando o Studio voltar' : p.etapa ?? '')}</small></div>`.replace(' value=""', '') : ''}
        ${p.status === 'erro' ? `<small class="fab-erro">${esc(p.erro || 'A produção falhou.')} Tente de novo no Studio.</small>` : ''}
        ${pronta && !p.arquivo ? `<small class="muted">${online(p.estudio) ? 'Recebendo o arquivo do Studio…' : 'O arquivo chega quando o Studio voltar.'}</small>` : ''}
        <div class="acoes">${pronta ? `
          <button type="button" class="btn btn--sm ${p.decisao === 'aprovado' ? 'btn--success' : 'btn--secondary'}" data-aprovar="${p.id}" aria-pressed="${p.decisao === 'aprovado'}">Aprovar</button>
          <button type="button" class="btn btn--sm ${p.decisao === 'rejeitado' ? 'btn--danger' : 'btn--secondary'}" data-rejeitar="${p.id}" aria-pressed="${p.decisao === 'rejeitado'}">Rejeitar</button>
          ${p.arquivo ? `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-baixar="${p.id}" aria-label="Baixar ${esc(p.nome)}" title="Baixar">${icon('download', 16)}</button>` : ''}` : ''}
          ${rodando && !parada ? '' : `<button type="button" class="btn btn--ghost btn--icon btn--sm" data-remover="${p.id}" aria-label="Remover ${esc(p.nome)} do painel" title="Remover do painel">${icon('trash', 16)}</button>`}
        </div></div></article>`;
  };

  const desenhar = () => {
    const vivos = dados.estudios.filter((e) => e.online);
    const aviso = (tom, ic, html) => `<div class="notice notice--${tom}">${icon(ic, 18)}<div>${html}</div></div>`;
    const visto = dados.estudios.map((e) => e.visto_em).filter(Boolean).sort().at(-1);
    por('estudios', semRede ? aviso('warning', 'alert', '<b>Sem conexão com a loja.</b> A lista abaixo é a última recebida. Tentando de novo…')
      : !dados.estudios.length ? (pecas.length ? aviso('info', 'info', '<b>Nenhum Studio conectado.</b> As peças já recebidas continuam aqui.') : '')
      : vivos.length ? `<p class="fab-estado"><i class="is-on"></i> ${vivos.map((e) => esc(e.nome)).join(', ')} online${vivos.some((e) => e.motor === 'erro') ? '. O motor de vídeo está com erro: veja no Studio' : ''}</p>`
      : !visto ? aviso('info', 'clock', '<b>Falta colar o código no Studio.</b> Perdeu o código? Abra Studios, desconecte e gere outro.')
      : aviso('warning', 'clock', `<b>Studio offline.</b> Visto ${esc(relativo(visto))}. Abra o Studio no computador para continuar a produção. Você ainda pode revisar e baixar o que já chegou.`));
    if (dados.usado > dados.limite * 0.85) desenhado.estudios = null, parte('estudios').insertAdjacentHTML('beforeend', aviso('warning', 'alert', `<b>Espaço quase cheio:</b> ${megas(dados.usado)} de ${megas(dados.limite)}. Remova peças antigas.`));

    por('filtros', pecas.length ? Object.entries(FILTROS).map(([k, [rotulo, cabe]]) => `<button type="button" class="chip" data-filtro="${k}" aria-pressed="${filtro === k}">${rotulo} <span class="n">${pecas.filter(cabe).length}</span></button>`).join('') : '');
    const grupos = agrupar(pecas.filter(FILTROS[filtro][1]));
    por('lotes', grupos.slice(0, limite).map((g) => {
      const revisar = g.pecas.filter((p) => FILTROS.revisar[1](p));
      return `<section class="fab-lote"><header><div><h2>${esc(g.nome)}</h2><small class="muted">${dataHora(g.criado_em)} · ${g.pecas.length} ${g.pecas.length === 1 ? 'peça' : 'peças'}${g.pecas.length > 1 ? `, ${g.prontas} ${g.prontas === 1 ? 'pronta' : 'prontas'}` : ''}</small></div>
        ${revisar.length > 1 ? `<button type="button" class="btn btn--secondary btn--sm" data-aprovar-lote="${esc(g.id)}">${icon('check', 14)} Aprovar ${revisar.length} para revisar</button>` : ''}</header>
        ${g.ativo && g.pecas.length > 1 ? `<progress class="fab-total" max="1" value="${g.progresso.toFixed(2)}" aria-label="Progresso do lote"></progress>` : ''}
        <div class="fab-grade">${g.pecas.map(cartao).join('')}</div></section>`;
    }).join('') + (grupos.length > limite ? '<button type="button" class="btn btn--secondary" data-mais>Mostrar mais</button>' : '') ||
      (pecas.length ? empty({ icone: 'filter', titulo: 'Nenhuma peça neste filtro' })
        : dados.estudios.length ? empty({ icone: 'image', titulo: 'Nenhuma peça ainda', texto: 'Exporte uma imagem ou um vídeo no Studio e ele aparece aqui em segundos.' })
        : empty({ icone: 'monitor', titulo: 'Conecte o Studio', texto: dados.pode_conectar ? 'O Studio roda no computador da equipe e envia para cá o que produzir.' : 'Peça a um gerente para conectar o Studio.',
          acao: dados.pode_conectar ? '<button type="button" class="btn btn--primary" data-conectar>Conectar Studio</button>' : '' })));
    for (const img of parte('lotes').querySelectorAll('img[data-previa]:not([src])')) visiveis.observe(img);
  };
  // A prévia só é baixada quando o cartão chega perto da tela.
  const visiveis = new IntersectionObserver((l) => {
    for (const { isIntersecting, target } of l) if (isIntersecting) {
      visiveis.unobserve(target);
      previa(ctx, target.dataset.previa).then((u) => { target.src = u; }, () => { target.hidden = true; });
    }
  }, { rootMargin: '300px' });

  let consultando = null;
  const atualizar = () => (consultando ||= (async () => {
    try {
      const novo = await call(ctx, 'listar', { versao: dados.versao });
      pecas = novo.pecas ?? pecas; dados = novo; semRede = false;
      limpar();
    } catch (e) { if (e.status === undefined) semRede = true; else if (ctx.ativo()) throw e; }
    finally { consultando = null; }
    if (ctx.ativo()) desenhar();
  })());
  // Arquivos de peças removidas: o banco não apaga do Storage, então o navegador apaga e avisa.
  let limpando = false;
  const limpar = async () => {
    if (limpando || !dados.limpar?.length) return;
    limpando = true;
    try {
      const idas = [];
      for (const c of dados.limpar) if (await ctx.apagarArquivoFabrica(c)) idas.push(c);
      if (idas.length) await call(ctx, 'limpo', { chaves: idas });
    } catch {} finally { limpando = false; }
  };
  const decidir = async (ids, decisao) => {
    await call(ctx, 'decidir', { ids, decisao });
    await consultando; await atualizar();
  };
  const achar = (id) => pecas.find((p) => p.id === Number(id));

  const abrir = (p) => {
    let url = null, fechado = false;
    const d = painelLateral({ titulo: nomeCurto(p), subtitulo: `${p.tipo === 'video' ? 'Vídeo' : 'Imagem'} · ${p.formato.replace('x', '×')}`, modal: true, largura: 'md',
      corpo: `<div class="fab-ver" data-midia><p class="muted" role="status">Abrindo…</p></div><div class="modal-actions"><button type="button" class="btn btn--secondary" data-d="rejeitado">${icon('close', 16)} Rejeitar</button><button type="button" class="btn btn--secondary" data-bx>${icon('download', 16)} Baixar</button><button type="button" class="btn btn--primary" data-d="aprovado">${icon('check', 16)} Aprovar</button></div>`,
      aoFechar: () => { fechado = true; if (url) URL.revokeObjectURL(url); } });
    ctx.arquivoFabrica(p.arquivo).then((b) => {
      if (fechado) return;
      url = URL.createObjectURL(b);
      const m = document.createElement(p.tipo === 'video' ? 'video' : 'img');
      if (p.tipo === 'video') { m.controls = true; m.playsInline = true; } else m.alt = p.nome;
      m.src = url;
      d.corpo.querySelector('[data-midia]').replaceChildren(m);
    }, (e) => { if (!fechado) d.corpo.querySelector('[data-midia]').innerHTML = `<p class="fab-erro">${esc(e.message)}</p>`; });
    for (const b of d.corpo.querySelectorAll('[data-d]')) b.onclick = () => carregando(b, async () => {
      try { await decidir([p.id], b.dataset.d); d.fechar(); ctx.aviso(b.dataset.d === 'aprovado' ? 'Peça aprovada.' : 'Peça rejeitada.'); } catch (e) { ctx.falha(e); }
    });
    d.corpo.querySelector('[data-bx]').onclick = (e) => carregando(e.currentTarget, () => baixar(ctx, p).catch(ctx.falha));
  };

  const conectar = () => {
    const d = painelLateral({ titulo: 'Conectar Studio', modal: true, largura: 'md', corpo: `<form class="form-grid">${campo('Nome do computador', '<input name="nome" class="input" maxlength="60" required placeholder="Ex.: PC do marketing">')}
      <div class="modal-actions"><button class="btn btn--primary">Gerar código</button></div></form>` });
    d.corpo.querySelector('form').onsubmit = (ev) => {
      ev.preventDefault();
      const nome = new FormData(ev.target).get('nome');
      carregando(ev.submitter ?? ev.target.querySelector('button'), async () => {
        try {
          const { chave } = await call(ctx, 'conectar', { nome });
          const codigo = codigoDeConexao({ ...ctx.conexao, chave });
          d.corpo.innerHTML = `<p>No Studio, abra <b>Exportações</b>, toque em <b>Não conectado à loja</b> e cole este código.</p>
            <div class="notice notice--warning mt-2">${icon('shield', 18)}<div>O código vale como senha e aparece só agora. Não mande por WhatsApp nem e-mail.</div></div>
            <input class="input mono mt-2" type="password" readonly aria-label="Código de conexão"><div class="modal-actions"><button type="button" class="btn btn--primary">${icon('copy', 16)} Copiar código</button></div>`;
          const campoCodigo = d.corpo.querySelector('input');
          campoCodigo.value = codigo;
          d.corpo.querySelector('button').onclick = async () => {
            try { await navigator.clipboard.writeText(codigo); ctx.aviso('Código copiado.'); }
            catch { campoCodigo.type = 'text'; campoCodigo.select(); ctx.falha(Error('Copie o código selecionado.')); }
          };
          atualizar().catch(ctx.falha);
        } catch (e) { ctx.falha(e); }
      });
    };
  };
  const studios = () => {
    if (!dados.estudios.length) return conectar();
    const d = painelLateral({ titulo: 'Studios conectados', subtitulo: `${megas(dados.usado)} de ${megas(dados.limite)} usados`, corpo: dados.estudios.map((e) => `<div class="fab-studio"><div><b>${esc(e.nome)}</b>
        <small class="muted">${e.online ? 'Online agora' : e.visto_em ? 'Visto ' + esc(relativo(e.visto_em)) : 'Ainda não usou o código'}</small></div>
        <button type="button" class="btn btn--danger-ghost btn--sm" data-desligar="${esc(e.id)}">Desconectar</button></div>`).join('') +
        `<button type="button" class="btn btn--secondary mt-2" data-outro>${icon('plus', 16)} Conectar outro</button>` });
    d.corpo.querySelector('[data-outro]').onclick = () => { d.fechar(); conectar(); };
    for (const b of d.corpo.querySelectorAll('[data-desligar]')) b.onclick = async () => {
      if (!(await confirmar({ titulo: 'Desconectar este Studio?', texto: 'A chave dele para de valer na hora. As peças já recebidas continuam aqui.', ok: 'Desconectar', perigo: true }))) return;
      carregando(b, async () => { try { await call(ctx, 'desconectar', { id: b.dataset.desligar }); d.fechar(); ctx.aviso('Studio desconectado.'); await atualizar(); } catch (e) { ctx.falha(e); } });
    };
  };

  box.onclick = async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const x = b.dataset;
    if ('studios' in x) return studios();
    if ('conectar' in x) return conectar();
    if ('mais' in x) { limite += LOTES_POR_VEZ; return desenhar(); }
    if (x.filtro) { filtro = x.filtro; limite = LOTES_POR_VEZ; return desenhar(); }
    if (x.ver) return abrir(achar(x.ver));
    if (x.baixar) return carregando(b, () => baixar(ctx, achar(x.baixar)).catch(ctx.falha));
    if (x.remover) {
      if (!(await confirmar({ titulo: 'Remover do painel?', texto: 'A cópia na loja é apagada. O arquivo original continua no Studio.', ok: 'Remover', perigo: true }))) return;
      return carregando(b, async () => { try { await call(ctx, 'remover', { id: Number(x.remover) }); ctx.aviso('Peça removida.'); await consultando; await atualizar(); } catch (e) { ctx.falha(e); } });
    }
    const id = x.aprovar ?? x.rejeitar;
    const lote = x.aprovarLote && agrupar(pecas.filter(FILTROS[filtro][1])).find((g) => g.id === x.aprovarLote);
    if (!id && !lote) return;
    carregando(b, async () => {
      try {
        if (lote) await decidir(lote.pecas.filter(FILTROS.revisar[1]).map((p) => p.id), 'aprovado');
        else { const d = x.aprovar ? 'aprovado' : 'rejeitado'; await decidir([Number(id)], achar(id).decisao === d ? 'pendente' : d); }
      } catch (e) { ctx.falha(e); }
    });
  };

  desenhar();
  limpar();
  let relogio;
  // Voltou para a aba: atualiza na hora, sem esperar a próxima volta.
  const voltou = () => { if (!document.hidden) { clearTimeout(relogio); girar(); } };
  const girar = async () => {
    clearTimeout(relogio);
    if (!ctx.ativo()) { visiveis.disconnect(); document.removeEventListener('visibilitychange', voltou); return; }
    // Aba escondida não consulta nada.
    if (!document.hidden) { try { await atualizar(); } catch (e) { if (ctx.ativo()) ctx.falha(e); return; } }
    clearTimeout(relogio);
    relogio = setTimeout(girar, pecas.some(FILTROS.andamento[1]) && dados.estudios.some((e) => e.online) ? PRODUZINDO : INTERVALO);
  };
  document.addEventListener('visibilitychange', voltou);
  relogio = setTimeout(girar, PRODUZINDO);
}

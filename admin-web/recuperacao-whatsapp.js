// Recuperação por WhatsApp (Marketing → Leads, migração 070): quem pode receber, por que os outros ficam de fora, modelo
// aprovado da Meta com prévia no estilo WhatsApp, teste para o próprio número, criação da campanha com fila persistente,
// envio em lotes, pausa/cancelamento e acompanhamento (aceito, entregue, lido, resposta). Os segredos ficam só no servidor.
import { esc, icon, num, badge, cabecalho, carregando, campo, confirmar, empty, dataHora, painelLateral } from './ui.js';

const API = '/api/painel/recuperacao-whatsapp';
const chamar = (ctx, acao, dados = {}) => ctx.chamarLoja(API, { acao, ...dados });

export const MOTIVOS = {
  descadastrado: ['Descadastrado', 'danger'], ja_comprou: ['Já comprou', 'success'], descartado: ['Lead descartado', 'neutral'],
  ja_recebeu: ['Recebeu há menos de 30 dias', 'info'], limite_dia: ['Limite de 24 horas', 'warning'], nao_encontrado: ['Não encontrado', 'neutral'],
};
const SITUACOES = { pendente: ['Na fila', 'neutral'], enviando: ['Enviando', 'info'], aceito: ['Aceito pela Meta', 'info'],
  entregue: ['Entregue', 'success'], lido: ['Lido', 'success'], respondido: ['Respondeu', 'success'], falhou: ['Falhou', 'danger'], cancelado: ['Cancelado', 'neutral'] };
const CAMPANHA = { rascunho: ['Rascunho', 'neutral'], agendada: ['Agendada', 'info'], enviando: ['Enviando', 'info'], pausada: ['Pausada', 'warning'], concluida: ['Concluída', 'success'], cancelada: ['Cancelada', 'neutral'] };
const ORIGENS = { rodape: 'Rodapé', home: 'Página inicial', produto: 'Página de produto', catalogo: 'Catálogo', popup: 'Pop-up (WhatsApp)', site: 'Site',
  formulario: 'Formulário importado', instagram: 'Instagram', tiktok: 'TikTok', meta: 'Facebook/Meta', manual: 'Manual', evento: 'Evento', importado: 'Importado' };
const STATUS = { novo: 'Novo', contatado: 'Contatado' };
const selo = (mapa, k) => badge(...(mapa[k] || [k, 'neutral']));
const MAX_LINHAS = 200;
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const foneBonito = (t) => String(t || '').replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '+55 ($1) $2-$3');

// Substitui {{1}}.. pelos valores e {nome} por um exemplo, para a prévia.
const resolver = (texto, vars, nome) => String(texto || '').replace(/\{\{(\d{1,2})\}\}/g, (_, n) => (vars[Number(n) - 1] || `{{${n}}}`)).replaceAll('{nome}', nome || 'Ana');

export async function recuperacaoWhatsapp(box, ctx) {
  const titulo = cabecalho('Recuperação por WhatsApp', 'Chame de volta, pela API oficial do WhatsApp, quem deixou o número no formulário “Receba ofertas” e ainda não comprou. Só modelos aprovados pela Meta; cada número pode pedir para sair.');
  let d, h;
  try { [d, h] = await Promise.all([chamar(ctx, 'estado'), chamar(ctx, 'historico')]); } catch (e) {
    if (!ctx.ativo()) return;
    box.innerHTML = titulo + `<div class="notice notice--warning">${icon('alert', 18)}<div>${esc(e.message)}</div></div>`;
    return;
  }
  if (!ctx.ativo()) return;

  const contatos = new Map(d.contatos.map((c) => [c.telefone, c]));
  const marcados = new Set();
  let modeloNome = d.modelos[0]?.name || '', idiomaSel = d.modelos[0]?.language || 'pt_BR';
  let filtro = 'podem', busca = '', origemFiltro = '', periodo = 0, statusFiltro = '', soAbandono = false, enviando = false;
  const livres = Math.max(0, d.config.limite_dia - d.config.usados);
  const modeloAtual = () => d.modelos.find((m) => m.name === modeloNome && m.language === idiomaSel) || d.modelos.find((m) => m.name === modeloNome) || null;

  const m = d.motivos;
  const kpi = (t, v, s, tom = '') => `<article class="kpi${tom ? ' kpi--' + tom : ''}"><span class="kpi-top">${esc(t)}</span><strong>${num(v)}</strong><small class="muted">${esc(s)}</small></article>`;

  const avisoModelos = () => {
    if (!d.webhook) return `<div class="notice notice--warning">${icon('alert', 18)}<div><b>WhatsApp não configurado.</b> Cadastre na Vercel <span class="mono">WHATSAPP_CLOUD_TOKEN</span> e <span class="mono">WHATSAPP_PHONE_NUMBER_ID</span> (e <span class="mono">WHATSAPP_BUSINESS_ACCOUNT_ID</span> para listar os modelos) e publique a loja de novo.</div></div>`;
    if (d.modelos_erro === 'sem_waba') return `<div class="notice notice--warning">${icon('alert', 18)}<div>Cadastre <span class="mono">WHATSAPP_BUSINESS_ACCOUNT_ID</span> na Vercel para listar os modelos aprovados.</div></div>`;
    if (d.modelos_erro) return `<div class="notice notice--warning">${icon('alert', 18)}<div>Não foi possível buscar os modelos na Meta agora. Tente recarregar em instantes.</div></div>`;
    if (!d.modelos.length) return `<div class="notice">${icon('info', 18)}<div>Nenhum modelo de <b>marketing</b> aprovado em pt-BR foi encontrado. Crie e aprove um modelo no Gerenciador do WhatsApp (variáveis <span class="mono">{{1}}</span>, <span class="mono">{{2}}</span>… e botão para o catálogo) e ele aparece aqui.</div></div>`;
    return '';
  };

  box.innerHTML = titulo + avisoModelos() +
    '<section class="kpis mt-2">' +
      kpi('Podem receber', d.elegiveis, `de ${num(d.total)} com WhatsApp`, d.elegiveis ? 'green' : '') +
      kpi('Já compraram', m.ja_comprou || 0, 'mesmo número') +
      kpi('Descadastrados', m.descadastrado || 0, 'pediram para sair') +
      kpi('Mensagens em 24 h', d.config.usados, `limite de ${num(d.config.limite_dia)}`) + '</section>' +
    '<div class="oferta-aba mt-3"><section class="card"><div class="card-head"><div><h2>Mensagem</h2><p>Escolha um modelo aprovado e preencha as variáveis. Use <span class="mono">{nome}</span> para o primeiro nome.</p></div></div><form class="card-body form" data-form>' +
      campo('Modelo aprovado', `<select class="select" name="modelo" ${d.modelos.length ? '' : 'disabled'}>${d.modelos.length ? d.modelos.map((mo) => `<option value="${esc(mo.name + '|' + mo.language)}" ${mo.name === modeloNome && mo.language === idiomaSel ? 'selected' : ''}>${esc(mo.name)} · ${esc(mo.language)}</option>`).join('') : '<option>Nenhum modelo aprovado</option>'}</select>`) +
      '<div data-vars></div>' +
      `<div class="toolbar"><label class="search">${icon('chat', 18)}<input type="tel" data-tel-teste maxlength="20" placeholder="Seu celular com DDD" aria-label="Celular para teste"></label><button type="button" class="btn btn--secondary" data-teste ${d.webhook ? '' : 'disabled'}>Enviar teste para mim</button></div>` +
      '</form></section>' +
      '<section class="card"><div class="card-head"><div><h2>Prévia</h2><p>Como chega no WhatsApp.</p></div><label class="check"><input type="checkbox" data-sem-nome> Sem nome</label></div><div class="card-body"><div class="wa-previa"><div class="wa-bolha" data-previa aria-live="polite"></div></div></div></section></div>' +
    `<section class="card mt-3"><div class="card-head"><div><h2>Destinatários</h2><p data-selecao></p></div><div class="page-actions"><button type="button" class="btn btn--secondary" data-agendar disabled>Agendar…</button><button type="button" class="btn btn--primary" data-enviar disabled>Enviar</button></div></div>` +
      (d.liberado ? '' : `<div class="card-body"><div class="notice">${icon('info', 18)}<div>O envio para clientes está <b>desligado</b>. Para liberar, cadastre <span class="mono">WHATSAPP_MARKETING_ENVIO=ligado</span> na Vercel e publique a loja. O teste para o seu número já funciona.</div></div></div>`) +
      '<div class="card-body recup-progresso" data-progresso role="status" hidden></div>' +
      `<div class="toolbar"><div class="chips" role="group" aria-label="Filtro" data-filtros></div><label class="search">${icon('search', 18)}<input type="search" data-busca maxlength="100" placeholder="Buscar nome ou número" aria-label="Buscar contatos"></label></div>` +
      '<div class="toolbar" data-filtros2></div><div data-lista></div></section>' +
    '<section class="card mt-3"><div class="card-head"><div><h2>Campanhas</h2><p>Envios, entregas, leituras e respostas de cada campanha. “Aceito” quer dizer que a Meta recebeu — só o webhook confirma a entrega.</p></div></div><div data-campanhas></div></section>' +
    `<section class="card mt-3"><div class="card-head"><div><h2>Histórico de envios</h2><p>Últimos ${num(h.envios.length)} registros.</p></div></div>` +
      (h.envios.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Quando</th><th>Número</th><th>Modelo</th><th>Situação</th></tr></thead><tbody>${h.envios.map((e) => `<tr><td>${esc(dataHora(e.criado_em))}</td><td class="recup-quebra">${esc(foneBonito(e.telefone) || 'Número apagado')}</td><td>${e.tipo === 'teste' ? badge('Teste', 'plain') : esc(e.modelo || '')}</td><td>${selo(SITUACOES, e.situacao)}${e.explicacao ? `<br><small class="muted">${esc(e.explicacao)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="card-body">${empty({ icone: 'history', titulo: 'Nenhum envio ainda', texto: 'Testes e envios aparecem aqui, inclusive os que falharem.' })}</div>`) + '</section>' +
    `<section class="card mt-3"><div class="card-head"><div><h2>Descadastrar um número</h2><p>Para quem pediu para sair por outro canal. Vale para sempre.</p></div></div><form class="toolbar" data-sair><label class="search">${icon('close', 18)}<input type="tel" name="telefone" required maxlength="20" placeholder="(11) 99999-9999" aria-label="Número para descadastrar"></label><button class="btn btn--secondary">Descadastrar</button></form></section>` +
    (d.config.pode ? `<section class="card mt-3"><div class="card-head"><div><h2>Preço e limite</h2><p>O preço por mensagem alimenta a estimativa de custo. O limite protege contra disparos acima do combinado em 24 horas.</p></div></div><form class="card-body form" data-config>` +
      campo('Preço por mensagem (centavos)', `<input type="number" name="preco_centavos" min="0" max="100000" value="${d.config.preco_centavos}">`, 'Ex.: 5 = R$ 0,05. Deixe 0 se não quiser estimar custo.') +
      campo('Limite em 24 horas', `<input type="number" name="limite_dia" min="1" max="100000" value="${d.config.limite_dia}">`) +
      '<div class="oferta-aba__acoes"><button class="btn btn--secondary">Salvar preço e limite</button></div></form></section>' : '');

  const $ = (s) => box.querySelector(s);
  const form = $('[data-form]');

  /* Editor de variáveis conforme o modelo escolhido */
  const desenharVars = () => {
    const mo = modeloAtual();
    const alvo = $('[data-vars]');
    if (!mo) { alvo.innerHTML = ''; return; }
    let html = '';
    if (mo.cabecalho_vars) html += campo('Cabeçalho (variável)', `<input name="cab" maxlength="60" data-var>`, esc(mo.cabecalho));
    for (let i = 1; i <= mo.vars; i++) html += campo(`Variável {{${i}}} do corpo`, `<input name="v${i}" maxlength="500" data-var placeholder="Texto da variável ${i}">`, i === 1 ? 'Dica: use {nome} para o primeiro nome do lead.' : '');
    if (mo.botao_url_dinamico >= 0) html += campo('Trecho final da URL do botão', `<input name="botao" maxlength="400" data-var placeholder="ex.: catalogo">`, 'Completa o link do botão do modelo.');
    if (mo.vars === 0 && !mo.cabecalho_vars && mo.botao_url_dinamico < 0) html = `<p class="field-help">Este modelo não tem variáveis para preencher.</p>`;
    alvo.innerHTML = html;
    for (const i of alvo.querySelectorAll('[data-var]')) i.oninput = previa;
  };

  const lerConfig = () => {
    const mo = modeloAtual();
    if (!mo) return null;
    const variaveis = [];
    for (let i = 1; i <= mo.vars; i++) variaveis.push(form.querySelector(`[name="v${i}"]`)?.value ?? '');
    return { modelo: mo.name, idioma: mo.language, variaveis, cabecalho: mo.cabecalho_vars ? (form.querySelector('[name="cab"]')?.value ?? '') : undefined, botao: mo.botao_url_dinamico >= 0 ? (form.querySelector('[name="botao"]')?.value ?? '') : undefined };
  };

  function previa() {
    const mo = modeloAtual();
    const alvo = $('[data-previa]');
    if (!mo) { alvo.innerHTML = '<span class="muted">Escolha um modelo para ver a prévia.</span>'; return; }
    const nome = $('[data-sem-nome]').checked ? '' : 'Ana';
    const cfg = lerConfig();
    const cab = mo.cabecalho_vars ? resolver(mo.cabecalho, [cfg.cabecalho], nome) : mo.cabecalho;
    const corpo = resolver(mo.corpo, cfg.variaveis, nome);
    alvo.innerHTML = (cab ? `<div class="wa-cab">${esc(cab)}</div>` : '') +
      `<div class="wa-corpo">${esc(corpo).replaceAll('\n', '<br>')}</div>` +
      (mo.rodape ? `<div class="wa-rodape">${esc(mo.rodape)}</div>` : '') +
      `<div class="wa-hora">agora</div>` +
      (mo.botoes.length ? `<div class="wa-botoes">${mo.botoes.map((b) => `<div class="wa-botao">${b.tipo === 'URL' ? icon('link', 14) : b.tipo === 'PHONE_NUMBER' ? icon('chat', 14) : icon('reply', 14)} ${esc(b.texto)}</div>`).join('')}</div>` : '');
  }

  form.modelo.onchange = () => { const [n, l] = form.modelo.value.split('|'); modeloNome = n; idiomaSel = l; desenharVars(); previa(); resumo(); };
  form.onsubmit = (e) => e.preventDefault();
  $('[data-sem-nome]').onchange = previa;
  desenharVars();
  previa();

  /* Lista de destinatários */
  const origensDisponiveis = [...new Set(d.contatos.filter((c) => !c.motivos.length).map((c) => c.origem).filter(Boolean))].sort();
  const dentroPeriodo = (c) => !periodo || (Date.now() - new Date(c.criado_em).getTime()) <= periodo * 864e5;
  const filtros = [['podem', 'Podem receber', d.elegiveis], ...Object.keys(MOTIVOS).filter((k) => m[k]).map((k) => [k, MOTIVOS[k][0], m[k]]), ['todos', 'Todos', d.total]];
  const filtrados = () => d.contatos.filter((c) =>
    (filtro === 'todos' || (filtro === 'podem' ? !c.motivos.length : c.motivos.includes(filtro)))
    && (!busca || `${c.nome || ''} ${c.telefone}`.toLocaleLowerCase('pt-BR').includes(busca))
    && (filtro !== 'podem' || ((!origemFiltro || c.origem === origemFiltro) && dentroPeriodo(c) && (!statusFiltro || c.status === statusFiltro) && (!soAbandono || c.abandonou))));

  const resumo = () => {
    const n = marcados.size, mo = modeloAtual();
    const custo = d.config.preco_centavos ? ` · custo estimado ${brl(n * d.config.preco_centavos)}` : '';
    $('[data-selecao]').textContent = `${num(n)} selecionado(s). Cabem ${num(livres)} envio(s) nas próximas 24 h${custo}.`;
    const podeEnviar = !enviando && n && d.liberado && mo && d.webhook;
    $('[data-enviar]').disabled = !podeEnviar;
    $('[data-agendar]').disabled = !podeEnviar;
    $('[data-enviar]').textContent = n ? `Enviar para ${num(n)}` : 'Enviar';
  };

  const desenhar = () => {
    $('[data-filtros]').innerHTML = filtros.map(([k, t, n]) => `<button type="button" class="chip" data-f="${k}" aria-pressed="${k === filtro}">${esc(t)} <span class="n">${num(n)}</span></button>`).join('');
    for (const b of box.querySelectorAll('[data-f]')) b.onclick = () => { filtro = b.dataset.f; desenhar(); };
    // Filtros extras só no "Podem receber"
    $('[data-filtros2]').innerHTML = filtro !== 'podem' ? '' :
      `<select class="select" data-origem aria-label="Origem"><option value="">Todas as origens</option>${origensDisponiveis.map((o) => `<option value="${esc(o)}" ${o === origemFiltro ? 'selected' : ''}>${esc(ORIGENS[o] || o)}</option>`).join('')}</select>` +
      `<select class="select" data-status aria-label="Status"><option value="">Qualquer status</option>${Object.entries(STATUS).map(([k, t]) => `<option value="${k}" ${k === statusFiltro ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` +
      `<div class="chips">${[0, 7, 30, 90].map((n) => `<button type="button" class="chip" data-dias="${n}" aria-pressed="${n === periodo}">${n ? 'Últimos ' + n + ' dias' : 'Qualquer data'}</button>`).join('')}</div>` +
      `<label class="check"><input type="checkbox" data-abandono ${soAbandono ? 'checked' : ''}> Só quem abandonou o checkout</label>`;
    if (filtro === 'podem') {
      $('[data-origem]').onchange = (e) => { origemFiltro = e.target.value; desenhar(); };
      $('[data-status]').onchange = (e) => { statusFiltro = e.target.value; desenhar(); };
      $('[data-abandono]').onchange = (e) => { soAbandono = e.target.checked; desenhar(); };
      for (const b of box.querySelectorAll('[data-dias]')) b.onclick = () => { periodo = Number(b.dataset.dias); desenhar(); };
    }
    const todos = filtrados();
    const lista = todos.slice(0, MAX_LINHAS);
    const enviaveis = todos.filter((c) => !c.motivos.length).map((c) => c.telefone);
    $('[data-lista]').innerHTML = lista.length ? `<div class="table-wrap"><table class="table"><thead><tr><th><input type="checkbox" data-todos aria-label="Selecionar todos deste filtro" ${enviaveis.length ? '' : 'disabled'}></th><th>Contato</th><th>Origem</th><th>Situação</th></tr></thead><tbody>${lista.map((c) =>
      `<tr><td><input type="checkbox" data-sel="${esc(c.telefone)}" aria-label="Selecionar ${esc(c.telefone)}" ${c.motivos.length ? 'disabled' : ''} ${marcados.has(c.telefone) ? 'checked' : ''}></td>` +
      `<td class="cell-first"><b>${esc(c.nome || 'Sem nome')}</b><br><small class="muted recup-quebra">${esc(foneBonito(c.telefone))}</small>${c.abandonou ? ' ' + badge('Abandonou checkout', 'warning') : ''}</td>` +
      `<td><small class="muted">${esc(ORIGENS[c.origem] || c.origem || '')}${c.status && STATUS[c.status] ? ' · ' + esc(STATUS[c.status]) : ''}</small></td>` +
      `<td><div class="recup-selos">${c.motivos.length ? c.motivos.map((k) => selo(MOTIVOS, k)).join(' ') : badge('Pode receber', 'success')}</div></td></tr>`).join('')}</tbody></table></div>` +
      (todos.length > lista.length ? `<p class="field-help recup-mais">Mostrando ${num(lista.length)} de ${num(todos.length)}. Use a busca para achar os demais.</p>` : '')
      : `<div class="card-body">${empty({ icone: 'users', titulo: busca || filtro !== 'podem' ? 'Nenhum contato com esse filtro' : 'Ninguém pode receber ainda', texto: filtro === 'podem' ? 'Entram aqui os números que vierem do formulário “Receba ofertas” e ainda não compraram.' : '' })}</div>`;
    const todosCk = $('[data-todos]');
    if (todosCk) {
      todosCk.checked = enviaveis.length > 0 && enviaveis.every((t) => marcados.has(t));
      todosCk.onchange = () => { for (const t of enviaveis) if (todosCk.checked) marcados.add(t); else marcados.delete(t); desenhar(); };
    }
    for (const i of box.querySelectorAll('[data-sel]')) i.onchange = () => { if (i.checked) marcados.add(i.dataset.sel); else marcados.delete(i.dataset.sel); resumo(); };
    resumo();
  };
  $('[data-busca]').oninput = (e) => { busca = e.target.value.trim().toLocaleLowerCase('pt-BR'); desenhar(); };
  desenhar();

  /* Campanhas */
  const desenharCampanhas = () => {
    const alvo = $('[data-campanhas]');
    if (!d.campanhas.length) { alvo.innerHTML = `<div class="card-body">${empty({ icone: 'megaphone', titulo: 'Nenhuma campanha ainda', texto: 'Selecione os contatos e envie para criar a primeira.' })}</div>`; return; }
    alvo.innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>Campanha</th><th>Situação</th><th>Enviados</th><th>Entregues</th><th>Lidos</th><th>Respostas</th><th>Falhas</th><th></th></tr></thead><tbody>${d.campanhas.map((c) =>
      `<tr><td class="cell-first"><b>${esc(c.modelo)}</b><br><small class="muted">${esc(dataHora(c.criado_em))}${c.agendar_para ? ' · agendada ' + esc(dataHora(c.agendar_para)) : ''}</small></td>` +
      `<td>${selo(CAMPANHA, c.situacao)}${c.pendentes ? `<br><small class="muted">${num(c.pendentes)} na fila</small>` : ''}</td>` +
      `<td>${num(c.enviados)}</td><td>${num(c.entregues)}</td><td>${num(c.lidos)}</td><td>${num(c.respostas)}</td><td>${c.falhas ? badge(num(c.falhas), 'danger') : '0'}</td>` +
      `<td class="recup-selos">${c.situacao === 'enviando' ? `<button type="button" class="btn btn--ghost btn--sm" data-pausar="${c.id}">Pausar</button>` : ''}` +
      `${c.situacao === 'pausada' && d.liberado ? `<button type="button" class="btn btn--secondary btn--sm" data-retomar="${c.id}">Retomar</button>` : ''}` +
      `${['agendada', 'pausada', 'enviando'].includes(c.situacao) && c.pendentes ? `<button type="button" class="btn btn--ghost btn--sm" data-cancelar="${c.id}">Cancelar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    const acao = (sel, fn, conf) => { for (const b of box.querySelectorAll(sel)) b.onclick = () => carregando(b, async () => { try { if (conf && !(await confirmar(conf))) return; await fn(b.dataset[Object.keys(b.dataset)[0]]); ctx.recarregar(); } catch (e) { ctx.falha(e); } }); };
    acao('[data-pausar]', (id) => chamar(ctx, 'pausar', { campanha: id }));
    acao('[data-retomar]', (id) => chamar(ctx, 'retomar', { campanha: id }));
    acao('[data-cancelar]', (id) => chamar(ctx, 'cancelar', { campanha: id }), { titulo: 'Cancelar os envios restantes?', texto: 'Quem ainda não recebeu não vai receber. Quem já recebeu não é afetado.', ok: 'Cancelar envios', perigo: true });
  };
  desenharCampanhas();

  /* Teste, descadastro, config */
  const click = (sel, fn) => { const b = $(sel); if (b) b.onclick = () => carregando(b, async () => { try { await fn(); } catch (e) { ctx.falha(e); } }); };
  click('[data-teste]', async () => {
    const cfg = lerConfig();
    if (!cfg) return ctx.aviso('Escolha um modelo aprovado.', 'warning');
    const telefone = $('[data-tel-teste]').value.trim();
    if (!telefone) return ctx.aviso('Informe o seu celular com DDD para o teste.', 'warning');
    ctx.aviso((await chamar(ctx, 'teste', { ...cfg, telefone })).mensagem, 'success');
  });
  $('[data-sair]').onsubmit = async (e) => {
    e.preventDefault();
    const telefone = e.target.telefone.value.trim();
    if (!(await confirmar({ titulo: 'Descadastrar este número?', texto: `${telefone} não recebe mais campanhas por aqui. Não dá para desfazer pelo painel.`, ok: 'Descadastrar' }))) return;
    carregando(e.submitter, async () => { try { ctx.aviso((await chamar(ctx, 'descadastrar', { telefone })).mensagem); ctx.recarregar(); } catch (err) { ctx.falha(err); } });
  };
  const formConfig = $('[data-config]');
  if (formConfig) formConfig.onsubmit = (e) => { e.preventDefault(); carregando(e.submitter, async () => { try { ctx.aviso((await chamar(ctx, 'config', { preco_centavos: Number(formConfig.preco_centavos.value), limite_dia: Number(formConfig.limite_dia.value) })).mensagem, 'success'); ctx.recarregar(); } catch (err) { ctx.falha(err); } }); };

  /* Envio / agendamento */
  const montarFila = () => [...marcados].filter((t) => { const c = contatos.get(t); return c && !c.motivos.length; });
  const progresso = $('[data-progresso]');
  const mostrar = (conta, total, fim = '') => {
    const feitos = (conta.aceito || 0) + (conta.falhou || 0);
    progresso.hidden = false;
    progresso.innerHTML = `<b>${num(feitos)} de ${num(total)}</b> · ${num(conta.aceito || 0)} aceito(s) pela Meta` + (conta.falhou ? ` · ${num(conta.falhou)} com falha` : '') + (fim ? `<br>${esc(fim)}` : '<br><small class="muted">Acompanhe as entregas em “Campanhas”. Não feche esta tela.</small>');
  };

  async function criarCampanha() {
    const cfg = lerConfig();
    if (!cfg) { ctx.aviso('Escolha um modelo aprovado.', 'warning'); return null; }
    const telefones = montarFila();
    if (!telefones.length) { ctx.aviso('Selecione ao menos um contato.', 'warning'); return null; }
    const r = await chamar(ctx, 'criar', { ...cfg, telefones });
    return { campanha: r.campanha, fila: r.fila, total: r.fila.enfileirados };
  }

  $('[data-enviar]').onclick = async () => {
    if (enviando) return;
    const cfg = lerConfig(); const fila = montarFila();
    if (!cfg || !fila.length) return;
    if (!(await confirmar({ titulo: `Enviar para ${num(fila.length)} número(s)?`, texto: `Modelo “${cfg.modelo}”. As mensagens saem pela API oficial do WhatsApp e não dá para cancelar depois de aceitas. ${d.config.preco_centavos ? 'Custo estimado ' + brl(fila.length * d.config.preco_centavos) + '.' : ''}`, ok: 'Enviar agora' }))) return;
    enviando = true; resumo();
    for (const c of form.elements) c.disabled = true;
    let conta = { aceito: 0, falhou: 0 };
    let fim = 'Envio concluído.';
    try {
      const criada = await criarCampanha();
      if (!criada) { enviando = false; for (const c of form.elements) c.disabled = false; return; }
      const total = criada.total;
      mostrar(conta, total);
      if (!total) fim = 'Ninguém novo para enviar (todos já estavam na fila ou inelegíveis).';
      let restantes = total;
      while (restantes > 0) {
        const r = await chamar(ctx, 'enviar', { campanha: criada.campanha });
        conta = { aceito: conta.aceito + (r.conta.aceito || 0), falhou: conta.falhou + (r.conta.falhou || 0) };
        restantes = r.restantes;
        mostrar(conta, total);
        if (r.parou === 'limite_dia') { fim = 'Limite de 24 horas atingido. Continue a campanha amanhã em “Campanhas”.'; break; }
        if (r.parou === 'pausada' || r.parou === 'cancelada') { fim = 'Campanha ' + (r.parou === 'pausada' ? 'pausada' : 'cancelada') + '.'; break; }
        if (r.parou === 'fim') break;
      }
    } catch (e) { fim = `${e.message} Parte pode ter sido enviada: confira em “Campanhas”. Ninguém recebe duas vezes.`; }
    enviando = false;
    if (!ctx.ativo()) return;
    mostrar(conta, conta.aceito + conta.falhou, fim);
    ctx.aviso(`${num(conta.aceito)} mensagem(ns) aceita(s) pela Meta.`, conta.aceito ? 'success' : 'info');
    progresso.insertAdjacentHTML('beforeend', '<div class="row mt-2"><button type="button" class="btn btn--secondary btn--sm" data-atualizar>Atualizar</button></div>');
    $('[data-atualizar]').onclick = () => ctx.recarregar();
  };

  $('[data-agendar]').onclick = async () => {
    const cfg = lerConfig(); const fila = montarFila();
    if (!cfg || !fila.length) return;
    const p = painelLateral({ titulo: `Agendar para ${num(fila.length)} número(s)`, modal: true, largura: 'sm', corpo: '<form class="form" data-form-ag>' +
      campo('Enviar em', `<input type="datetime-local" name="quando" required>`, 'A loja dispara os lotes automaticamente a partir desse horário (respeitando o limite de 24 h).') +
      `<p class="field-help">${d.config.preco_centavos ? 'Custo estimado ' + brl(fila.length * d.config.preco_centavos) + '.' : ''} A campanha fica em “Campanhas” e pode ser pausada ou cancelada.</p>` +
      '<div class="modal-actions"><button class="btn btn--primary">Agendar</button></div></form>' });
    p.el.querySelector('[data-form-ag]').onsubmit = (e) => { e.preventDefault(); carregando(e.submitter, async () => {
      try {
        const criada = await criarCampanha();
        if (!criada) return;
        await chamar(ctx, 'agendar', { campanha: criada.campanha, quando: new Date(e.target.quando.value).toISOString() });
        p.fechar(true); ctx.aviso('Campanha agendada.', 'success'); ctx.recarregar();
      } catch (err) { ctx.falha(err); }
    }); };
  };
}

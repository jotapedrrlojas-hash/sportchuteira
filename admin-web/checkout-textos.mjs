// Configuração editável do checkout (parte `checkout` de sc_home). Campo vazio = texto/visual padrão de hoje.
// Compartilhado pelo painel (admin-web/checkout-config.js) e pelo servidor (vitrine-data.mjs, loja-checkout.mjs).
// Nada aqui toca cobrança, credenciais, webhooks ou rastreio: só textos e aparência.

const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*){0,3}$/;
const imageKey = (v) => { const s = str(v, 200); return KEY.test(s) && !s.includes('..') ? s : ''; };
const HEX = /^#[0-9a-f]{6}$/;
export const corValida = (v) => HEX.test(String(v ?? '').trim().toLowerCase());

/**
 * Textos editáveis: chave → [rótulo, limite, padrão de hoje, textarea?].
 * O padrão é exatamente o texto que o checkout já mostra; sem publicação, nada muda.
 */
export const CAMPOS_TEXTO = {
  // Finalização
  final_titulo: ['Título da página', 40, 'Finalizar compra'],
  bloco_dados: ['Bloco "Seus dados"', 40, 'Seus dados'],
  bloco_endereco: ['Bloco "Endereço de entrega"', 40, 'Endereço de entrega'],
  bloco_entrega: ['Bloco "Entrega"', 40, 'Entrega'],
  bloco_pagamento: ['Bloco "Pagamento"', 40, 'Pagamento'],
  botao_pix: ['Botão finalizar (Pix)', 40, 'Gerar Pix e finalizar'],
  botao_cartao: ['Botão finalizar (cartão)', 40, 'Continuar com cartão'],
  // Pix e cartão
  pix_opcao_texto: ['Texto da opção Pix', 160, 'O QR Code aparece na próxima tela. O pedido é confirmado assim que o banco aprovar o pagamento.', true],
  cartao_opcao_titulo: ['Título da opção cartão', 40, 'Cartão de crédito'],
  pix_pagina_titulo: ['Título da tela do Pix', 40, 'Pague com Pix'],
  pix_copiar: ['Botão "Copiar código Pix"', 40, 'Copiar código Pix'],
  pix_instrucao: ['Aviso na tela do Pix', 120, 'Esta página se atualiza sozinha.', true],
  // Pós-compra
  sucesso_titulo: ['Título do pagamento aprovado', 48, 'Pagamento confirmado'],
  sucesso_texto: ['Mensagem de obrigado (Pix)', 160, 'Recebemos seu Pix. Agora separamos e enviamos seu pedido.', true],
  pendente_titulo: ['Título do pagamento em processamento', 48, 'Pagamento em processamento'],
};

export const ESTILOS_BOTAO = [['solido', 'Sólido (padrão)'], ['contorno', 'Contorno'], ['arredondado', 'Arredondado']];
/** Blocos/campos realmente opcionais que podem ser desligados (ligados por padrão). */
export const OPCIONAIS = [['cupom', 'Campo de cupom'], ['lembrete', 'Lembrete de carrinho'], ['prova_social', 'Prova social (fotos de clientes)'], ['complemento', 'Campo "Complemento"']];
export const RESUMO_POSICOES = [['lado', 'Ao lado do formulário (padrão)'], ['fim', 'No fim da página']];
/** Formato da finalização: página única de hoje, ou compacto em 3 etapas (Dados → Entrega → Pagamento). */
export const LAYOUTS = [['atual', 'Atual (página única)'], ['compacto', 'Compacto em 3 etapas']];
/** Banner exclusivo do checkout (abaixo do cabeçalho, acima das etapas). Só aparece ligado e com imagem. */
export const bannerOn = (cfg) => Boolean(cfg && cfg.banner_on && cfg.banner_img);
/** Modo compacto em 3 etapas ligado? */
export const compacto = (cfg) => cfg?.layout === 'compacto';

/** Texto configurado ou o padrão de hoje. */
export const txt = (cfg, k) => (cfg && typeof cfg[k] === 'string' && cfg[k]) || CAMPOS_TEXTO[k][2];
/** Bloco opcional ligado? (só desligado quando salvo explicitamente como false). */
export const opcionalOn = (cfg, k) => (cfg ? cfg[k] !== false : true);

/**
 * Valida/limita o que veio do painel. Devolve só o que for válido e diferente do padrão — a loja nunca confia no rascunho cru.
 */
export function limparCheckout(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, [, max, padrao]] of Object.entries(CAMPOS_TEXTO)) {
    const s = str(raw[k], max);
    if (s && s !== padrao) out[k] = s;
  }
  const logo = imageKey(raw.logo); if (logo) out.logo = logo;
  if (corValida(raw.cor_principal)) out.cor_principal = String(raw.cor_principal).trim().toLowerCase();
  if (ESTILOS_BOTAO.some(([v]) => v === raw.estilo_botao) && raw.estilo_botao !== 'solido') out.estilo_botao = raw.estilo_botao;
  if (raw.cabecalho_compacto === true) out.cabecalho_compacto = true;
  if (RESUMO_POSICOES.some(([v]) => v === raw.resumo_posicao) && raw.resumo_posicao !== 'lado') out.resumo_posicao = raw.resumo_posicao;
  if (raw.total_fixo_mobile === true) out.total_fixo_mobile = true;
  if (LAYOUTS.some(([v]) => v === raw.layout) && raw.layout !== 'atual') out.layout = raw.layout;
  // Banner do checkout: só guarda a imagem/alt quando há imagem válida; banner_on só quando ligado e com imagem.
  const bimg = imageKey(raw.banner_img); if (bimg) out.banner_img = bimg;
  if (bimg && raw.banner_on === true) out.banner_on = true;
  const balt = str(raw.banner_alt, 120); if (bimg && balt) out.banner_alt = balt;
  for (const [k] of OPCIONAIS) if (raw[k] === false) out[k] = false;
  return out;
}

/** Tem alguma mudança visual? (decide se a folha de tema é carregada e se há bodyClass). */
export function temVisual(cfg) {
  return Boolean(cfg && (cfg.cor_principal || cfg.estilo_botao || cfg.cabecalho_compacto || cfg.resumo_posicao || cfg.total_fixo_mobile || cfg.logo || cfg.layout === 'compacto' || cfg.banner_img));
}

/** Classes aplicadas ao <body> das telas de checkout conforme a configuração visual. */
export function checkoutBodyClass(cfg, base = '') {
  const c = [base];
  if (cfg?.cabecalho_compacto) c.push('checkout-compact');
  if (cfg?.resumo_posicao === 'fim') c.push('checkout-resumo-fim');
  if (cfg?.total_fixo_mobile) c.push('checkout-total-fixo');
  if (cfg?.estilo_botao === 'contorno') c.push('checkout-btn-contorno');
  if (cfg?.estilo_botao === 'arredondado') c.push('checkout-btn-arredondado');
  if (cfg?.layout === 'compacto') c.push('checkout-etapas');
  return c.filter(Boolean).join(' ');
}

/**
 * CSS servido (/assets/checkout-tema.css) montado a partir da configuração publicada (ou do rascunho, na prévia).
 * Escopo só nas telas de checkout; sem configuração devolve string vazia (tudo segue do store.css). Sem estilo inline (CSP).
 */
export function checkoutThemeCss(cfg) {
  if (!temVisual(cfg)) return '';
  const r = [];
  if (corValida(cfg.cor_principal)) r.push(`.checkout-page{--blue:${cfg.cor_principal};--blue-2:${cfg.cor_principal}}`);
  if (cfg.estilo_botao === 'contorno') r.push('.checkout-btn-contorno .checkout-page .button--primary{background:transparent;color:var(--blue);border-color:var(--blue);box-shadow:none}.checkout-btn-contorno .checkout-page .button--primary:hover{background:var(--blue);color:#fff}');
  if (cfg.estilo_botao === 'arredondado') r.push('.checkout-btn-arredondado .checkout-page .button{border-radius:999px}');
  if (cfg.cabecalho_compacto) r.push('.checkout-compact .site-head--minimal .secure-flag{display:none}.checkout-compact .site-head--minimal .head{padding-top:8px;padding-bottom:8px}');
  if (cfg.resumo_posicao === 'fim') r.push('.checkout-resumo-fim .checkout-grid--finalizar{display:block}.checkout-resumo-fim .checkout-grid--finalizar .checkout-summary{margin-top:24px}');
  if (cfg.total_fixo_mobile) r.push('@media(max-width:720px){.checkout-total-fixo .checkout-form .pay-total{position:sticky;bottom:0;background:#fff;margin:0 -16px;padding:12px 16px;box-shadow:0 -8px 20px -16px rgb(0 0 0 / 50%);z-index:3}}');
  return r.join('');
}

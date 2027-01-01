/**
 * Página institucional /sobre: hero de largura total com foto real (da biblioteca de imagens da loja),
 * escurecida por gradiente preto → azul-marinho, e uma seção inferior compacta com Entrega e rastreio,
 * Trocas e devoluções e Atendimento — tudo com os dados e links reais da operação (store-config).
 * O conteúdo editável (título, subtítulo, texto, imagens e botões) vem de `about_page` (Painel → Página Sobre nós).
 */
import { esc, icon, displayTitle } from './store-markup.mjs';
import { imagePath, IMAGE_WIDTHS } from './imagens.mjs';
import { site, whatsappLink } from './store-config.mjs';
import { textosSobre, resumoHome, sobreBtn1Href, sobreBtn2Href } from '../admin-web/sobre-textos.mjs';

const link = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;

/** Foto do hero: desktop sempre; se houver versão de celular, troca abaixo de 700px (art direction, sem cortar o conteúdo). */
const HERO_WIDTHS = IMAGE_WIDTHS.filter((w) => w >= 480); // larguras reais geradas (até 1000 px) — nada de tamanhos inexistentes
const HERO_MAX = HERO_WIDTHS[HERO_WIDTHS.length - 1];
function fotoSobre(about, base, { className, sizes = '100vw', attrs }) {
  if (!base || !about.image_desktop) return '';
  const srcset = (key) => HERO_WIDTHS.map((w) => `${imagePath(key, w)} ${w}w`).join(', ');
  const mobile = about.image_mobile || '';
  return `<picture class="${className}">` +
    (mobile ? `<source media="(max-width: 699px)" srcset="${esc(srcset(mobile))}" sizes="100vw">` : '') +
    `<img src="${esc(imagePath(about.image_desktop, HERO_MAX))}" srcset="${esc(srcset(about.image_desktop))}" sizes="${esc(sizes)}" alt="" ${attrs} decoding="async"></picture>`;
}
const heroPicture = (about, base) => fotoSobre(about, base, { className: 'about-hero-photo', attrs: 'fetchpriority="high"' });

/** Destino real do botão "Fale com nossa equipe": o que o painel escolheu (interno) ou o atendimento da loja (WhatsApp/contato). */
function btn2Target(about) {
  return sobreBtn2Href(about) || whatsappLink() || '/contato';
}

/** Blocos da seção inferior, montados só com os dados e links reais da loja (nada inventado). */
function blocosInferiores() {
  const atendimento = [
    site.whatsapp ? `<p>${link(whatsappLink(), 'Falar no WhatsApp')}.</p>` : '',
    site.company.email ? `<p>${link('mailto:' + site.company.email, site.company.email)}</p>` : '',
    `<p>${esc(site.support.hours)}.</p>`,
    `<p>${link('/contato', 'Central de atendimento')} ${icon('arrow', 16)}</p>`,
  ].filter(Boolean).join('');
  return [
    ['truck', 'Entrega e rastreio',
      `<p>Prazo estimado de <strong>${esc(site.deliveryEstimate)}</strong> após a confirmação do pagamento.</p>` +
      `<p>${link('/rastrear-pedido', 'Acompanhe seu pedido')} · ${link('/entrega', 'Entrega e envio')}</p>`],
    ['swap', 'Trocas e devoluções',
      '<p>7 dias para arrependimento e troca de numeração conforme a disponibilidade, sempre preservando o Código de Defesa do Consumidor.</p>' +
      `<p>${link('/trocas-e-devolucoes', 'Trocas e devoluções')} · ${link('/reembolso', 'Reembolso')}</p>`],
    ['chat', 'Atendimento', atendimento],
  ].map(([ic, titulo, corpo]) =>
    `<article class="about-info-card"><span class="about-info-ic" aria-hidden="true">${icon(ic, 22)}</span>` +
    `<h2>${esc(titulo)}</h2>${corpo}</article>`).join('');
}

/**
 * Corpo completo da /sobre. `about` = settings.about_page (já validado por limparSobre); `base` = origem das imagens.
 */
export function sobrePage(about = {}, base = null, { preview = false } = {}) {
  const t = textosSobre(about);
  const photo = heroPicture(about, base);
  const btn1Href = sobreBtn1Href(about);
  const btn2 = btn2Target(about);
  return (preview ? '<p class="preview-flag">Pré-visualização do rascunho · não publicado</p>' : '') +
    `<section class="about-hero${photo ? ' has-photo' : ''}">` +
    photo +
    '<div class="about-hero-shade" aria-hidden="true"></div>' +
    '<div class="wrap about-hero-inner">' +
    '<nav class="crumb crumb--light" aria-label="Você está em"><a href="/">Início</a><span>/</span><span>Sobre nós</span></nav>' +
    '<p class="kicker">Sobre nós</p>' +
    `<h1 class="about-hero-title">${esc(t.title)}</h1>` +
    `<p class="about-hero-sub">${esc(t.subtitle)}</p>` +
    `<p class="about-hero-text">${esc(t.text)}</p>` +
    '<div class="about-hero-actions">' +
    `<a class="button button--primary button--lg" href="${esc(btn1Href)}">${esc(t.btn1_label)} ${icon('arrow')}</a>` +
    `<a class="button button--outline-light button--lg" href="${esc(btn2)}"${/^https?:/.test(btn2) ? ' rel="noopener"' : ''}>${esc(t.btn2_label)}</a>` +
    '</div></div></section>' +
    `<section class="wrap block about-info"><div class="about-info-grid">${blocosInferiores()}</div></section>`;
}

/**
 * Seção "Nossa história" da página inicial: foto, título e resumo sincronizados com a página Sobre nós publicada.
 * `secao` = textos próprios escritos no painel para a home (vazio = acompanha a Sobre). Foto só carrega perto da tela.
 */
export function sobreResumo(about = {}, base = null, secao = {}) {
  const t = resumoHome(about, secao);
  const photo = fotoSobre(about, base, { className: 'about-story-photo', sizes: '(min-width: 900px) 56vw, 100vw', attrs: 'loading="lazy"' });
  return `<section class="about-story${photo ? ' has-photo' : ''}" aria-labelledby="historia-title">${photo}` +
    '<div class="about-story-copy">' +
    `<p class="kicker">${esc(t.kicker)}</p>` +
    `<h2 id="historia-title" class="display">${displayTitle(t.title)}</h2>` +
    (t.lede ? `<p class="about-story-lede">${esc(t.lede)}</p>` : '') +
    `<p class="about-story-text">${esc(t.text)}</p>` +
    `<a class="button button--primary button--lg" href="/sobre">Conheça nossa história ${icon('arrow')}</a>` +
    '</div></section>';
}

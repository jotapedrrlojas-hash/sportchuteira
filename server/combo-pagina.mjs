/**
 * Página de produto que vende em combo com uma chuteira (hoje só o Expositor magnético com LED).
 *
 * Nestas páginas não há numeração nem "Leve mais, pague menos": o cliente escolhe, se quiser, uma chuteira e a
 * numeração dela, e os dois itens entram juntos no carrinho. O desconto é sempre o das regras de
 * "Brindes e descontos" (sports.campaign_benefits), calculado pelo banco; aqui nada é inventado.
 */
import { rateLimit } from 'express-rate-limit';
import { parseCatalogQuery, pageSize, slugPattern } from './catalog-data.mjs';
import { esc, icon, imageFor } from './store-markup.mjs';

/** Produtos com esta página (identificador do endereço /produto/...). */
const COMBO_PAGES = new Set(['campo-expositor-magnetico-com-led-para-chuteiras-e-tenis-branco-branco']);
export const isComboPage = (slug) => COMBO_PAGES.has(slug);

/** Opção do próprio produto que vai para o carrinho: "Único" quando existir; senão, a primeira com estoque. */
const single = (list, size) => list.find((v) => /^[uú]nic/i.test(size(v))) ?? list[0] ?? null;
export const comboOwnVariant = (variants) => single(variants.filter((v) => v.available), (v) => v.size);

/** Bloco "Monte seu combo" do formulário de compra (ui.js abre a janela e preenche a escolha). */
export const comboPicker = (slug) =>
  `<section class="combo-pick" data-combo-pick data-com="${esc(slug)}" aria-labelledby="combo-title"><h2 id="combo-title">Monte seu combo</h2>` +
  '<p data-combo-intro>Escolha uma chuteira para levar junto. O desconto do combo entra sozinho no carrinho.</p>' +
  '<div data-combo-chosen hidden></div>' +
  `<button type="button" class="button button--primary button--lg" data-combo-open>${icon('plus', 18)} <span>Escolher chuteira</span></button>` +
  '<noscript><p><a href="/catalogo?departamento=chuteiras">Ver as chuteiras</a></p></noscript></section>';

export const comboDialog = () =>
  '<dialog class="combo-dialog" data-combo-dialog aria-labelledby="combo-dialog-title"><div class="combo-dialog-head"><h2 id="combo-dialog-title">Escolha a chuteira</h2>' +
  `<button type="button" class="icon-btn" data-combo-close aria-label="Fechar">${icon('close', 22)}</button>` +
  '<input type="search" data-combo-q maxlength="100" placeholder="Buscar por modelo, marca ou cor" aria-label="Buscar chuteira" autocomplete="off"></div>' +
  '<div class="combo-list" data-combo-list></div><p class="combo-status" data-combo-status role="status"></p>' +
  '<button type="button" class="button button--ghost" data-combo-more hidden>Ver mais chuteiras</button></dialog>';

/** Rotas de consulta da janela. Só leitura, sem dados pessoais. */
export function registerComboRoutes(router, { db, repo, merch, base }) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: 'draft-8', legacyHeaders: false });
  const offers = async (slug) => (await db.query(
    `SELECT sku, size_label, color_label, unit_price_cents FROM sports.checkout_catalog
      WHERE slug = $1 AND (unlimited_stock OR available_quantity > 0) ORDER BY length(size_label), size_label, color_label`, [slug])).rows;

  router.get('/combo/chuteiras', limiter, async (q, r, next) => {
    try {
      const filters = { ...parseCatalogQuery({ q: q.query.q, pagina: q.query.pagina, departamento: 'chuteiras', disponivel: '1' }), ungrouped: true };
      const data = await repo.list(filters);
      r.set('Cache-Control', 'public, max-age=60').json({
        mais: filters.page * pageSize < data.total,
        itens: data.products.filter((p) => !isComboPage(p.slug)).map((p) => ({ slug: p.slug, nome: p.product_name, cor: p.color_label ?? '', preco: p.price,
          foto: imageFor(p.storage_key ? { storage_key: p.storage_key, alt_text: '' } : null, base, { sizes: '160px' }) })),
      });
    } catch (error) { next(error); }
  });

  // Numerações da chuteira e quanto ficam os dois juntos, com as mesmas regras do carrinho.
  router.get('/combo/chuteira/:slug', limiter, async (q, r, next) => {
    try {
      const own = String(q.query.com ?? ''), { slug } = q.params;
      if (!isComboPage(own) || isComboPage(slug) || slug.length > 100 || !slugPattern.test(slug)) return r.status(404).json({ erro: 'nao-encontrado' });
      const [mine, shoe] = await Promise.all([offers(own).then((l) => single(l, (v) => v.size_label)), offers(slug)]);
      if (!mine || !shoe.length) return r.status(404).json({ erro: 'sem-estoque' });
      const totals = new Map();
      for (const v of shoe) {
        if (totals.has(v.unit_price_cents)) continue;
        const sum = mine.unit_price_cents + v.unit_price_cents;
        const b = await merch.cartBenefits(new Map([[mine.sku, 1], [v.sku, 1]]));
        totals.set(v.unit_price_cents, { separado: sum, total: sum - (b.discount_cents ?? 0) });
      }
      const colors = new Set(shoe.map((v) => v.color_label)).size > 1;
      r.set('Cache-Control', 'no-store').json({ tamanhos: shoe.map((v) => ({ valor: v.size_label + '|' + v.color_label, numero: v.size_label,
        cor: colors ? v.color_label : '', ...totals.get(v.unit_price_cents) })) });
    } catch (error) { next(error); }
  });
}

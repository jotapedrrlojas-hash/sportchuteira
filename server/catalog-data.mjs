const pageSize = 12;
const maxPage = 100;
const sortOrders = new Map([
  ['menor-preco', 'price ASC, slug'],
  ['maior-preco', 'price DESC, slug'],
  ['recentes', 'published_at DESC, slug'],
  ['mais-vendidos', 'sold DESC, published_at DESC, slug'],
  ['relevancia', 'rank DESC, published_at DESC, slug'],
  // Migração 017: média de avaliações aprovadas (produtos sem avaliação vão para o fim).
  ['melhor-avaliados', 'rating_avg DESC NULLS LAST, rating_count DESC, sold DESC, slug'],
]);
/**
 * Cores básicas para o filtro "Cor". O cadastro guarda a cor por extenso ("Azul, verde-lima e rosa");
 * o filtro procura o radical da cor no texto, então só aparece a cor que existe em algum produto.
 */
export const COLOR_FILTERS = [
  ['preta', 'Preta', 'pret'], ['branca', 'Branca', 'branc'], ['azul', 'Azul', 'azul'], ['vermelha', 'Vermelha', 'vermelh'],
  ['rosa', 'Rosa', 'rosa'], ['verde', 'Verde', 'verde'], ['amarela', 'Amarela', 'amarel'], ['laranja', 'Laranja', 'laranj'],
  ['cinza', 'Cinza', 'cinz'], ['dourada', 'Dourada', 'dourad'], ['prata', 'Prata', 'prat'], ['roxa', 'Roxa', 'rox'],
  ['bege', 'Bege', 'bege'], ['coral', 'Coral', 'coral'], ['turquesa', 'Turquesa', 'turquesa'], ['lilas', 'Lilás', 'lil'],
];
const colorStem = (key) => COLOR_FILTERS.find(([k]) => k === key)?.[2] ?? '';
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const cleaned = (s, max) => typeof s === 'string' ? s.trim().slice(0, max) : '';
const slugged = (s) => {
  const value = cleaned(s, 100);
  return slugPattern.test(value) ? value : '';
};
const cents = (s) => {
  const value = cleaned(s, 20);
  if (!/^[0-9]{1,7}(?:[.,][0-9]{1,2})?$/.test(value)) return null;
  const [whole, decimal = ''] = value.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
};
export function parseCatalogQuery(query = {}) {
  const order = cleaned(query.ordem, 20);
  const page = /^[0-9]{1,3}$/.test(cleaned(query.pagina, 4)) ? Number(query.pagina) : 1;
  return {
    q: cleaned(query.q, 100), category: slugged(query.categoria),
    brand: slugged(query.marca), size: cleaned(query.numero, 20),
    pitch: cleaned(query.campo, 60), color: colorStem(cleaned(query.cor, 20)) ? cleaned(query.cor, 20) : '',
    min: cents(query.min), max: cents(query.max),
    available: query.disponivel === '1', sale: query.promocao === '1',
    // Migração 020: departamento (chuteiras, bolas…) e coleção manual (premium, pronta-entrega).
    department: slugged(query.departamento), collection: slugged(query.colecao),
    soldOnly: query.vendidos === '1', newest: query.novidades === '1',
    // Migração 025: todas as cores de um modelo (sem agrupar).
    model: cleaned(query.modelo, 160) && slugPattern.test(cleaned(query.modelo, 160)) ? cleaned(query.modelo, 160) : '',
    order: sortOrders.has(order) ? order : 'relevancia',
    page: Math.max(1, Math.min(page, maxPage)),
  };
}

/**
 * Extras do card: até 5 fotos (galeria no passar do mouse) e as numerações com estoque.
 * Fotos e tamanhos vêm das mesmas views públicas do catálogo.
 */
const CARD_EXTRAS = (t) => `(SELECT coalesce(json_agg(g.storage_key ORDER BY g.position), '[]'::json) FROM (
    SELECT storage_key, position FROM sports.catalog_images gi WHERE gi.product_id = ${t}.product_id ORDER BY position LIMIT 5) g) AS gallery,
  (SELECT coalesce(json_agg(z.size_label ORDER BY length(z.size_label), z.size_label), '[]'::json) FROM (
    SELECT DISTINCT size_label FROM sports.catalog_items zi WHERE zi.product_id = ${t}.product_id AND zi.available) z) AS sizes`;

/** Cores do mesmo modelo (migração 025): sem a migração, a loja funciona como antes (um card por cor). */
const MODEL_COLORS = (t) => `(SELECT count(*)::int FROM sports.catalog_models ma JOIN sports.catalog_models mb ON mb.model_key = ma.model_key
    WHERE ma.product_id = ${t}.product_id) AS model_colors`;

export function catalogRepository(db) {
  // Sem a migração, confere de novo a cada minuto. Consultas simultâneas esperam a mesma conferência.
  let modelsOk = false, modelsAt = 0, checking = null;
  const models = async () => {
    if (modelsOk) return true;
    if (!checking && Date.now() - modelsAt > 60_000) {
      modelsAt = Date.now();
      checking = db.query("SELECT to_regclass('sports.catalog_models') IS NOT NULL AS ok")
        .then((r) => { modelsOk = Boolean(r.rows[0]?.ok); }, () => { modelsOk = false; })
        .finally(() => { checking = null; });
    }
    if (checking) await checking;
    return modelsOk;
  };
  return {
    /**
     * Listagem. Com a migração 025 mostra um card por modelo: a cor que melhor atende à ordenação e aos filtros
     * (com o filtro "Cor: azul", aparece a versão azul). `ungrouped` (mapa do site) e `model` listam todas as cores.
     */
    async list(filters) {
      const hasModels = await models();
      const collapse = hasModels && !filters.model && !filters.ungrouped;
      // `limit` e `slugs` só vêm do servidor (fileiras da home e páginas dos craques), nunca do endereço.
      const perPage = filters.limit ?? pageSize;
      const args = [filters.q, filters.category, filters.brand, filters.size, filters.pitch,
        filters.min, filters.max, filters.available, filters.sale, perPage, (filters.page - 1) * perPage];
      // Filtros da migração 020 entram só quando usados (o SQL base funciona sem ela).
      const extra = [];
      if (filters.department) { args.push(filters.department); extra.push(`AND category_slug IN (SELECT slug FROM sports.categories WHERE department = $${args.length})`); }
      if (filters.collection) { args.push(filters.collection); extra.push(`AND product_id IN (SELECT product_id FROM sports.public_collection_products WHERE collection_slug = $${args.length})`); }
      if (filters.color) { args.push(colorStem(filters.color)); extra.push(`AND position($${args.length} in lower(coalesce(color_label, ''))) > 0`); }
      if (filters.model && hasModels) { args.push(filters.model); extra.push(`AND product_id IN (SELECT product_id FROM sports.catalog_models WHERE model_key = $${args.length})`); }
      if (filters.slugs) { args.push(filters.slugs); extra.push(`AND slug = ANY($${args.length}::text[])`); }
      const slugsArg = args.length;
      const modelJoin = hasModels ? 'LEFT JOIN (SELECT product_id AS model_product, model_key FROM sports.catalog_models) cm ON cm.model_product = catalog_items.product_id' : '';
      const modelCol = hasModels ? `, coalesce(cm.model_key, 'produto-' || catalog_items.slug)` : '';
      // Ordenação por avaliação: junta a média só quando pedida (a view é da migração 017).
      const rated = filters.order === 'melhor-avaliados';
      const ratingJoin = rated ? 'LEFT JOIN LATERAL (SELECT avg(r.rating) AS rating_avg, count(*) AS rating_count FROM sports.public_reviews r WHERE r.slug = m0.slug) rv ON true' : '';
      // Novidades: os 24 modelos publicados mais recentemente.
      if (filters.newest) extra.push('AND published_at >= (SELECT min(published_at) FROM (SELECT published_at FROM sports.catalog_items GROUP BY product_id, published_at ORDER BY published_at DESC LIMIT 24) n)');
      const having = filters.soldOnly ? 'HAVING sum(units_sold) > 0' : '';
      // Lista escolhida no painel: sem busca nem outra ordenação, vale a ordem do painel.
      const ordering = filters.slugs && !filters.q && filters.order === 'relevancia' ? `array_position($${slugsArg}::text[], slug)`
        : sortOrders.get(filters.order) ?? sortOrders.get('relevancia');
      const { rows } = await db.query(`
        WITH grouped AS (
          SELECT product_id, slug, product_name, category_name, brand_name, category_slug${modelCol ? modelCol + ' AS model_key' : ''},
            published_at, min(current_price_cents) AS price, min(price_cents) FILTER (WHERE sale_price_cents IS NOT NULL) AS list_price, bool_or(available) AS available,
            bool_or(sale_price_cents IS NOT NULL) AS has_sale, sum(units_sold) AS sold,
            CASE WHEN $1 <> '' AND position(lower($1) in lower(product_name)) = 1 THEN 2
                 WHEN $1 <> '' AND position(lower($1) in lower(product_name)) > 0 THEN 1 ELSE 0 END AS rank
          FROM sports.catalog_items ${modelJoin}
          WHERE ($1 = '' OR position(lower($1) in lower(concat_ws(' ',product_name,brand_name,category_name,pitch,description))) > 0)
            AND ($2 = '' OR category_slug = $2) AND ($3 = '' OR brand_slug = $3)
            AND ($4 = '' OR size_label = $4) AND ($5 = '' OR pitch = $5)
            AND ($6::int IS NULL OR current_price_cents >= $6)
            AND ($7::int IS NULL OR current_price_cents <= $7)
            AND (NOT $8::boolean OR available) AND (NOT $9::boolean OR sale_price_cents IS NOT NULL)
            ${extra.join(' ')}
          GROUP BY product_id, slug, product_name, category_name, brand_name, category_slug, published_at${modelCol}
          ${having}
        ), matches AS (
          ${collapse
            ? `SELECT * FROM (SELECT m0.*${rated ? ', rv.rating_avg, rv.rating_count' : ''}, row_number() OVER (PARTITION BY m0.model_key ORDER BY ${ordering}) AS model_rank
                 FROM grouped m0 ${ratingJoin}) mx WHERE model_rank = 1`
            : `SELECT m0.*${rated ? ', rv.rating_avg, rv.rating_count' : ''} FROM grouped m0 ${ratingJoin}`}
        ), page AS (
          SELECT * FROM matches ORDER BY ${ordering} LIMIT $10 OFFSET $11
        )
        SELECT (SELECT count(*)::int FROM matches) AS total,
        coalesce((SELECT json_agg(card ORDER BY ${ordering}) FROM (
          SELECT page.*, i.storage_key, i.alt_text, colors.color_count,
            CASE WHEN colors.color_count = 1 THEN colors.first_label END AS color_label, ${CARD_EXTRAS('page')}${hasModels ? ', ' + MODEL_COLORS('page') : ''}
          FROM page LEFT JOIN LATERAL (
            SELECT storage_key, alt_text FROM sports.catalog_images ci
            WHERE ci.product_id = page.product_id ORDER BY position LIMIT 1
          ) i ON true
          CROSS JOIN LATERAL (
            SELECT count(DISTINCT lower(nullif(btrim(ci.color_label), '')))::int AS color_count,
              min(nullif(btrim(ci.color_label), '')) AS first_label
            FROM sports.catalog_items ci WHERE ci.product_id = page.product_id
          ) colors
        ) card), '[]'::json) AS products`, args);
      return rows[0];
    },
    /** Cards de produtos escolhidos (seleção da loja), na ordem pedida. Só produtos publicados. */
    async cards(slugs, max = 24) {
      const list = [...new Set(slugs)].filter((s) => slugPattern.test(s)).slice(0, max);
      if (!list.length) return [];
      const hasModels = await models();
      const { rows } = await db.query(`
        SELECT m.*, i.storage_key, i.alt_text, colors.color_count,
          CASE WHEN colors.color_count = 1 THEN colors.first_label END AS color_label, ${CARD_EXTRAS('m')}${hasModels ? ', ' + MODEL_COLORS('m') + `, (SELECT mk.model_key FROM sports.catalog_models mk WHERE mk.product_id = m.product_id LIMIT 1) AS model_key` : ''}
        FROM (
          SELECT product_id, slug, product_name, category_name, brand_name, category_slug, published_at,
            min(current_price_cents) AS price, min(price_cents) FILTER (WHERE sale_price_cents IS NOT NULL) AS list_price,
            bool_or(available) AS available, bool_or(sale_price_cents IS NOT NULL) AS has_sale, sum(units_sold) AS sold
          FROM sports.catalog_items WHERE slug = ANY($1::text[])
          GROUP BY product_id, slug, product_name, category_name, brand_name, category_slug, published_at
        ) m LEFT JOIN LATERAL (
          SELECT storage_key, alt_text FROM sports.catalog_images ci WHERE ci.product_id = m.product_id ORDER BY position LIMIT 1
        ) i ON true
        CROSS JOIN LATERAL (
          SELECT count(DISTINCT lower(nullif(btrim(ci.color_label), '')))::int AS color_count, min(nullif(btrim(ci.color_label), '')) AS first_label
          FROM sports.catalog_items ci WHERE ci.product_id = m.product_id
        ) colors`, [list]);
      const bySlug = new Map(rows.map((r) => [r.slug, r]));
      return list.map((s) => bySlug.get(s)).filter(Boolean);
    },
    /** Opções de filtro. Com departamento (migração 020), só as do departamento (ex.: numerações de chuteira). */
    async facets(department = '', collection = '', slugs = null) {
      const args = [];
      const conds = [];
      if (department) { args.push(department); conds.push(`category_slug IN (SELECT slug FROM sports.categories WHERE department = $${args.length})`); }
      if (collection) { args.push(collection); conds.push(`product_id IN (SELECT product_id FROM sports.public_collection_products WHERE collection_slug = $${args.length})`); }
      if (slugs) { args.push(slugs); conds.push(`slug = ANY($${args.length}::text[])`); }
      const scope = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
      const and = scope ? scope + ' AND' : 'WHERE';
      const { rows } = await db.query(`
      SELECT
        coalesce((SELECT json_agg(f ORDER BY f.name) FROM (SELECT DISTINCT category_slug AS slug, category_name AS name FROM sports.catalog_items ${scope}) f), '[]'::json) AS categories,
        coalesce((SELECT json_agg(f ORDER BY f.name) FROM (SELECT DISTINCT brand_slug AS slug, brand_name AS name FROM sports.catalog_items ${and} brand_slug IS NOT NULL) f), '[]'::json) AS brands,
        coalesce((SELECT json_agg(f.size_label ORDER BY length(f.size_label), f.size_label) FROM (SELECT DISTINCT size_label FROM sports.catalog_items ${scope}) f), '[]'::json) AS sizes,
        coalesce((SELECT json_agg(f.pitch ORDER BY f.pitch) FROM (SELECT DISTINCT pitch FROM sports.catalog_items ${and} nullif(pitch, '') IS NOT NULL) f), '[]'::json) AS pitches,
        coalesce((SELECT string_agg(DISTINCT lower(color_label), ' | ') FROM sports.catalog_items ${and} nullif(color_label, '') IS NOT NULL), '') AS color_text
      `, args);
      const { color_text: text = '', ...meta } = rows[0];
      return { ...meta, colors: COLOR_FILTERS.filter(([, , stem]) => text.includes(stem)).map(([key, name]) => ({ key, name })) };
    },
    /**
     * Outras cores do mesmo modelo (migração 025), para a página do produto. Só publicadas; as com estoque primeiro.
     * Retorna { model, total, items: [{ slug, product_name, color, storage_key, alt_text, available }] } ou null.
     */
    async colors(slug, limit = 60) {
      if (!slugPattern.test(slug) || !(await models())) return null;
      const { rows } = await db.query(`
        WITH me AS (SELECT model_key FROM sports.catalog_models WHERE slug = $1),
        cores AS (
          SELECT cm.slug, cm.product_id, min(ci.product_name) AS product_name,
            min(nullif(btrim(ci.color_label), '')) AS color, bool_or(ci.available) AS available
          FROM sports.catalog_models cm JOIN me ON me.model_key = cm.model_key
          JOIN sports.catalog_items ci ON ci.product_id = cm.product_id
          GROUP BY cm.slug, cm.product_id
        )
        SELECT (SELECT model_key FROM me) AS model, (SELECT count(*)::int FROM cores) AS total,
          coalesce((SELECT json_agg(c ORDER BY c.current DESC, c.available DESC, c.slug) FROM (
            SELECT cores.slug, cores.product_name, cores.color, cores.available, (cores.slug = $1) AS current, i.storage_key, i.alt_text
            FROM cores LEFT JOIN LATERAL (SELECT storage_key, alt_text FROM sports.catalog_images ci
              WHERE ci.product_id = cores.product_id ORDER BY position LIMIT 1) i ON true
            ORDER BY (cores.slug = $1) DESC, cores.available DESC, cores.slug LIMIT $2) c), '[]'::json) AS items`, [slug, limit]);
      const r = rows[0];
      return r?.model && r.total > 1 ? r : null;
    },
    async product(slug) {
      const { rows } = await db.query(`
        SELECT product_id, product_name, slug, description, category_name, category_slug, brand_name, pitch, material, manufacturing_details,
          json_agg(json_build_object('size', size_label, 'color', color_label, 'price', price_cents,
            'sale', sale_price_cents, 'available', available) ORDER BY length(size_label), size_label, color_label) AS variants,
          coalesce((SELECT json_agg(i ORDER BY i.position) FROM (
            SELECT storage_key, alt_text, position FROM sports.catalog_images WHERE product_id = v.product_id ORDER BY position LIMIT 16
          ) i), '[]'::json) AS images
        FROM sports.catalog_items v WHERE slug = $1
        GROUP BY product_id, product_name, slug, description, category_name, category_slug, brand_name, pitch, material, manufacturing_details`, [slug]);
      return rows[0] ?? null;
    },
  };
}
export { pageSize, maxPage };

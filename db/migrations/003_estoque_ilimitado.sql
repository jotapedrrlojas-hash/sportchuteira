BEGIN;

-- Existing and future finite variants remain finite unless explicitly configured.
ALTER TABLE sports.variants ADD COLUMN unlimited_stock boolean NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW sports.catalog_items WITH (security_barrier = true) AS
SELECT p.id AS product_id, p.slug, p.name AS product_name, p.description,
       p.published_at, p.pitch, p.material, p.manufacturing_details,
       c.name AS category_name, c.slug AS category_slug,
       b.name AS brand_name, b.slug AS brand_slug,
       v.size_label, v.color_label, v.price_cents, v.sale_price_cents,
       coalesce(v.sale_price_cents, v.price_cents) AS current_price_cents,
       (v.unlimited_stock OR coalesce(i.on_hand > i.reserved, false)) AS available,
       coalesce(s.units_sold, 0) AS units_sold
FROM sports.products p
JOIN sports.categories c ON c.id = p.category_id
LEFT JOIN sports.brands b ON b.id = p.brand_id
JOIN sports.variants v ON v.product_id = p.id AND v.active
LEFT JOIN sports.inventory i ON i.variant_id = v.id
LEFT JOIN (
  SELECT oi.variant_id, sum(oi.quantity) AS units_sold
  FROM sports.order_items oi JOIN sports.orders o ON o.id = oi.order_id
  WHERE o.status IN ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered')
  GROUP BY oi.variant_id
) s ON s.variant_id = v.id
WHERE p.published_at IS NOT NULL AND p.published_at <= now();

COMMIT;

BEGIN;

-- Contagem de itens de pedidos confirmados, sem acesso a linhas de pedidos ou clientes.
CREATE INDEX order_items_catalog_variant ON sports.order_items (variant_id);

CREATE VIEW sports.catalog_items WITH (security_barrier = true) AS
SELECT p.id AS product_id, p.slug, p.name AS product_name, p.description,
       p.published_at, p.pitch, p.material, p.manufacturing_details,
       c.name AS category_name, c.slug AS category_slug,
       b.name AS brand_name, b.slug AS brand_slug,
       v.size_label, v.color_label, v.price_cents, v.sale_price_cents,
       coalesce(v.sale_price_cents, v.price_cents) AS current_price_cents,
       coalesce(i.on_hand > i.reserved, false) AS available,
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

CREATE VIEW sports.catalog_images WITH (security_barrier = true) AS
SELECT i.product_id, i.storage_key, i.alt_text, i.position
FROM sports.product_images i
JOIN sports.products p ON p.id = i.product_id
WHERE p.published_at IS NOT NULL AND p.published_at <= now()
AND EXISTS (SELECT 1 FROM sports.variants v WHERE v.product_id = p.id AND v.active);

REVOKE ALL ON sports.catalog_items, sports.catalog_images FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sports_panel_local') THEN
    GRANT SELECT ON sports.catalog_items, sports.catalog_images TO sports_panel_local;
  END IF;
END $$;
COMMIT;

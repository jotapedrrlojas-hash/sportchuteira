BEGIN;
CREATE SCHEMA sports;
REVOKE ALL ON SCHEMA sports FROM PUBLIC;

CREATE TYPE sports.admin_role AS ENUM ('superadmin', 'store_admin');
CREATE TYPE sports.payment_status AS ENUM ('pending','paid','expired','refused','cancelled','refunded');
CREATE TYPE sports.order_status AS ENUM ('awaiting_payment','confirmed','preparing','shipped','in_transit','delivered','cancelled','refunded');

-- Identity lifecycle belongs to the auth service; no credentials are seeded here.
CREATE TABLE sports.admins (
  subject_id uuid PRIMARY KEY,
  role sports.admin_role NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sports.admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES sports.admins(subject_id),
  action text NOT NULL,
  entity_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sports.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL
);
CREATE TABLE sports.brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);
CREATE TABLE sports.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES sports.categories,
  brand_id uuid REFERENCES sports.brands,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  pitch text,
  material text,
  manufacturing_details text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_category ON sports.products(category_id);
CREATE INDEX products_brand ON sports.products(brand_id);
CREATE TABLE sports.product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES sports.products ON DELETE CASCADE,
  storage_key text NOT NULL,
  alt_text text NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  UNIQUE (product_id, position)
);
CREATE TABLE sports.variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES sports.products,
  sku text NOT NULL UNIQUE,
  size_label text NOT NULL,
  color_label text NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents > 0),
  sale_price_cents integer CHECK (sale_price_cents > 0 AND sale_price_cents < price_cents),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (product_id, size_label, color_label)
);
CREATE TABLE sports.inventory (
  variant_id uuid PRIMARY KEY REFERENCES sports.variants,
  on_hand integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= on_hand),
  low_threshold integer NOT NULL DEFAULT 0 CHECK (low_threshold >= 0)
);
CREATE TABLE sports.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid UNIQUE,
  full_name text NOT NULL,
  email text NOT NULL CHECK (email = lower(btrim(email))),
  phone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_email ON sports.customers(email);
CREATE TABLE sports.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  customer_id uuid REFERENCES sports.customers,
  status sports.order_status NOT NULL DEFAULT 'awaiting_payment',
  subtotal_cents integer NOT NULL CHECK (subtotal_cents > 0),
  discount_cents integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0 AND discount_cents <= subtotal_cents),
  shipping_cents integer NOT NULL CHECK (shipping_cents >= 0),
  total_cents integer GENERATED ALWAYS AS (subtotal_cents - discount_cents + shipping_cents) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT positive_total CHECK (subtotal_cents - discount_cents + shipping_cents > 0)
);
CREATE INDEX orders_customer ON sports.orders(customer_id, created_at DESC);
CREATE INDEX orders_status_created ON sports.orders(status, created_at DESC);
-- Buyer details are separate from operational and financial records.
-- Populate CPF ciphertext only with application-side encryption.
CREATE TABLE sports.order_private_details (
  order_id uuid PRIMARY KEY REFERENCES sports.orders ON DELETE CASCADE,
  buyer_name text NOT NULL,
  buyer_email text NOT NULL,
  buyer_phone text NOT NULL,
  cpf_ciphertext bytea,
  postal_code text NOT NULL CHECK (postal_code ~ '^[0-9]{8}$'),
  street text NOT NULL,
  street_number text NOT NULL,
  complement text,
  neighborhood text NOT NULL,
  city text NOT NULL,
  state text NOT NULL CHECK (state ~ '^[A-Z]{2}$')
);
CREATE TABLE sports.order_items (
  order_id uuid NOT NULL REFERENCES sports.orders,
  variant_id uuid NOT NULL REFERENCES sports.variants,
  sku_snapshot text NOT NULL,
  product_snapshot text NOT NULL,
  size_snapshot text NOT NULL,
  color_snapshot text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_cents integer NOT NULL CHECK (unit_price_cents > 0),
  PRIMARY KEY (order_id, variant_id)
);
CREATE TABLE sports.stock_reservations (
  order_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','released','consumed')),
  PRIMARY KEY (order_id, variant_id),
  FOREIGN KEY (order_id, variant_id) REFERENCES sports.order_items
);
CREATE INDEX active_reservations_expiry ON sports.stock_reservations(expires_at) WHERE state = 'active';
CREATE TABLE sports.stock_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant_id uuid NOT NULL REFERENCES sports.inventory,
  order_id uuid,
  actor_id uuid REFERENCES sports.admins(subject_id),
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  reason text NOT NULL CHECK (reason IN ('receipt','adjustment','sale','return')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (order_id, variant_id) REFERENCES sports.order_items,
  CHECK (reason NOT IN ('sale','return') OR order_id IS NOT NULL)
);
CREATE UNIQUE INDEX stock_once_per_order_reason ON sports.stock_movements(order_id, variant_id, reason) WHERE reason IN ('sale','return');
CREATE TABLE sports.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES sports.orders,
  provider text NOT NULL,
  provider_charge_id text NOT NULL,
  idempotency_key uuid NOT NULL UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  status sports.payment_status NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_charge_id),
  CHECK (status NOT IN ('paid','refunded') OR paid_at IS NOT NULL)
);
CREATE UNIQUE INDEX one_current_payment_per_order ON sports.payments(order_id) WHERE status IN ('pending','paid');
CREATE TABLE sports.payment_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  payment_id uuid REFERENCES sports.payments,
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);
CREATE TABLE sports.shipments (
  order_id uuid PRIMARY KEY REFERENCES sports.orders,
  service_label text NOT NULL,
  carrier text NOT NULL,
  estimated_business_days integer NOT NULL CHECK (estimated_business_days > 0),
  tracking_code text,
  shipped_at timestamptz
);
CREATE TABLE sports.tracking_events (
  order_id uuid NOT NULL REFERENCES sports.shipments,
  event_key text NOT NULL,
  description text NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (order_id, event_key)
);
CREATE TABLE sports.order_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES sports.orders,
  status sports.order_status NOT NULL,
  actor_id uuid REFERENCES sports.admins(subject_id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_history_lookup ON sports.order_history(order_id, created_at);
REVOKE ALL ON ALL TABLES IN SCHEMA sports FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA sports FROM PUBLIC;
COMMIT;

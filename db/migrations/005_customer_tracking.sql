BEGIN;

-- Default NULL deliberately keeps historical/unclassified carrier descriptions private.
-- A trusted fulfillment writer may set this only after validating an actual,
-- carrier-sourced event. Customer-facing code never reads the free-form description.
CREATE TYPE sports.carrier_public_status AS ENUM (
  'posted','in_transit','out_for_delivery','delivery_attempted',
  'delivered','returning','returned','exception'
);
ALTER TABLE sports.tracking_events ADD COLUMN carrier_public_status sports.carrier_public_status;
CREATE INDEX tracking_events_customer_timeline
  ON sports.tracking_events (order_id, occurred_at DESC, event_key DESC)
  WHERE carrier_public_status IS NOT NULL;

-- Only a dedicated server role running behind verified auth may receive EXECUTE.
-- Do not expose this function to Supabase anonymous/authenticated roles or the
-- Data API: the subject argument is verified by the calling server, not by SQL.
CREATE FUNCTION sports.lookup_customer_shipment(verified_subject uuid, requested_number bigint)
RETURNS TABLE(carrier text, tracking_code text, shipped_at timestamptz, events jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $lookup$
  SELECT s.carrier, s.tracking_code, s.shipped_at,
         COALESCE((
           SELECT pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'status', t.carrier_public_status,
               'occurred_at', t.occurred_at
             ) ORDER BY t.occurred_at DESC, t.event_key DESC
           )
           FROM (
             SELECT e.carrier_public_status, e.occurred_at, e.event_key
             FROM sports.tracking_events AS e
             WHERE e.order_id = o.id
               AND e.carrier_public_status IS NOT NULL
               AND e.occurred_at <= pg_catalog.statement_timestamp()
             ORDER BY e.occurred_at DESC, e.event_key DESC
             LIMIT 50
           ) AS t
         ), '[]'::pg_catalog.jsonb)
  FROM sports.customers AS c
  JOIN sports.orders AS o ON o.customer_id = c.id
  JOIN sports.shipments AS s ON s.order_id = o.id
  WHERE verified_subject IS NOT NULL
    AND c.subject_id = verified_subject
    AND o.order_number = requested_number
    AND s.shipped_at <= pg_catalog.statement_timestamp()
    AND s.tracking_code ~ '^[A-Za-z0-9][A-Za-z0-9-]{2,63}$';
$lookup$;
REVOKE ALL ON FUNCTION sports.lookup_customer_shipment(uuid,bigint) FROM PUBLIC;
COMMIT;

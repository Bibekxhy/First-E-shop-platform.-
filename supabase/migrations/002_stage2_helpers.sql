-- Trend Ware Nepal — Stage 2 Sequence Sync Helper RPC
-- Run this ONLY if 001_initial_schema.sql was already executed before rpc_sync_order_number_seq was added.
-- Idempotent and safe to run multiple times.

CREATE OR REPLACE FUNCTION rpc_sync_order_number_seq(p_min_val BIGINT DEFAULT 0)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_max BIGINT;
  v_next BIGINT;
BEGIN
  SELECT COALESCE(MAX(order_number), 0) INTO v_max FROM orders;
  v_max := GREATEST(v_max, COALESCE(p_min_val, 0));
  IF v_max <= 0 THEN
    v_next := setval('orders_order_number_seq', 1, false);
  ELSE
    v_next := setval('orders_order_number_seq', v_max, true);
  END IF;
  RETURN jsonb_build_object('ok', true, 'maxOrderNumber', v_max, 'lastValue', v_next);
END;
$$;

REVOKE ALL ON FUNCTION rpc_sync_order_number_seq(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_sync_order_number_seq(BIGINT) TO service_role;

NOTIFY pgrst, 'reload schema';

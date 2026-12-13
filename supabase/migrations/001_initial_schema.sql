-- Trend Ware Nepal — Stage 1 Complete PostgreSQL Schema & Transactional RPCs
-- Migration: 001_initial_schema.sql
-- Architecture: React/Vite -> Express (/api/*) -> Supabase PostgreSQL (@supabase/supabase-js service_role)
-- Idempotent: Safe to re-run in Supabase SQL Editor. Default-deny RLS enforced on all tables.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Sequence initialized to MAX(order_number)+1 during Stage 2 backfill
CREATE SEQUENCE IF NOT EXISTS orders_order_number_seq START 1 INCREMENT BY 1 MINVALUE 1;
CREATE SEQUENCE IF NOT EXISTS orders_ov_seq START 1 INCREMENT BY 1 MINVALUE 1;
CREATE SEQUENCE IF NOT EXISTS orders_pv_seq START 1 INCREMENT BY 1 MINVALUE 1;

-- ============================================================================
-- 1. STORE SETTINGS, CREDENTIALS & RBAC
-- ============================================================================

CREATE TABLE IF NOT EXISTS store_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  gv BIGINT NOT NULL DEFAULT 0,
  sv BIGINT NOT NULL DEFAULT 0,
  ov BIGINT NOT NULL DEFAULT 0,
  mv BIGINT NOT NULL DEFAULT 0,
  cv BIGINT NOT NULL DEFAULT 0,
  pv BIGINT NOT NULL DEFAULT 0,
  shop_name TEXT NOT NULL DEFAULT 'Trend Ware Nepal',
  shop_name_color TEXT NOT NULL DEFAULT '#0F172A',
  location TEXT NOT NULL DEFAULT 'Kathmandu, Nepal',
  logo_url TEXT,
  home_banner_url TEXT,
  curved_title BOOLEAN NOT NULL DEFAULT FALSE,
  theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
  phone TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  email_before_repair TEXT,
  tiktok_fb TEXT NOT NULL DEFAULT '',
  facebook_url TEXT,
  instagram_url TEXT,
  tiktok_url TEXT,
  delivery_fee INTEGER NOT NULL DEFAULT 100 CHECK (delivery_fee >= 0 AND delivery_fee <= 10000),
  delivery_info TEXT,
  return_policy TEXT,
  privacy_notice TEXT,
  default_delivery_phone TEXT,
  delivery_driver_phones TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_owner_configured BOOLEAN NOT NULL DEFAULT FALSE,
  card_bg_color TEXT,
  card_order_button_color TEXT,
  card_order_button_text TEXT,
  card_button_text_color TEXT,
  card_price_color TEXT,
  card_text_color TEXT,
  discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  is_discount_active BOOLEAN NOT NULL DEFAULT FALSE,
  home_theme TEXT,
  category_sale JSONB,
  custom_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  removed_category_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  remove_animation BOOLEAN NOT NULL DEFAULT FALSE,
  removed_animations JSONB NOT NULL DEFAULT '{}'::jsonb,
  disabled_animation_classes JSONB NOT NULL DEFAULT '{}'::jsonb,
  category_tree JSONB NOT NULL DEFAULT '[]'::jsonb,
  extra JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_credentials (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  owner_id TEXT NOT NULL DEFAULT 'owner',
  owner_password_hash TEXT NOT NULL DEFAULT '',
  service_id TEXT NOT NULL DEFAULT 'manager',
  service_passkey_hash TEXT NOT NULL DEFAULT '',
  recovery_email TEXT NOT NULL DEFAULT '',
  recovery_phone TEXT NOT NULL DEFAULT '',
  mail_user TEXT NOT NULL DEFAULT '',
  mail_app_password TEXT NOT NULL DEFAULT '',
  env_fp JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_owner_configured BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role TEXT PRIMARY KEY CHECK (role IN ('owner', 'service', 'customer', 'driver')),
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. CUSTOMERS, SESSIONS, SECURITY STATE & DEVICES
-- ============================================================================

CREATE TABLE IF NOT EXISTS customers (
  customer_number TEXT PRIMARY KEY,
  username TEXT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  phone_norm TEXT,
  email TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  pass_hash TEXT,
  login_pin_hash TEXT,
  district TEXT NOT NULL DEFAULT '',
  municipality TEXT NOT NULL DEFAULT '',
  ward_no TEXT NOT NULL DEFAULT '',
  place TEXT,
  pin JSONB,
  blacklisted BOOLEAN NOT NULL DEFAULT FALSE,
  blacklist_reason TEXT,
  profile_photo_version BIGINT NOT NULL DEFAULT 0,
  profile_photo_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_phone_norm
  ON customers (phone_norm) WHERE phone_norm IS NOT NULL AND phone_norm <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_username
  ON customers (LOWER(username)) WHERE username IS NOT NULL AND username <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_email
  ON customers (LOWER(email)) WHERE email IS NOT NULL AND email <> '';
CREATE INDEX IF NOT EXISTS idx_customers_blacklisted
  ON customers (blacklisted) WHERE blacklisted = TRUE;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner', 'service', 'customer')),
  user_id TEXT NOT NULL,
  username TEXT,
  customer_number TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_role_user ON auth_sessions (role, user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_cust ON auth_sessions (customer_number) WHERE customer_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS revoked_sessions (
  token TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('replaced', 'blacklisted')),
  blacklist_reason TEXT,
  revoked_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_revoked_sessions_expires ON revoked_sessions (expires_at);

CREATE TABLE IF NOT EXISTS volatile_security_state (
  namespace TEXT PRIMARY KEY,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS known_devices (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner', 'service')),
  fingerprint TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_known_devices_role_fp ON known_devices (role, fingerprint);

CREATE TABLE IF NOT EXISTS blacklisted_identities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('phone', 'email', 'customer')),
  normalized_value TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  customer_number TEXT,
  name TEXT,
  reason TEXT,
  blacklisted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_blacklisted_kind_val ON blacklisted_identities (kind, normalized_value);

CREATE TABLE IF NOT EXISTS driver_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  districts TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  province TEXT,
  code_mac TEXT NOT NULL,
  device_mac TEXT,
  device_name TEXT,
  created_by TEXT NOT NULL DEFAULT 'manager',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  first_login_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_driver_keys_code_mac ON driver_keys (code_mac);

CREATE TABLE IF NOT EXISTS integration_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'service')),
  scope TEXT NOT NULL DEFAULT 'shop',
  key_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_ip TEXT
);

-- ============================================================================
-- 3. CATEGORIES, CATALOG, IMAGES, SIZES & COMBO PARTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0,
  male_label TEXT NOT NULL DEFAULT '',
  female_label TEXT NOT NULL DEFAULT '',
  male_icon TEXT NOT NULL DEFAULT '',
  female_icon TEXT NOT NULL DEFAULT '',
  is_custom BOOLEAN NOT NULL DEFAULT FALSE,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  removed BOOLEAN NOT NULL DEFAULT FALSE,
  raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subcategories (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  male_label TEXT NOT NULL DEFAULT '',
  female_label TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_subcategories_cat ON subcategories (category_id, sort_order);

CREATE TABLE IF NOT EXISTS product_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  subcategory TEXT,
  gender TEXT NOT NULL DEFAULT 'unisex' CHECK (gender IN ('men', 'women', 'unisex')),
  default_price INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_groups_cat ON product_groups (category, sort_order);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES product_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  image_url TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  subcategory TEXT,
  gender TEXT NOT NULL DEFAULT 'unisex' CHECK (gender IN ('men', 'women', 'unisex')),
  needs_gender_review BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT,
  size_chart TEXT,
  token TEXT,
  code TEXT,
  slug TEXT,
  slug_source_name TEXT,
  slug_history TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  oos_count INTEGER NOT NULL DEFAULT 0,
  is_out_of_stock BOOLEAN NOT NULL DEFAULT FALSE,
  stock_qty INTEGER CHECK (stock_qty IS NULL OR stock_qty >= 0),
  sides BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_group_sort ON products (group_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_products_cat_oos ON products (category, is_out_of_stock);
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_code
  ON products (UPPER(code)) WHERE code IS NOT NULL AND code <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_slug
  ON products (LOWER(slug)) WHERE slug IS NOT NULL AND slug <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_token
  ON products (UPPER(token)) WHERE token IS NOT NULL AND token <> '';
CREATE INDEX IF NOT EXISTS idx_products_slug_history ON products USING GIN (slug_history);

CREATE TABLE IF NOT EXISTS product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  slot_index INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('front', 'back', 'extra_angle')),
  angle_index INTEGER NOT NULL DEFAULT 0,
  url TEXT NOT NULL,
  storage_bucket TEXT,
  storage_path TEXT,
  sha1_hex TEXT,
  width INTEGER,
  height INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_images_slot
  ON product_images (product_id, kind, slot_index, angle_index);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images (product_id, slot_index);

CREATE TABLE IF NOT EXISTS product_sizes (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  size_label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  stock_qty INTEGER CHECK (stock_qty IS NULL OR stock_qty >= 0),
  UNIQUE (product_id, size_label)
);

CREATE INDEX IF NOT EXISTS idx_product_sizes_product ON product_sizes (product_id, sort_order);

CREATE TABLE IF NOT EXISTS product_combo_parts (
  id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT,
  price INTEGER NOT NULL CHECK (price >= 0),
  image_url TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, id)
);

-- ============================================================================
-- 4. TIMED / CATEGORY SALES, PROMOS & REDEMPTIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS sales_campaigns (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('store_discount', 'category_sale')),
  active BOOLEAN NOT NULL DEFAULT FALSE,
  all_categories BOOLEAN NOT NULL DEFAULT FALSE,
  category_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  sale_price INTEGER NOT NULL DEFAULT 0,
  discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  timer_value INTEGER,
  timer_unit TEXT CHECK (timer_unit IS NULL OR timer_unit IN ('minutes', 'hours', 'days', 'weeks', 'months', 'years')),
  ends_at BIGINT,
  theme_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promo_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  description TEXT,
  type TEXT NOT NULL CHECK (type IN ('percent', 'fixed', 'free_delivery')),
  value NUMERIC(10,2) NOT NULL DEFAULT 0,
  min_order_amount INTEGER,
  max_discount_amount INTEGER,
  allow_with_sale BOOLEAN NOT NULL DEFAULT FALSE,
  one_per_customer BOOLEAN NOT NULL DEFAULT TRUE,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  duration_value INTEGER,
  duration_unit TEXT CHECK (duration_unit IS NULL OR duration_unit IN ('hours', 'days', 'months', 'years')),
  expires_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  show_in_assistant BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_promo_code_upper ON promo_codes (UPPER(code));
CREATE INDEX IF NOT EXISTS idx_promo_active ON promo_codes (active, expires_at);

CREATE TABLE IF NOT EXISTS promo_redemptions (
  id TEXT PRIMARY KEY,
  promo_id TEXT NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  promo_code TEXT NOT NULL,
  customer_number TEXT NOT NULL,
  account_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  order_id TEXT NOT NULL,
  order_number BIGINT,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  free_delivery BOOLEAN NOT NULL DEFAULT FALSE,
  released BOOLEAN NOT NULL DEFAULT FALSE,
  released_at TIMESTAMPTZ,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_promo_one_per_customer
  ON promo_redemptions (promo_id, customer_number) WHERE released = FALSE;
CREATE INDEX IF NOT EXISTS idx_promo_redemptions_order ON promo_redemptions (order_id);
CREATE INDEX IF NOT EXISTS idx_promo_redemptions_keys ON promo_redemptions USING GIN (account_keys);

-- ============================================================================
-- 5. ORDERS, ORDER ITEMS, STATUS HISTORY & SALES LEDGER
-- ============================================================================

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number BIGINT UNIQUE NOT NULL DEFAULT nextval('orders_order_number_seq'),
  customer_number TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  municipality TEXT NOT NULL DEFAULT '',
  ward_no TEXT NOT NULL DEFAULT '',
  place TEXT,
  pin JSONB,
  subtotal_price INTEGER,
  promo_code TEXT,
  promo_discount INTEGER NOT NULL DEFAULT 0,
  promo_free_delivery BOOLEAN NOT NULL DEFAULT FALSE,
  promo_usage_released BOOLEAN NOT NULL DEFAULT FALSE,
  total_price INTEGER NOT NULL DEFAULT 0 CHECK (total_price >= 0),
  delivery_charge INTEGER NOT NULL DEFAULT 0 CHECK (delivery_charge >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned')),
  order_token TEXT,
  assigned_rider TEXT,
  assigned_driver_id TEXT,
  packing_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  dispatched_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  reject_reason TEXT,
  stock_hold JSONB,
  returned_at TIMESTAMPTZ,
  service_notes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  payment JSONB,
  tracking JSONB,
  proof JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders (customer_number, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_updated ON orders (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_driver ON orders (assigned_driver_id) WHERE assigned_driver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_token ON orders (UPPER(order_token)) WHERE order_token IS NOT NULL AND order_token <> '';

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  line_index INTEGER NOT NULL DEFAULT 0,
  product_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  selected_size TEXT,
  category TEXT,
  combo_part_id TEXT,
  combo_part_name TEXT,
  token TEXT,
  out_of_stock BOOLEAN NOT NULL DEFAULT FALSE,
  out_of_stock_at TIMESTAMPTZ,
  restocked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id, line_index);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items (product_id);

CREATE TABLE IF NOT EXISTS order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_status_history_order ON order_status_history (order_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS sales_ledger (
  id TEXT PRIMARY KEY,
  amount INTEGER NOT NULL DEFAULT 0,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  items JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_sales_ledger_at ON sales_ledger (at DESC);

-- ============================================================================
-- 6. ENGAGEMENT: FAVOURITES, FEEDBACK, MESSAGES, PUSH, DIRECT CHAT & REPORTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_favourites (
  customer_number TEXT NOT NULL,
  product_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (customer_number, product_id)
);

CREATE TABLE IF NOT EXISTS product_feedback (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  customer_number TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Customer',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_one_per_cust_prod
  ON product_feedback (customer_number, product_id);
CREATE INDEX IF NOT EXISTS idx_feedback_product ON product_feedback (product_id, hidden);

CREATE TABLE IF NOT EXISTS customer_messages (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL,
  customer_number TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('accepted', 'delivered', 'out_of_stock', 'restocked', 'rate')),
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  order_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  product_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  product_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cust_msg_dedupe
  ON customer_messages (customer_number, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_cust_msg_customer_created
  ON customer_messages (customer_number, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  customer_number TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  expiration_time BIGINT,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subs_customer ON push_subscriptions (customer_number);

CREATE TABLE IF NOT EXISTS push_order_milestones (
  order_id TEXT PRIMARY KEY,
  dispatched BOOLEAN NOT NULL DEFAULT FALSE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  dispatched_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS vapid_keys (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS direct_chat_threads (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL DEFAULT 'manager' CHECK (channel IN ('manager', 'owner')),
  customer_number TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  order_numbers INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_sender TEXT NOT NULL CHECK (last_sender IN ('customer', 'manager', 'owner')),
  unread_for_customer INTEGER NOT NULL DEFAULT 0,
  unread_for_manager INTEGER NOT NULL DEFAULT 0,
  customer_last_read_at TIMESTAMPTZ,
  staff_last_read_at TIMESTAMPTZ,
  UNIQUE (channel, customer_number)
);

CREATE INDEX IF NOT EXISTS idx_direct_chat_expires ON direct_chat_threads (expires_at);

CREATE TABLE IF NOT EXISTS direct_chat_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES direct_chat_threads(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer', 'manager', 'owner')),
  sender_label TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  order_number INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_direct_chat_messages_thread ON direct_chat_messages (thread_id, created_at);

CREATE TABLE IF NOT EXISTS customer_reports (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  by_customer_number TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_reports_created ON customer_reports (created_at DESC);

-- ============================================================================
-- 7. AUDIT LOGS, TRASH, EMAIL QUEUE, OPS TELEMETRY & AI CHAT CACHE
-- ============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_at ON audit_logs (at DESC);

CREATE TABLE IF NOT EXISTS trash_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('product', 'group', 'catalog')),
  name TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_by TEXT NOT NULL DEFAULT 'owner',
  state TEXT NOT NULL CHECK (state IN ('deleted', 'recovered', 'purged')),
  recovered_at TIMESTAMPTZ,
  purged_at TIMESTAMPTZ,
  payload JSONB
);

CREATE INDEX IF NOT EXISTS idx_trash_state_deleted ON trash_items (state, deleted_at DESC);

CREATE TABLE IF NOT EXISTS email_queue (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  dedupe_key TEXT,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL DEFAULT '',
  body_html TEXT,
  purpose TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_email_queue_status_next ON email_queue (status, next_try_at);

CREATE TABLE IF NOT EXISTS email_bounces (
  id TEXT PRIMARY KEY,
  to_addr TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_traces (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL DEFAULT '',
  to_addr TEXT NOT NULL DEFAULT '',
  ok BOOLEAN NOT NULL DEFAULT FALSE,
  error TEXT,
  source TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ops_error_logs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  context TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  first_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ops_boot_history (
  id TEXT PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  clean_stop BOOLEAN NOT NULL DEFAULT FALSE,
  safe_mode BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT
);

CREATE TABLE IF NOT EXISTS ops_storage_metrics (
  id TEXT PRIMARY KEY,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS chat_reply_cache (
  cache_key TEXT PRIMARY KEY,
  question_norm TEXT NOT NULL DEFAULT '',
  reply TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

-- ============================================================================
-- 8. DEFAULT-DENY ROW LEVEL SECURITY (ALL TABLES)
-- Backend Express server uses SUPABASE_SERVICE_ROLE_KEY which bypasses RLS.
-- Direct browser/PostgREST access via anon or authenticated roles is denied.
-- ============================================================================

ALTER TABLE store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE revoked_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE volatile_security_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE known_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE blacklisted_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_sizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_combo_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_order_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE vapid_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_chat_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE trash_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_bounces ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_error_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_boot_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_storage_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_reply_cache ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 9. TRANSACTIONAL PL/pgSQL RPCs FOR CONCURRENCY-SAFE MUTATIONS
-- ============================================================================

-- 9A. Atomic Customer Order Placement (Stock lock + Promo lock + Sequence + Audit)
CREATE OR REPLACE FUNCTION rpc_place_customer_order(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_customer_number TEXT := COALESCE(TRIM(p_payload->>'customerNumber'), '');
  v_order_id TEXT := COALESCE(TRIM(p_payload->>'id'), '');
  v_promo_code TEXT := UPPER(REGEXP_REPLACE(COALESCE(p_payload->>'promoCode', ''), '\s+', '', 'g'));
  v_now TIMESTAMPTZ := COALESCE((p_payload->>'nowIso')::timestamptz, NOW());
  v_cust RECORD;
  v_phone_norm TEXT;
  v_email_norm TEXT;
  v_prod RECORD;
  v_size_row RECORD;
  v_item JSONB;
  v_req_pids TEXT[];
  v_pid TEXT;
  v_qty INTEGER;
  v_oos_names TEXT[] := ARRAY[]::TEXT[];
  v_promo RECORD;
  v_acct_keys TEXT[];
  v_dup_redemption BOOLEAN := FALSE;
  v_order_number BIGINT;
  v_line_idx INTEGER := 0;
  v_ov BIGINT;
  v_pv BIGINT;
BEGIN
  IF v_customer_number = '' OR v_order_id = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Missing customerNumber or order id.');
  END IF;

  -- Lock customer account
  SELECT * INTO v_cust FROM customers WHERE customer_number = v_customer_number FOR UPDATE;
  IF NOT FOUND OR v_cust.blacklisted THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Account is missing or restricted.');
  END IF;

  v_phone_norm := COALESCE(v_cust.phone_norm, '');
  v_email_norm := LOWER(COALESCE(v_cust.email, ''));
  IF EXISTS (
    SELECT 1 FROM blacklisted_identities
    WHERE (kind = 'phone' AND v_phone_norm <> '' AND normalized_value = v_phone_norm)
       OR (kind = 'email' AND v_email_norm <> '' AND normalized_value = v_email_norm)
       OR (kind = 'customer' AND normalized_value = v_customer_number)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Account is restricted by blacklist.');
  END IF;

  IF jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') = 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Order must contain at least one item.');
  END IF;

  -- Collect distinct product IDs in sorted order to avoid lock inversion deadlocks
  SELECT COALESCE(array_agg(DISTINCT pid ORDER BY pid), ARRAY[]::TEXT[])
  INTO v_req_pids
  FROM (
    SELECT TRIM(elem->>'productId') AS pid
    FROM jsonb_array_elements(p_payload->'items') AS elem
    WHERE COALESCE(TRIM(elem->>'productId'), '') <> ''
  ) s;

  -- Lock all target product rows
  FOR v_prod IN
    SELECT id, name, is_out_of_stock, stock_qty
    FROM products
    WHERE id = ANY(v_req_pids)
    ORDER BY id
    FOR UPDATE
  LOOP
    IF v_prod.is_out_of_stock THEN
      v_oos_names := array_append(v_oos_names, v_prod.name);
    END IF;
  END LOOP;

  IF array_length(v_oos_names, 1) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'OUT_OF_STOCK', 'names', to_jsonb(v_oos_names));
  END IF;

  -- Verify finite stock quantities per line & deduct atomically when finite stock is enabled
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
    v_pid := TRIM(COALESCE(v_item->>'productId', ''));
    v_qty := GREATEST(1, LEAST(99, COALESCE((v_item->>'quantity')::integer, 1)));

    SELECT id, name, stock_qty INTO v_prod FROM products WHERE id = v_pid;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Product ' || v_pid || ' no longer exists.');
    END IF;

    IF v_prod.stock_qty IS NOT NULL THEN
      IF v_prod.stock_qty < v_qty THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'OUT_OF_STOCK', 'names', jsonb_build_array(v_prod.name));
      END IF;
      UPDATE products
      SET stock_qty = stock_qty - v_qty,
          is_out_of_stock = CASE WHEN (stock_qty - v_qty) <= 0 THEN TRUE ELSE is_out_of_stock END,
          updated_at = v_now
      WHERE id = v_pid;
    END IF;

    IF COALESCE(TRIM(v_item->>'selectedSize'), '') <> '' THEN
      SELECT * INTO v_size_row
      FROM product_sizes
      WHERE product_id = v_pid AND size_label = TRIM(v_item->>'selectedSize')
      FOR UPDATE;
      IF FOUND THEN
        IF NOT v_size_row.is_available OR (v_size_row.stock_qty IS NOT NULL AND v_size_row.stock_qty < v_qty) THEN
          RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'OUT_OF_STOCK', 'names', jsonb_build_array(v_prod.name || ' (' || v_size_row.size_label || ')'));
        END IF;
        IF v_size_row.stock_qty IS NOT NULL THEN
          UPDATE product_sizes
          SET stock_qty = stock_qty - v_qty,
              is_available = CASE WHEN (stock_qty - v_qty) <= 0 THEN FALSE ELSE TRUE END
          WHERE id = v_size_row.id;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Handle order id collision with another customer safely
  IF EXISTS (SELECT 1 FROM orders WHERE id = v_order_id) THEN
    v_order_id := v_order_id || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  END IF;

  -- Lock and validate promo code atomically if supplied
  IF v_promo_code <> '' THEN
    SELECT * INTO v_promo FROM promo_codes WHERE UPPER(code) = v_promo_code FOR UPDATE;
    IF NOT FOUND OR NOT v_promo.active THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Promo code is missing or inactive.');
    END IF;
    IF v_promo.expires_at IS NOT NULL AND v_promo.expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Promo code has expired.');
    END IF;
    IF v_promo.max_uses IS NOT NULL AND v_promo.max_uses > 0 AND v_promo.used_count >= v_promo.max_uses THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Promo code usage limit reached.');
    END IF;

    SELECT COALESCE(array_agg(k), ARRAY[]::TEXT[])
    INTO v_acct_keys
    FROM jsonb_array_elements_text(COALESCE(p_payload->'accountKeys', '[]'::jsonb)) AS t(k);

    SELECT EXISTS (
      SELECT 1 FROM promo_redemptions r
      WHERE r.promo_id = v_promo.id
        AND r.released = FALSE
        AND (r.customer_number = v_customer_number OR (array_length(v_acct_keys, 1) > 0 AND r.account_keys && v_acct_keys))
    ) INTO v_dup_redemption;

    IF v_dup_redemption THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'You have already used promo code ' || v_promo.code || ' on your account.');
    END IF;
  END IF;

  v_order_number := nextval('orders_order_number_seq');

  INSERT INTO orders (
    id, order_number, customer_number, customer_name, phone, district, municipality, ward_no, place, pin,
    subtotal_price, promo_code, promo_discount, promo_free_delivery, promo_usage_released,
    total_price, delivery_charge, status, order_token, service_notes, created_at, updated_at
  ) VALUES (
    v_order_id,
    v_order_number,
    v_customer_number,
    COALESCE(p_payload->>'customerName', ''),
    COALESCE(p_payload->>'phone', ''),
    COALESCE(p_payload->>'district', ''),
    COALESCE(p_payload->>'municipality', ''),
    COALESCE(p_payload->>'wardNo', ''),
    NULLIF(p_payload->>'place', ''),
    p_payload->'pin',
    NULLIF((p_payload->>'subtotalPrice')::integer, NULL),
    NULLIF(v_promo_code, ''),
    COALESCE((p_payload->>'promoDiscount')::integer, 0),
    COALESCE((p_payload->>'promoFreeDelivery')::boolean, FALSE),
    FALSE,
    GREATEST(0, COALESCE((p_payload->>'totalPrice')::integer, 0)),
    GREATEST(0, COALESCE((p_payload->>'deliveryCharge')::integer, 0)),
    'pending',
    NULLIF(p_payload->>'orderToken', ''),
    ARRAY[]::TEXT[],
    v_now,
    v_now
  );

  v_line_idx := 0;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
    INSERT INTO order_items (
      id, order_id, line_index, product_id, name, image_url, price, quantity,
      selected_size, category, combo_part_id, combo_part_name, token, out_of_stock
    ) VALUES (
      'oi_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
      v_order_id,
      v_line_idx,
      COALESCE(v_item->>'productId', ''),
      COALESCE(v_item->>'name', ''),
      COALESCE(v_item->>'imageUrl', ''),
      GREATEST(0, COALESCE((v_item->>'price')::integer, 0)),
      GREATEST(1, LEAST(99, COALESCE((v_item->>'quantity')::integer, 1))),
      NULLIF(v_item->>'selectedSize', ''),
      NULLIF(v_item->>'category', ''),
      NULLIF(v_item->>'comboPartId', ''),
      NULLIF(v_item->>'comboPartName', ''),
      NULLIF(v_item->>'token', ''),
      FALSE
    );
    v_line_idx := v_line_idx + 1;
  END LOOP;

  IF v_promo_code <> '' THEN
    UPDATE promo_codes
    SET used_count = used_count + 1, updated_at = v_now
    WHERE id = v_promo.id;

    INSERT INTO promo_redemptions (
      id, promo_id, promo_code, customer_number, account_keys, order_id, order_number,
      discount_amount, free_delivery, released, redeemed_at
    ) VALUES (
      'pr_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
      v_promo.id,
      v_promo.code,
      v_customer_number,
      COALESCE(v_acct_keys, ARRAY[]::TEXT[]),
      v_order_id,
      v_order_number,
      COALESCE((p_payload->>'promoDiscount')::integer, 0),
      COALESCE((p_payload->>'promoFreeDelivery')::boolean, FALSE),
      FALSE,
      v_now
    );
  END IF;

  INSERT INTO order_status_history (id, order_id, from_status, to_status, actor_role, actor_id, note, changed_at)
  VALUES ('osh_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16), v_order_id, NULL, 'pending', 'customer', v_customer_number, 'Order placed', v_now);

  v_ov := nextval('orders_ov_seq');
  IF v_promo_code <> '' THEN
    v_pv := nextval('orders_pv_seq');
  ELSE
    SELECT last_value INTO v_pv FROM orders_pv_seq;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'ov', COALESCE(v_ov, 1),
    'pv', COALESCE(v_pv, 0)
  );
END;
$$;

-- 9B. Atomic Customer Pending Order Edit / Cancellation
CREATE OR REPLACE FUNCTION rpc_customer_edit_or_cancel_order(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id TEXT := COALESCE(TRIM(p_payload->>'orderId'), '');
  v_customer_number TEXT := COALESCE(TRIM(p_payload->>'customerNumber'), '');
  v_cancel BOOLEAN := COALESCE((p_payload->>'cancel')::boolean, FALSE);
  v_release_promo BOOLEAN := COALESCE((p_payload->>'releasePromo')::boolean, FALSE);
  v_now TIMESTAMPTZ := COALESCE((p_payload->>'nowIso')::timestamptz, NOW());
  v_ord RECORD;
  v_oi RECORD;
  v_item JSONB;
  v_line_idx INTEGER := 0;
  v_ov BIGINT;
  v_pv BIGINT;
  v_promo_released BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_ord FROM orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND OR v_ord.customer_number <> v_customer_number THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Order not found.');
  END IF;
  IF v_ord.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'currentStatus', v_ord.status, 'error', 'Order is no longer pending.');
  END IF;

  IF v_cancel THEN
    -- Restore finite product/size stock if tracked
    FOR v_oi IN SELECT product_id, quantity, selected_size, out_of_stock FROM order_items WHERE order_id = v_order_id LOOP
      IF NOT v_oi.out_of_stock THEN
        UPDATE products SET stock_qty = stock_qty + v_oi.quantity, updated_at = v_now
        WHERE id = v_oi.product_id AND stock_qty IS NOT NULL;
        IF v_oi.selected_size IS NOT NULL THEN
          UPDATE product_sizes SET stock_qty = stock_qty + v_oi.quantity, is_available = TRUE
          WHERE product_id = v_oi.product_id AND size_label = v_oi.selected_size AND stock_qty IS NOT NULL;
        END IF;
      END IF;
    END LOOP;
    v_release_promo := TRUE;
  ELSIF jsonb_typeof(p_payload->'items') = 'array' THEN
    -- Replace order items cleanly inside locked transaction
    DELETE FROM order_items WHERE order_id = v_order_id;
    v_line_idx := 0;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
      INSERT INTO order_items (
        id, order_id, line_index, product_id, name, image_url, price, quantity,
        selected_size, category, combo_part_id, combo_part_name, token, out_of_stock
      ) VALUES (
        'oi_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
        v_order_id,
        v_line_idx,
        COALESCE(v_item->>'productId', ''),
        COALESCE(v_item->>'name', ''),
        COALESCE(v_item->>'imageUrl', ''),
        GREATEST(0, COALESCE((v_item->>'price')::integer, 0)),
        GREATEST(1, LEAST(99, COALESCE((v_item->>'quantity')::integer, 1))),
        NULLIF(v_item->>'selectedSize', ''),
        NULLIF(v_item->>'category', ''),
        NULLIF(v_item->>'comboPartId', ''),
        NULLIF(v_item->>'comboPartName', ''),
        NULLIF(v_item->>'token', ''),
        COALESCE((v_item->>'outOfStock')::boolean, FALSE)
      );
      v_line_idx := v_line_idx + 1;
    END LOOP;
  END IF;

  IF v_release_promo AND NOT v_ord.promo_usage_released AND COALESCE(v_ord.promo_code, '') <> '' THEN
    UPDATE promo_redemptions
    SET released = TRUE, released_at = v_now
    WHERE order_id = v_order_id AND released = FALSE;

    UPDATE promo_codes
    SET used_count = GREATEST(0, used_count - 1), updated_at = v_now
    WHERE UPPER(code) = UPPER(v_ord.promo_code);

    v_promo_released := TRUE;
  END IF;

  UPDATE orders SET
    status = CASE WHEN v_cancel THEN 'cancelled' ELSE 'pending' END,
    cancelled_at = CASE WHEN v_cancel THEN COALESCE((p_payload->>'cancelledAt')::timestamptz, v_now) ELSE cancelled_at END,
    subtotal_price = COALESCE((p_payload->>'subtotalPrice')::integer, subtotal_price),
    promo_code = CASE WHEN p_payload ? 'promoCode' THEN NULLIF(p_payload->>'promoCode', '') ELSE promo_code END,
    promo_discount = CASE WHEN p_payload ? 'promoDiscount' THEN COALESCE((p_payload->>'promoDiscount')::integer, 0) ELSE promo_discount END,
    promo_free_delivery = CASE WHEN p_payload ? 'promoFreeDelivery' THEN COALESCE((p_payload->>'promoFreeDelivery')::boolean, FALSE) ELSE promo_free_delivery END,
    promo_usage_released = CASE WHEN v_promo_released THEN TRUE ELSE promo_usage_released END,
    delivery_charge = CASE WHEN p_payload ? 'deliveryCharge' THEN COALESCE((p_payload->>'deliveryCharge')::integer, delivery_charge) ELSE delivery_charge END,
    total_price = CASE WHEN p_payload ? 'totalPrice' THEN GREATEST(0, COALESCE((p_payload->>'totalPrice')::integer, total_price)) ELSE total_price END,
    pin = CASE WHEN p_payload ? 'pin' THEN p_payload->'pin' ELSE pin END,
    updated_at = v_now
  WHERE id = v_order_id;

  IF v_cancel THEN
    INSERT INTO order_status_history (id, order_id, from_status, to_status, actor_role, actor_id, note, changed_at)
    VALUES ('osh_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16), v_order_id, 'pending', 'cancelled', 'customer', v_customer_number, 'Cancelled by customer', v_now);
  END IF;

  v_ov := nextval('orders_ov_seq');
  IF v_promo_released THEN
    v_pv := nextval('orders_pv_seq');
  ELSE
    SELECT last_value INTO v_pv FROM orders_pv_seq;
  END IF;

  RETURN jsonb_build_object('ok', true, 'orderId', v_order_id, 'status', CASE WHEN v_cancel THEN 'cancelled' ELSE 'pending' END, 'ov', COALESCE(v_ov, 1), 'pv', COALESCE(v_pv, 0));
END;
$$;

-- 9C. Atomic Staff Order Status Updates & Sales Ledger Sync
CREATE OR REPLACE FUNCTION rpc_staff_update_orders(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_role TEXT := COALESCE(TRIM(p_payload->>'actorRole'), 'service');
  v_actor_id TEXT := COALESCE(TRIM(p_payload->>'actorId'), v_actor_role);
  v_now TIMESTAMPTZ := COALESCE((p_payload->>'nowIso')::timestamptz, NOW());
  v_patch JSONB;
  v_ord RECORD;
  v_oid TEXT;
  v_new_status TEXT;
  v_allowed BOOLEAN;
  v_promo_released_any BOOLEAN := FALSE;
  v_changed_count INTEGER := 0;
  v_ov BIGINT;
  v_pv BIGINT;
  v_ledger_items JSONB;
  v_order_val INTEGER;
BEGIN
  IF jsonb_typeof(p_payload->'updates') <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'updates must be an array.');
  END IF;

  FOR v_patch IN
    SELECT elem FROM jsonb_array_elements(p_payload->'updates') AS elem
    ORDER BY COALESCE(elem->>'id', '')
  LOOP
    v_oid := TRIM(COALESCE(v_patch->>'id', ''));
    IF v_oid = '' THEN CONTINUE; END IF;

    SELECT * INTO v_ord FROM orders WHERE id = v_oid FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;

    v_new_status := COALESCE(NULLIF(TRIM(v_patch->>'status'), ''), v_ord.status);

    -- Enforce role & status transition matrix
    v_allowed := (
      v_new_status = v_ord.status
      OR (v_ord.status = 'pending' AND v_new_status IN ('accepted', 'rejected', 'cancelled'))
      OR (v_ord.status = 'accepted' AND v_new_status IN ('out_for_delivery', 'completed', 'cancelled'))
      OR (v_ord.status = 'out_for_delivery' AND v_new_status IN ('completed', 'cancelled', 'returned'))
      OR (v_ord.status = 'completed' AND v_new_status = 'returned' AND v_actor_role = 'owner')
    );
    IF NOT v_allowed THEN CONTINUE; END IF;

    IF v_ord.status = 'pending' AND v_new_status IN ('rejected', 'cancelled') AND NOT v_ord.promo_usage_released AND COALESCE(v_ord.promo_code, '') <> '' THEN
      UPDATE promo_redemptions SET released = TRUE, released_at = v_now WHERE order_id = v_oid AND released = FALSE;
      UPDATE promo_codes SET used_count = GREATEST(0, used_count - 1), updated_at = v_now WHERE UPPER(code) = UPPER(v_ord.promo_code);
      v_promo_released_any := TRUE;
    END IF;

    UPDATE orders SET
      status = v_new_status,
      packing_at = COALESCE(NULLIF(v_patch->>'packingAt', '')::timestamptz, packing_at),
      accepted_at = CASE WHEN v_new_status = 'accepted' AND accepted_at IS NULL THEN COALESCE(NULLIF(v_patch->>'acceptedAt', '')::timestamptz, v_now) ELSE accepted_at END,
      dispatched_at = CASE WHEN v_new_status = 'out_for_delivery' AND dispatched_at IS NULL THEN COALESCE(NULLIF(v_patch->>'dispatchedAt', '')::timestamptz, v_now) ELSE dispatched_at END,
      delivered_at = CASE WHEN v_new_status = 'completed' AND delivered_at IS NULL THEN COALESCE(NULLIF(v_patch->>'deliveredAt', '')::timestamptz, v_now) ELSE delivered_at END,
      completed_at = CASE WHEN v_new_status = 'completed' AND completed_at IS NULL THEN v_now ELSE completed_at END,
      cancelled_at = CASE WHEN v_new_status = 'cancelled' AND cancelled_at IS NULL THEN COALESCE(NULLIF(v_patch->>'cancelledAt', '')::timestamptz, v_now) ELSE cancelled_at END,
      rejected_at = CASE WHEN v_new_status = 'rejected' AND rejected_at IS NULL THEN v_now ELSE rejected_at END,
      returned_at = CASE WHEN v_new_status = 'returned' AND returned_at IS NULL THEN v_now ELSE returned_at END,
      promo_usage_released = CASE WHEN v_ord.status = 'pending' AND v_new_status IN ('rejected', 'cancelled') AND COALESCE(v_ord.promo_code, '') <> '' THEN TRUE ELSE promo_usage_released END,
      assigned_rider = CASE WHEN v_patch ? 'assignedRider' THEN NULLIF(v_patch->>'assignedRider', '') ELSE assigned_rider END,
      assigned_driver_id = CASE WHEN v_patch ? 'assignedDriverId' THEN NULLIF(v_patch->>'assignedDriverId', '') ELSE assigned_driver_id END,
      order_token = CASE WHEN v_patch ? 'orderToken' THEN NULLIF(v_patch->>'orderToken', '') ELSE order_token END,
      place = CASE WHEN v_patch ? 'place' THEN NULLIF(v_patch->>'place', '') ELSE place END,
      service_notes = CASE WHEN jsonb_typeof(v_patch->'serviceNotes') = 'array'
        THEN COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(v_patch->'serviceNotes') AS t(x)), service_notes)
        ELSE service_notes END,
      total_price = COALESCE(NULLIF(v_patch->>'totalPrice', '')::integer, total_price),
      subtotal_price = COALESCE(NULLIF(v_patch->>'subtotalPrice', '')::integer, subtotal_price),
      updated_at = v_now
    WHERE id = v_oid;

    IF v_new_status <> v_ord.status THEN
      INSERT INTO order_status_history (id, order_id, from_status, to_status, actor_role, actor_id, changed_at)
      VALUES ('osh_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16), v_oid, v_ord.status, v_new_status, v_actor_role, v_actor_id, v_now);
    END IF;

    IF v_new_status = 'completed' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'pid', product_id,
        'name', LEFT(name, 80),
        'cat', COALESCE(category, ''),
        'qty', quantity,
        'amount', price * quantity
      )), '[]'::jsonb)
      INTO v_ledger_items
      FROM order_items
      WHERE order_id = v_oid AND NOT out_of_stock;

      v_order_val := GREATEST(0, COALESCE((v_patch->>'totalPrice')::integer, v_ord.total_price)) + GREATEST(0, v_ord.delivery_charge);
      INSERT INTO sales_ledger (id, amount, at, items)
      VALUES (v_oid, v_order_val, COALESCE((v_patch->>'deliveredAt')::timestamptz, v_ord.delivered_at, v_now), v_ledger_items)
      ON CONFLICT (id) DO NOTHING;
    ELSIF v_new_status = 'returned' THEN
      DELETE FROM sales_ledger WHERE id = v_oid;
    END IF;

    v_changed_count := v_changed_count + 1;
  END LOOP;

  IF v_changed_count > 0 THEN
    v_ov := nextval('orders_ov_seq');
    IF v_promo_released_any THEN
      v_pv := nextval('orders_pv_seq');
    ELSE
      SELECT last_value INTO v_pv FROM orders_pv_seq;
    END IF;
  ELSE
    SELECT last_value INTO v_ov FROM orders_ov_seq;
    SELECT last_value INTO v_pv FROM orders_pv_seq;
  END IF;

  RETURN jsonb_build_object('ok', true, 'changed', v_changed_count, 'ov', COALESCE(v_ov, 0), 'pv', COALESCE(v_pv, 0));
END;
$$;

-- 9D. Atomic Mark Out-of-Stock & Cascade to Open Orders
CREATE OR REPLACE FUNCTION rpc_mark_out_of_stock(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id TEXT := COALESCE(TRIM(p_payload->>'orderId'), '');
  v_by TEXT := COALESCE(TRIM(p_payload->>'by'), 'manager');
  v_now TIMESTAMPTZ := COALESCE((p_payload->>'nowIso')::timestamptz, NOW());
  v_pids TEXT[];
  v_ord RECORD;
  v_target RECORD;
  v_active_left INTEGER;
  v_hold_products JSONB;
  v_affected_ids TEXT[] := ARRAY[]::TEXT[];
  v_ov BIGINT;
  v_gv BIGINT;
  v_pv BIGINT;
  v_promo_released BOOLEAN := FALSE;
BEGIN
  SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), ARRAY[]::TEXT[])
  INTO v_pids
  FROM jsonb_array_elements_text(COALESCE(p_payload->'productIds', '[]'::jsonb)) AS t(x);

  IF v_order_id = '' OR array_length(v_pids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'orderId and productIds are required.');
  END IF;

  SELECT * INTO v_ord FROM orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Order not found.');
  END IF;
  IF v_ord.status NOT IN ('pending', 'accepted', 'out_for_delivery') THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Order is already finished.');
  END IF;

  UPDATE products
  SET is_out_of_stock = TRUE,
      oos_count = oos_count + 1,
      updated_at = v_now
  WHERE id = ANY(v_pids);

  -- Lock & update primary order and every pending order referencing those products
  FOR v_target IN
    SELECT o.*
    FROM orders o
    WHERE (o.id = v_order_id OR o.status = 'pending')
      AND EXISTS (
        SELECT 1
        FROM order_items oi
        WHERE oi.order_id = o.id
          AND oi.product_id = ANY(v_pids)
          AND NOT oi.out_of_stock
      )
    ORDER BY o.id
    FOR UPDATE
  LOOP
    UPDATE order_items
    SET out_of_stock = TRUE, out_of_stock_at = v_now
    WHERE order_id = v_target.id AND product_id = ANY(v_pids) AND NOT out_of_stock;

    SELECT COUNT(*) INTO v_active_left FROM order_items WHERE order_id = v_target.id AND NOT out_of_stock;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'code', COALESCE(p.code, ''))), '[]'::jsonb)
    INTO v_hold_products
    FROM products p WHERE p.id = ANY(v_pids);

    IF v_active_left = 0 THEN
      IF v_target.status = 'pending' AND NOT v_target.promo_usage_released AND COALESCE(v_target.promo_code, '') <> '' THEN
        UPDATE promo_redemptions SET released = TRUE, released_at = v_now WHERE order_id = v_target.id AND released = FALSE;
        UPDATE promo_codes SET used_count = GREATEST(0, used_count - 1), updated_at = v_now WHERE UPPER(code) = UPPER(v_target.promo_code);
        v_promo_released := TRUE;
      END IF;

      UPDATE orders SET
        status = 'rejected',
        rejected_at = v_now,
        reject_reason = 'out_of_stock',
        promo_usage_released = CASE WHEN v_target.status = 'pending' AND COALESCE(v_target.promo_code, '') <> '' THEN TRUE ELSE promo_usage_released END,
        stock_hold = jsonb_build_object('products', v_hold_products, 'by', v_by, 'at', v_now),
        updated_at = v_now
      WHERE id = v_target.id;

      INSERT INTO order_status_history (id, order_id, from_status, to_status, actor_role, actor_id, note, changed_at)
      VALUES ('osh_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16), v_target.id, v_target.status, 'rejected', v_by, v_by, 'Declined due to out of stock', v_now);
    ELSE
      UPDATE orders SET
        total_price = GREATEST(0, COALESCE((SELECT SUM(price * quantity) FROM order_items WHERE order_id = v_target.id AND NOT out_of_stock), 0) - COALESCE(promo_discount, 0)),
        stock_hold = jsonb_build_object('products', v_hold_products, 'by', v_by, 'at', v_now),
        updated_at = v_now
      WHERE id = v_target.id;
    END IF;

    v_affected_ids := array_append(v_affected_ids, v_target.id);
  END LOOP;

  v_ov := nextval('orders_ov_seq');
  IF v_promo_released THEN
    v_pv := nextval('orders_pv_seq');
  ELSE
    SELECT last_value INTO v_pv FROM orders_pv_seq;
  END IF;

  UPDATE store_settings
  SET gv = gv + 1,
      updated_at = v_now
  WHERE id = 1
  RETURNING gv INTO v_gv;

  RETURN jsonb_build_object('ok', true, 'affectedOrderIds', to_jsonb(v_affected_ids), 'ov', COALESCE(v_ov, 1), 'gv', COALESCE(v_gv, 1), 'pv', COALESCE(v_pv, 0));
END;
$$;

-- 9E. Atomic Restock Product / Waiting Orders
CREATE OR REPLACE FUNCTION rpc_restock_orders(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_product_id TEXT := NULLIF(TRIM(p_payload->>'productId'), '');
  v_by TEXT := COALESCE(TRIM(p_payload->>'by'), 'manager');
  v_now TIMESTAMPTZ := COALESCE((p_payload->>'nowIso')::timestamptz, NOW());
  v_order_ids TEXT[];
  v_pids_to_enable TEXT[] := ARRAY[]::TEXT[];
  v_pid TEXT;
  v_ord RECORD;
  v_updated_orders TEXT[] := ARRAY[]::TEXT[];
  v_ov BIGINT;
  v_gv BIGINT;
BEGIN
  IF v_product_id IS NOT NULL THEN
    FOR v_ord IN
      SELECT o.* FROM orders o
      WHERE o.status = 'rejected'
        AND o.reject_reason = 'out_of_stock'
        AND o.stock_hold IS NOT NULL
        AND NULLIF(o.stock_hold->>'restockedAt', '') IS NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(COALESCE(o.stock_hold->'products', '[]'::jsonb)) AS hp
          WHERE hp->>'id' = v_product_id
        )
      ORDER BY o.id
      FOR UPDATE
    LOOP
      UPDATE orders SET
        stock_hold = stock_hold || jsonb_build_object('restockedAt', v_now),
        service_notes = array_append(service_notes, 'Restocked by ' || v_by || ': customer informed'),
        updated_at = v_now
      WHERE id = v_ord.id;
      v_updated_orders := array_append(v_updated_orders, v_ord.id);
    END LOOP;

    UPDATE products SET is_out_of_stock = FALSE, updated_at = v_now WHERE id = v_product_id;
  ELSE
    SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), ARRAY[]::TEXT[])
    INTO v_order_ids
    FROM jsonb_array_elements_text(COALESCE(p_payload->'orderIds', '[]'::jsonb)) AS t(x);

    FOR v_ord IN
      SELECT * FROM orders
      WHERE id = ANY(v_order_ids)
        AND status = 'rejected'
        AND reject_reason = 'out_of_stock'
        AND stock_hold IS NOT NULL
        AND NULLIF(stock_hold->>'restockedAt', '') IS NULL
      ORDER BY id
      FOR UPDATE
    LOOP
      FOR v_pid IN
        SELECT hp->>'id' FROM jsonb_array_elements(COALESCE(v_ord.stock_hold->'products', '[]'::jsonb)) AS hp
      LOOP
        IF v_pid IS NOT NULL AND NOT (v_pid = ANY(v_pids_to_enable)) THEN
          v_pids_to_enable := array_append(v_pids_to_enable, v_pid);
        END IF;
      END LOOP;

      UPDATE orders SET
        stock_hold = stock_hold || jsonb_build_object('restockedAt', v_now),
        service_notes = array_append(service_notes, 'Restocked by ' || v_by || ': customer informed'),
        updated_at = v_now
      WHERE id = v_ord.id;
      v_updated_orders := array_append(v_updated_orders, v_ord.id);
    END LOOP;

    FOR v_pid IN SELECT unnest(v_pids_to_enable) LOOP
      IF NOT EXISTS (
        SELECT 1 FROM orders o
        WHERE o.status = 'rejected'
          AND o.reject_reason = 'out_of_stock'
          AND o.stock_hold IS NOT NULL
          AND NULLIF(o.stock_hold->>'restockedAt', '') IS NULL
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(o.stock_hold->'products', '[]'::jsonb)) AS hp
            WHERE hp->>'id' = v_pid
          )
      ) THEN
        UPDATE products SET is_out_of_stock = FALSE, updated_at = v_now WHERE id = v_pid;
      END IF;
    END LOOP;
  END IF;

  v_ov := nextval('orders_ov_seq');
  UPDATE store_settings
  SET gv = gv + 1, updated_at = v_now
  WHERE id = 1
  RETURNING gv INTO v_gv;

  RETURN jsonb_build_object('ok', true, 'restockedOrderIds', to_jsonb(v_updated_orders), 'ov', COALESCE(v_ov, 1), 'gv', COALESCE(v_gv, 1));
END;
$$;

-- 9F. Atomic Payment Settlement (Supports both single orderId and batch orderIds[])
CREATE OR REPLACE FUNCTION rpc_settle_payment(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_single_id TEXT := COALESCE(TRIM(p_payload->>'orderId'), '');
  v_payment JSONB := p_payload->'payment';
  v_now TIMESTAMPTZ := COALESCE((p_payload->>'nowIso')::timestamptz, NOW());
  v_order_ids TEXT[] := ARRAY[]::TEXT[];
  v_ord RECORD;
  v_found_count INTEGER := 0;
  v_settled_count INTEGER := 0;
  v_first_payment JSONB := NULL;
  v_ov BIGINT;
BEGIN
  IF jsonb_typeof(p_payload->'orderIds') = 'array' THEN
    SELECT COALESCE(array_agg(DISTINCT TRIM(elem) ORDER BY TRIM(elem)), ARRAY[]::TEXT[])
    INTO v_order_ids
    FROM jsonb_array_elements_text(p_payload->'orderIds') AS t(elem)
    WHERE COALESCE(TRIM(elem), '') <> '';
  ELSIF v_single_id <> '' THEN
    v_order_ids := ARRAY[v_single_id];
  END IF;

  IF array_length(v_order_ids, 1) IS NULL OR v_payment IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'orderId and payment are required.');
  END IF;

  FOR v_ord IN
    SELECT * FROM orders
    WHERE id = ANY(v_order_ids)
    ORDER BY id
    FOR UPDATE
  LOOP
    v_found_count := v_found_count + 1;
    IF v_ord.payment IS NOT NULL AND (v_ord.payment->>'status') = 'paid' THEN
      IF v_first_payment IS NULL THEN
        v_first_payment := v_ord.payment;
      END IF;
      CONTINUE;
    END IF;
    UPDATE orders SET payment = v_payment, updated_at = v_now WHERE id = v_ord.id;
    v_settled_count := v_settled_count + 1;
  END LOOP;

  IF v_found_count = 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Order not found.');
  END IF;

  IF v_settled_count = 0 THEN
    RETURN jsonb_build_object('ok', true, 'alreadyPaid', true, 'settledCount', 0, 'payment', v_first_payment);
  END IF;

  v_ov := nextval('orders_ov_seq');
  RETURN jsonb_build_object('ok', true, 'alreadyPaid', false, 'settledCount', v_settled_count, 'ov', COALESCE(v_ov, 1));
END;
$$;

-- Lock down RPC execution strictly to backend service_role
REVOKE ALL ON FUNCTION rpc_place_customer_order(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_place_customer_order(JSONB) TO service_role;

REVOKE ALL ON FUNCTION rpc_customer_edit_or_cancel_order(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_customer_edit_or_cancel_order(JSONB) TO service_role;

REVOKE ALL ON FUNCTION rpc_staff_update_orders(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_staff_update_orders(JSONB) TO service_role;

REVOKE ALL ON FUNCTION rpc_mark_out_of_stock(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_mark_out_of_stock(JSONB) TO service_role;

REVOKE ALL ON FUNCTION rpc_restock_orders(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_restock_orders(JSONB) TO service_role;

REVOKE ALL ON FUNCTION rpc_settle_payment(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_settle_payment(JSONB) TO service_role;

-- 9G. Synchronize orders_order_number_seq after JSON backfill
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

-- 9H. Synchronize runtime sequences (order_number, ov, pv) monotonically
CREATE OR REPLACE FUNCTION rpc_sync_runtime_seqs(
  p_min_order BIGINT DEFAULT 0,
  p_min_ov BIGINT DEFAULT 0,
  p_min_pv BIGINT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_max_order BIGINT := 0;
  v_next_order BIGINT := 1;
  v_st_ov BIGINT := 0;
  v_st_pv BIGINT := 0;
  v_cur_ov BIGINT := 1;
  v_cur_pv BIGINT := 1;
  v_target_ov BIGINT := 0;
  v_target_pv BIGINT := 0;
BEGIN
  SELECT COALESCE(MAX(order_number), 0) INTO v_max_order FROM orders;
  v_max_order := GREATEST(v_max_order, COALESCE(p_min_order, 0));
  IF v_max_order <= 0 THEN
    v_next_order := setval('orders_order_number_seq', 1, false);
  ELSE
    v_next_order := setval('orders_order_number_seq', v_max_order, true);
  END IF;

  SELECT COALESCE(ov, 0), COALESCE(pv, 0) INTO v_st_ov, v_st_pv FROM store_settings WHERE id = 1;
  SELECT COALESCE(last_value, 1) INTO v_cur_ov FROM orders_ov_seq;
  SELECT COALESCE(last_value, 1) INTO v_cur_pv FROM orders_pv_seq;

  v_target_ov := GREATEST(COALESCE(v_st_ov, 0), COALESCE(p_min_ov, 0), CASE WHEN v_cur_ov > 1 THEN v_cur_ov ELSE 0 END);
  v_target_pv := GREATEST(COALESCE(v_st_pv, 0), COALESCE(p_min_pv, 0), CASE WHEN v_cur_pv > 1 THEN v_cur_pv ELSE 0 END);

  IF v_target_ov > 0 THEN
    v_cur_ov := setval('orders_ov_seq', GREATEST(1, v_target_ov), true);
  END IF;
  IF v_target_pv > 0 THEN
    v_cur_pv := setval('orders_pv_seq', GREATEST(1, v_target_pv), true);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'maxOrderNumber', v_max_order,
    'lastValue', v_next_order,
    'ov', v_target_ov,
    'pv', v_target_pv
  );
END;
$$;

REVOKE ALL ON FUNCTION rpc_sync_runtime_seqs(BIGINT, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_sync_runtime_seqs(BIGINT, BIGINT, BIGINT) TO service_role;

-- Ensure backend service_role has full access to all tables and sequences in public
-- while anon and authenticated remain locked out by default-deny RLS.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Migration 004: Defense-in-Depth RLS, Privilege Revocation & Storage Lockdown
-- Safe and idempotent to run in Supabase SQL Editor.
--
-- Architecture: All browser/client traffic goes through the Express backend,
-- which authenticates requests with server-side sessions and talks to Supabase
-- exclusively using SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS).
-- Direct PostgREST / Storage write access via `anon` or `authenticated` is
-- denied by default across every table, sequence, function, and private bucket.
-- ============================================================================

-- 1. Enable RLS on EVERY table in the `public` schema (including any future tables)
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', rec.tablename);
  END LOOP;
END $$;

-- 2. Revoke direct table, sequence, and routine privileges from PUBLIC, anon, authenticated
REVOKE ALL ON SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Ensure future tables/sequences/functions inherit the same default-deny posture
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- Ensure service_role retains full server-side access
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- 3. Drop any accidentally permissive anon/authenticated policies on public tables
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (roles @> ARRAY['anon']::name[] OR roles @> ARRAY['authenticated']::name[] OR roles @> ARRAY['public']::name[])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 4. Lock down Supabase Storage buckets:
--    - `profile-photos` and `ops-backups` MUST be private (service_role only).
--    - `product-images` and `og-cache` allow public GET display only; writes require service_role.
UPDATE storage.buckets
SET public = false
WHERE id IN ('profile-photos', 'ops-backups');

UPDATE storage.buckets
SET public = true
WHERE id IN ('product-images', 'og-cache');

-- Remove any permissive write policies on our buckets for anon/authenticated
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        policyname ILIKE '%profile-photos%'
        OR policyname ILIKE '%ops-backups%'
        OR policyname ILIKE '%product-images%'
        OR policyname ILIKE '%og-cache%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects;', pol.policyname);
  END LOOP;
END $$;

-- Explicit read-only policy for public catalog & OpenGraph preview buckets only
CREATE POLICY "Public read-only product-images and og-cache"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id IN ('product-images', 'og-cache'));

-- 5. Verification summary (returns 0 rows with rls_enabled = false when fully locked down)
SELECT
  tablename,
  rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND rowsecurity = false;

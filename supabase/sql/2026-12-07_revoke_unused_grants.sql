-- Essential Space — defense-in-depth cleanup (2026-12-07)
--
-- The app talks to Postgres only through Prisma (service connection), never
-- through PostgREST with the anon/authenticated roles. SELECT/INSERT/UPDATE/
-- DELETE were already revoked from those roles, but TRUNCATE, TRIGGER and
-- REFERENCES were left behind. TRUNCATE in particular is NOT subject to RLS.
--
-- The storage meter no longer calls get_cards_disk_size() (it returned the
-- size of the whole Card table — every user's data), so it is dropped.
--
-- Safe to run more than once. Run in the Supabase SQL editor.

BEGIN;

REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE
  public."Card",
  public."Category",
  public."UserProfile",
  public."_prisma_migrations"
FROM anon, authenticated;

-- Make sure future tables created by the postgres role don't regain them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.get_cards_disk_size() FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.get_cards_disk_size();

COMMIT;

-- Verify (should return no rows):
-- SELECT table_name, grantee, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated');

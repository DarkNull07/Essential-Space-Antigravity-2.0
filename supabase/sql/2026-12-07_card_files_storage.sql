-- Essential Space — move image/file bytes out of Postgres (2026-12-07)
--
-- IMAGE/FILE cards used to keep their bytes as base64 data URLs inside
-- "Card".content. They now live in a private Storage bucket and the card
-- stores a reference: content = 'sb:<userId>/<uuid>'.
--
-- Access model (no service-role key needed at runtime):
--   * the bucket is private; objects are only reachable through the API
--   * each signed-in user can read / create / delete objects in the folder
--     named after their own auth uid, nothing else
--   * new uploads are refused once the user's total usage is at or over the
--     quota (keep 50 MB in sync with STORAGE_QUOTA_MB in src/lib/limits.ts)
--   * per-file size is capped by the bucket (20 MB = MAX_UPLOAD_BYTES)
--
-- Safe to run more than once.

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('card-files', 'card-files', false, 20971520)
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = EXCLUDED.file_size_limit;

-- Bytes used by the CALLING user: stored objects + every card row.
-- No parameter on purpose, so it can't be used to probe other users.
CREATE OR REPLACE FUNCTION public.es_storage_used()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    COALESCE((
      SELECT SUM((o.metadata->>'size')::bigint)
      FROM storage.objects o
      WHERE o.bucket_id = 'card-files'
        AND o.name LIKE auth.uid()::text || '/%'
    ), 0)
    +
    COALESCE((
      SELECT SUM(octet_length(c.content)
                 + COALESCE(octet_length(c.title), 0)
                 + COALESCE(octet_length(c.metadata::text), 0))
      FROM public."Card" c
      WHERE c."userId" = auth.uid()::text
    ), 0)
$$;

REVOKE ALL ON FUNCTION public.es_storage_used() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_storage_used() TO authenticated;

DROP POLICY IF EXISTS "es card-files read own" ON storage.objects;
DROP POLICY IF EXISTS "es card-files insert own" ON storage.objects;
DROP POLICY IF EXISTS "es card-files delete own" ON storage.objects;

CREATE POLICY "es card-files read own" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'card-files' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "es card-files insert own" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'card-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND public.es_storage_used() < 50 * 1024 * 1024
  );

CREATE POLICY "es card-files delete own" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'card-files' AND (storage.foldername(name))[1] = auth.uid()::text);

COMMIT;

-- Heartbeat rows written by /api/keepalive so Supabase (Free plan) does not
-- pause the project for inactivity. Holds no user data; old rows are deleted.
CREATE TABLE "KeepAlive" (
    "id" SERIAL NOT NULL,
    "source" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeepAlive_pkey" PRIMARY KEY ("id")
);

-- Only the server (Prisma) touches this table: RLS on, no policies, no grants.
ALTER TABLE "KeepAlive" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "KeepAlive" FROM anon, authenticated;
    REVOKE ALL ON SEQUENCE "KeepAlive_id_seq" FROM anon, authenticated;
  END IF;
END $$;

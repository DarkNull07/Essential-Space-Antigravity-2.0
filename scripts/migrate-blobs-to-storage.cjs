// One-off: move IMAGE/FILE bytes still stored as data URLs in "Card".content
// into the private "card-files" Storage bucket, replacing content with
// `sb:<userId>/<uuid>`. Idempotent (only touches rows that start with data:).
//
//   node --env-file=.env scripts/migrate-blobs-to-storage.cjs [--dry-run]
//
// Needs DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
const { randomUUID } = require("crypto");
const { PrismaClient } = require("@prisma/client");
const { createClient } = require("@supabase/supabase-js");

const BUCKET = "card-files";
const dryRun = process.argv.includes("--dry-run");

(async () => {
  const prisma = new PrismaClient();
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const ids = await prisma.card.findMany({
    where: { type: { in: ["IMAGE", "FILE"] }, content: { startsWith: "data:" } },
    select: { id: true },
  });
  console.log(`${ids.length} card(s) to migrate${dryRun ? " (dry run)" : ""}`);

  let moved = 0;
  for (const { id } of ids) {
    const card = await prisma.card.findUnique({ where: { id }, select: { userId: true, content: true, metadata: true } });
    const m = card.content.match(/^data:([^;,]*)((?:;[\w=.+-]+)*?)(;base64)?,(.*)$/s);
    if (!m) { console.warn(`skip ${id}: not a data URL`); continue; }
    const [, rawMime, , isBase64, payload] = m;
    const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? rawMime : "application/octet-stream";
    const bytes = isBase64 ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload), "utf8");
    const path = `${card.userId}/${randomUUID()}`;
    if (dryRun) { console.log(`would move ${id} (${bytes.length} B, ${mimeType})`); continue; }

    const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: mimeType, upsert: false });
    if (error) { console.error(`upload failed for ${id}: ${error.message}`); continue; }

    const metadata = { ...(card.metadata && typeof card.metadata === "object" ? card.metadata : {}), size: bytes.length, mimeType };
    // Only swap if the row wasn't edited meanwhile.
    const res = await prisma.card.updateMany({ where: { id, content: card.content }, data: { content: `sb:${path}`, metadata } });
    if (res.count === 0) {
      await supabase.storage.from(BUCKET).remove([path]);
      console.warn(`skip ${id}: changed during migration`);
      continue;
    }
    moved++;
    console.log(`moved ${id} → ${path} (${bytes.length} B)`);
  }

  console.log(`done: ${moved} moved`);
  await prisma.$disconnect();
})().catch((err) => { console.error(err); process.exit(1); });

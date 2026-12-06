import "server-only";
import { randomUUID } from "crypto";
import prisma from "@/lib/db";
import { createClient } from "@/lib/supabase/server";
import { STORAGE_BUCKET, STORAGE_REF_PREFIX } from "@/lib/limits";

// Image/file bytes live in the private "card-files" bucket under
// `<userId>/<uuid>`; the card row stores `sb:<path>`. Every Storage call here
// runs AS THE SIGNED-IN USER (cookie session), so the bucket's RLS policies —
// own folder only, quota on insert — apply to the server exactly as they do
// to the browser. Older rows may still hold a `data:` URL; both are supported.

const PATH_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/i;

export function isStorageRef(content: string | null | undefined): boolean {
  return typeof content === "string" && content.startsWith(STORAGE_REF_PREFIX);
}

// A card whose bytes live in Storage. The type check matters: a TEXT note
// can legitimately start with "sb:" and must never be treated as a file
// (copied, deleted from Storage, …).
export function isStoredFile(card: { type: string; content: string | null | undefined }): boolean {
  return (card.type === "IMAGE" || card.type === "FILE") && isStorageRef(card.content);
}

export function refToPath(content: string) {
  return content.slice(STORAGE_REF_PREFIX.length);
}

export function pathToRef(path: string) {
  return STORAGE_REF_PREFIX + path;
}

export function isOwnPath(userId: string, path: string) {
  return PATH_RE.test(path) && path.startsWith(`${userId}/`);
}

export function newPath(userId: string) {
  return `${userId}/${randomUUID()}`;
}

export type StoredObject = { size: number; mimeType: string };

// Authoritative size/type of an uploaded object (never trust client metadata).
export async function getStoredObject(path: string): Promise<StoredObject | null> {
  const rows = await prisma.$queryRaw<{ size: string | null; mimetype: string | null }[]>`
    SELECT metadata->>'size' AS size, metadata->>'mimetype' AS mimetype
    FROM storage.objects
    WHERE bucket_id = ${STORAGE_BUCKET} AND name = ${path}
    LIMIT 1`;
  if (!rows[0]) return null;
  return {
    size: Number(rows[0].size ?? 0),
    mimeType: rows[0].mimetype || "application/octet-stream",
  };
}

// Bytes held in Storage by one user.
export async function storedBytes(userId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ bytes: bigint | number | null }[]>`
    SELECT COALESCE(SUM((metadata->>'size')::bigint), 0)::bigint AS bytes
    FROM storage.objects
    WHERE bucket_id = ${STORAGE_BUCKET} AND name LIKE ${userId + "/%"}`;
  return Number(rows[0]?.bytes ?? 0);
}

export function parseDataUrl(dataUrl: string): { mimeType: string; bytes: Buffer } | null {
  const match = dataUrl.match(/^data:([^;,]*)((?:;[\w=.+-]+)*?)(;base64)?,(.*)$/s);
  if (!match) return null;
  const [, rawMime, , isBase64, payload] = match;
  const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? rawMime : "application/octet-stream";
  const bytes = isBase64
    ? Buffer.from(payload, "base64")
    : Buffer.from(decodeURIComponent(payload), "utf8");
  return { mimeType, bytes };
}

export async function uploadBytes(userId: string, bytes: Buffer, mimeType: string): Promise<string> {
  const supabase = await createClient();
  const path = newPath(userId);
  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, bytes, { contentType: mimeType, upsert: false });
  if (error) throw storageError(error);
  return path;
}

export async function copyObject(userId: string, fromPath: string): Promise<string> {
  const supabase = await createClient();
  const path = newPath(userId);
  const { error } = await supabase.storage.from(STORAGE_BUCKET).copy(fromPath, path);
  if (error) throw storageError(error);
  return path;
}

// Best effort: a failed delete only leaves an orphan, which is swept later.
export async function removeObjects(paths: string[]) {
  if (paths.length === 0) return;
  try {
    const supabase = await createClient();
    for (let i = 0; i < paths.length; i += 500) {
      const { error } = await supabase.storage.from(STORAGE_BUCKET).remove(paths.slice(i, i + 500));
      if (error) console.error("[storage] remove failed:", error.message);
    }
  } catch (err) {
    console.error("[storage] remove failed:", err);
  }
}

// Delete objects in the user's folder that no card points at any more
// (e.g. an upload whose card was never created). `minAgeMinutes` protects
// uploads that are still on their way to becoming a card.
export async function sweepOrphans(userId: string, minAgeMinutes = 60) {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    SELECT o.name FROM storage.objects o
    WHERE o.bucket_id = ${STORAGE_BUCKET}
      AND o.name LIKE ${userId + "/%"}
      AND o.created_at < now() - make_interval(mins => ${minAgeMinutes}::int)
      AND NOT EXISTS (
        SELECT 1 FROM public."Card" c
        WHERE c."userId" = ${userId}
          AND c.type IN ('IMAGE', 'FILE')
          AND c.content = ${STORAGE_REF_PREFIX} || o.name
      )`;
  await removeObjects(rows.map((r) => r.name));
  return rows.length;
}

export async function allObjectPaths(userId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    SELECT name FROM storage.objects
    WHERE bucket_id = ${STORAGE_BUCKET} AND name LIKE ${userId + "/%"}`;
  return rows.map((r) => r.name);
}

export async function signedUrl(path: string, opts: { download?: string } = {}) {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(path, 3600, opts.download ? { download: opts.download } : undefined);
  if (error || !data?.signedUrl) throw storageError(error);
  return data.signedUrl;
}

// Storage refuses inserts once the quota is used up (RLS on storage.objects).
export class StorageQuotaError extends Error {}

function storageError(error: any): Error {
  const msg = String(error?.message || error || "Storage error");
  if (/row-level security|violates|unauthori[sz]ed|403/i.test(msg)) {
    return new StorageQuotaError(msg);
  }
  return new Error(msg);
}

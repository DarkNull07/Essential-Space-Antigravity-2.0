"use server";

import { randomUUID } from "crypto";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import prisma from "@/lib/db";
import type { ActionResult } from "@/lib/action-result";
import { getAuthUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { encrypt, decrypt } from "@/lib/crypto";
import { stripHashtags } from "@/lib/utils";
import { isBlobType, toClientCard, type ClientCard } from "@/lib/queries";
import {
  StorageQuotaError,
  allObjectPaths,
  copyObject,
  getStoredObject,
  isOwnPath,
  isStorageRef,
  isStoredFile,
  parseDataUrl,
  pathToRef,
  refToPath,
  removeObjects,
  storedBytes,
  sweepOrphans,
  uploadBytes,
} from "@/lib/storage";
import {
  CARD_TYPES,
  THEMES,
  MAX_CONTENT_CHARS,
  MAX_TITLE_CHARS,
  MAX_CATEGORY_NAME_CHARS,
  MAX_METADATA_CHARS,
  STORAGE_QUOTA_MB,
  type CardTypeName,
} from "@/lib/limits";

// NOTE: actions deliberately do NOT call revalidatePath("/"). The dashboard
// keeps its own client state and applies every change optimistically; a
// revalidation made each mutation re-run auth + both page queries and ship
// the whole workspace back in the action response, then clobber local state.

// ─── Errors ──────────────────────────────────────────────────────────────────

// Errors whose message is safe and useful to show the user. Anything else
// (Prisma, network) is logged and replaced by a generic message.
class UserError extends Error {}

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof UserError) return { ok: false, error: err.message };
    console.error("[action]", err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// ─── Validation helpers ──────────────────────────────────────────────────────

function assertCardType(type: unknown): asserts type is CardTypeName {
  if (typeof type !== "string" || !(CARD_TYPES as readonly string[]).includes(type)) {
    throw new UserError("Invalid card type");
  }
}

function assertContent(content: unknown): asserts content is string {
  if (typeof content !== "string") throw new UserError("Invalid card content");
  if (content.length > MAX_CONTENT_CHARS) {
    throw new UserError(`Item is too large (max ${(MAX_CONTENT_CHARS / 1024 / 1024).toFixed(1)} MB)`);
  }
}

function cleanTitle(title: unknown): string | null {
  if (typeof title !== "string") return null;
  const t = title.trim();
  return t ? t.slice(0, MAX_TITLE_CHARS) : null;
}

function cleanCategoryName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) throw new UserError("Category name is required");
  const n = name.trim();
  if (n.length > MAX_CATEGORY_NAME_CHARS) {
    throw new UserError(`Category name is too long (max ${MAX_CATEGORY_NAME_CHARS} characters)`);
  }
  return n;
}

function cleanMetadata(metadata: unknown): any {
  if (metadata === undefined || metadata === null) return null;
  if (typeof metadata !== "object" || Array.isArray(metadata)) throw new UserError("Invalid metadata");
  if (JSON.stringify(metadata).length > MAX_METADATA_CHARS) throw new UserError("Card details are too large");
  return metadata;
}

function assertIdList(ids: unknown): asserts ids is string[] {
  if (!Array.isArray(ids) || ids.length > 5000 || ids.some((id) => typeof id !== "string")) {
    throw new UserError("Invalid id list");
  }
}

// Image/file cards must carry a data URL; anything else (javascript:, http:)
// is rejected so it can never end up in an href/src.
function assertBlobContent(content: string) {
  if (!/^data:[\w.+-]+\/[\w.+-]+(;[\w=.+-]+)*(;base64)?,/i.test(content)) {
    throw new UserError("Invalid file data");
  }
}

async function assertOwnsCategory(userId: string, categoryId: string | null | undefined) {
  if (!categoryId) return;
  const owned = await prisma.category.count({ where: { id: categoryId, userId } });
  if (owned === 0) throw new UserError("Category not found or unauthorized");
}

// Card rows (notes, links, keys, legacy inline images) + files in Storage.
// Same formula as public.es_storage_used() in the Storage SQL.
async function userStorageBytes(userId: string): Promise<number> {
  const [rows, stored] = await Promise.all([
    prisma.$queryRaw<{ bytes: bigint | number | null }[]>`
      SELECT COALESCE(SUM(
        octet_length("content")
        + COALESCE(octet_length("title"), 0)
        + COALESCE(octet_length("metadata"::text), 0)
      ), 0)::bigint AS bytes
      FROM "Card" WHERE "userId" = ${userId}`,
    storedBytes(userId),
  ]);
  return Number(rows[0]?.bytes ?? 0) + stored;
}

const QUOTA_BYTES = STORAGE_QUOTA_MB * 1024 * 1024;
const QUOTA_MESSAGE = `Storage limit reached (${STORAGE_QUOTA_MB} MB). Delete some images or files first.`;

async function assertWithinQuota(userId: string, incomingBytes: number) {
  const used = await userStorageBytes(userId);
  if (used + incomingBytes > QUOTA_BYTES) throw new UserError(QUOTA_MESSAGE);
}

// Turn the content of an IMAGE/FILE card into a Storage reference.
//  - `sb:<path>`: the browser already uploaded it; verify it is the caller's,
//    exists, isn't used by another card, and fits the quota.
//  - `data:` URL: small inline payload (edited text file, old backup) —
//    upload it from here.
// Size/type always come from Storage, never from client metadata.
async function storeBlob(userId: string, content: string, metadata: any): Promise<{ content: string; metadata: any }> {
  const base = metadata && typeof metadata === "object" ? metadata : {};

  if (isStorageRef(content)) {
    const path = refToPath(content);
    if (!isOwnPath(userId, path)) throw new UserError("Invalid file reference");
    const [obj, inUse] = await Promise.all([
      getStoredObject(path),
      prisma.card.count({ where: { userId, content } }),
    ]);
    if (!obj) throw new UserError("Upload not found. Please try again.");
    if (inUse > 0) throw new UserError("Invalid file reference");
    if ((await userStorageBytes(userId)) > QUOTA_BYTES) {
      await removeObjects([path]);
      throw new UserError(QUOTA_MESSAGE);
    }
    return { content, metadata: { ...base, size: obj.size, mimeType: obj.mimeType } };
  }

  assertBlobContent(content);
  const parsed = parseDataUrl(content);
  if (!parsed) throw new UserError("Invalid file data");
  await assertWithinQuota(userId, parsed.bytes.byteLength);
  try {
    const path = await uploadBytes(userId, parsed.bytes, parsed.mimeType);
    return {
      content: pathToRef(path),
      metadata: { ...base, size: parsed.bytes.byteLength, mimeType: parsed.mimeType },
    };
  } catch (err) {
    if (err instanceof StorageQuotaError) throw new UserError(QUOTA_MESSAGE);
    throw err;
  }
}

function isYouTubeUrl(url: string) {
  try {
    const host = new URL(url).hostname.replace(/^www\.|^m\./, "");
    return host === "youtube.com" || host === "youtu.be" || host === "music.youtube.com";
  } catch {
    return false;
  }
}

async function fetchYouTubeOEmbedData(url: string): Promise<{ title: string; author_name: string } | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      { signal: AbortSignal.timeout(3000) }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      title: data && typeof data.title === "string" ? data.title : "",
      author_name: data && typeof data.author_name === "string" ? data.author_name : "",
    };
  } catch (err) {
    console.error("Server-side YouTube oEmbed fetch failed:", err);
    return null;
  }
}

// Fill in description/title for YouTube links when the user left them blank.
async function enrichYouTube(content: string, title: string | null, metadata: any) {
  if (!isYouTubeUrl(content)) return { title, metadata };
  const incoming = metadata || {};
  const desc = incoming.description;
  if (typeof desc === "string" && desc.trim()) return { title, metadata };

  const oEmbed = await fetchYouTubeOEmbedData(content);
  if (!oEmbed) return { title, metadata };
  return {
    title: title || oEmbed.author_name || null,
    metadata: { ...incoming, description: stripHashtags(oEmbed.title) },
  };
}

// ─── Categories ──────────────────────────────────────────────────────────────

export async function createCategory(name: string, parentId?: string): Promise<ActionResult<{ id: string; name: string; order: number; parentId: string | null }>> {
  return run(async () => {
    const user = await getAuthUser();
    const cleanName = cleanCategoryName(name);

    if (parentId) {
      const parent = await prisma.category.findFirst({
        where: { id: parentId, userId: user.id },
        select: { parentId: true },
      });
      if (!parent) {
        throw new UserError("Parent category not found or unauthorized");
      }
      if (parent.parentId) {
        throw new UserError("Cannot create a subcategory under an existing subcategory (maximum 2-level hierarchy exceeded)");
      }
    }

    const count = await prisma.category.count({
      where: { userId: user.id, parentId: parentId || null },
    });

    try {
      return await prisma.category.create({
        data: { name: cleanName, order: count, userId: user.id, parentId: parentId || null },
        select: { id: true, name: true, order: true, parentId: true },
      });
    } catch (err: any) {
      if (err?.code === "P2002") throw new UserError("A category with this name already exists here.");
      throw err;
    }
  });
}

export async function updateCategoriesOrder(categoryIds: string[]) {
  const user = await getAuthUser();
  assertIdList(categoryIds);

  await prisma.$transaction(
    categoryIds.map((id, index) =>
      prisma.category.updateMany({ where: { id, userId: user.id }, data: { order: index } })
    )
  );
}

// Deletes a category (subcategories cascade, cards become uncategorized).
// Returns every removed category id so the client can update its state.
export async function deleteCategory(id: string) {
  const user = await getAuthUser();

  const subcategories = await prisma.category.findMany({
    where: { parentId: id, userId: user.id },
    select: { id: true },
  });
  await prisma.category.delete({ where: { id, userId: user.id } });

  return { deletedIds: [id, ...subcategories.map((c) => c.id)] };
}

export async function renameCategory(id: string, name: string): Promise<ActionResult<{ id: string; name: string }>> {
  return run(async () => {
    const user = await getAuthUser();
    const cleanName = cleanCategoryName(name);

    try {
      const result = await prisma.category.updateMany({
        where: { id, userId: user.id },
        data: { name: cleanName },
      });
      if (result.count === 0) throw new UserError("Category not found or unauthorized");
    } catch (err: any) {
      if (err?.code === "P2002") throw new UserError("A category with this name already exists here.");
      throw err;
    }

    return { id, name: cleanName };
  });
}

// ─── Cards ───────────────────────────────────────────────────────────────────

// Large values (data URLs, long notes) are passed inside an OBJECT argument.
// React's server-action decoder counts every string inside a multi-element
// argument list toward a fixed 1,000,000-character limit ("Maximum array
// nesting exceeded"), which Next.js does not let us raise. Strings nested in
// an object are not counted, so object arguments allow uploads up to the
// bodySizeLimit configured in next.config.ts.
export type CreateCardInput = {
  type: CardTypeName;
  content: string;
  categoryId: string | null;
  title?: string;
  metadata?: any;
};

export type UpdateCardInput = {
  content: string;
  title?: string | null;
  metadata?: any;
};

export async function createCard(input: CreateCardInput): Promise<ActionResult<ClientCard>> {
  return run(async () => {
    if (!input || typeof input !== "object") throw new UserError("Invalid card");
    const { type, content, title, metadata } = input;
    const categoryId = input.categoryId ?? null;
    const user = await getAuthUser();
    assertCardType(type);
    assertContent(content);
    let finalMetadata = cleanMetadata(metadata);
    let finalTitle = cleanTitle(title);

    await assertOwnsCategory(user.id, categoryId);

    let finalContent = type === "API_KEY" ? encrypt(content) : content;
    if (isBlobType(type)) {
      ({ content: finalContent, metadata: finalMetadata } = await storeBlob(user.id, content, finalMetadata));
    }

    if (type === "LINK") {
      ({ title: finalTitle, metadata: finalMetadata } = await enrichYouTube(content, finalTitle, finalMetadata));
    }

    const count = await prisma.card.count({ where: { userId: user.id, categoryId } });

    const card = await prisma.card.create({
      data: {
        type,
        content: finalContent,
        title: finalTitle,
        metadata: finalMetadata ?? undefined,
        order: count,
        categoryId,
        userId: user.id,
      },
    });

    return toClientCard(card);
  });
}

export async function updateCardsOrder(cardIds: string[]) {
  const user = await getAuthUser();
  assertIdList(cardIds);

  await prisma.$transaction(
    cardIds.map((id, index) =>
      prisma.card.updateMany({ where: { id, userId: user.id }, data: { order: index } })
    )
  );
}

export async function moveCardToCategory(cardId: string, categoryId: string | null): Promise<ActionResult<ClientCard>> {
  return run(async () => {
    const user = await getAuthUser();
    // The destination must belong to the caller too (previously unchecked).
    await assertOwnsCategory(user.id, categoryId);

    const count = await prisma.card.count({ where: { userId: user.id, categoryId } });

    const card = await prisma.card.update({
      where: { id: cardId, userId: user.id },
      data: { categoryId, order: count },
    });

    return toClientCard(card);
  });
}

export async function duplicateCard(cardId: string, targetCategoryId?: string | null): Promise<ActionResult<ClientCard>> {
  return run(async () => {
    const user = await getAuthUser();

    const originalCard = await prisma.card.findFirst({
      where: { id: cardId, userId: user.id },
    });
    if (!originalCard) {
      throw new UserError("Card not found or unauthorized");
    }

    const finalCategoryId =
      targetCategoryId !== undefined ? targetCategoryId : originalCard.categoryId;
    await assertOwnsCategory(user.id, finalCategoryId);

    let content = originalCard.content;
    if (isStoredFile(originalCard)) {
      const obj = await getStoredObject(refToPath(content));
      if (!obj) throw new UserError("The original file is missing.");
      await assertWithinQuota(user.id, obj.size);
      try {
        content = pathToRef(await copyObject(user.id, refToPath(content)));
      } catch (err) {
        if (err instanceof StorageQuotaError) throw new UserError(QUOTA_MESSAGE);
        throw err;
      }
    } else if (isBlobType(originalCard.type)) {
      await assertWithinQuota(user.id, content.length);
    }

    const count = await prisma.card.count({
      where: { userId: user.id, categoryId: finalCategoryId },
    });

    const newCard = await prisma.card.create({
      data: {
        type: originalCard.type,
        content,
        title: originalCard.title,
        metadata: originalCard.metadata ?? undefined,
        order: count,
        categoryId: finalCategoryId,
        userId: user.id,
      },
    });

    return toClientCard(newCard);
  });
}

export async function deleteCard(id: string) {
  const user = await getAuthUser();
  const deleted = await prisma.card.delete({
    where: { id, userId: user.id },
    select: { type: true, content: true },
  });
  if (isStoredFile(deleted)) await removeObjects([refToPath(deleted.content)]);
  return { id };
}

// Update an existing card's content, title, and metadata.
// For IMAGE/FILE cards the client only holds a URL, so content is kept as-is
// unless a fresh data URL is supplied (e.g. editing a text file).
export async function updateCard(id: string, patch: UpdateCardInput): Promise<ActionResult<ClientCard>> {
  return run(async () => {
    if (!patch || typeof patch !== "object") throw new UserError("Invalid update");
    const { content, title, metadata } = patch;
    const user = await getAuthUser();
    assertContent(content);

    const existingCard = await prisma.card.findFirst({
      where: { id, userId: user.id },
      select: { type: true, content: true },
    });
    if (!existingCard) {
      throw new UserError("Unauthorized or Card Not Found");
    }
    let replacedObject: string | null = null;

    let finalContent: string | undefined = content;
    if (existingCard.type === "API_KEY") {
      // Blank or still-masked input means "keep the current key". Encrypting
      // the masked preview used to destroy the stored secret.
      finalContent = !content.trim() || content.includes("•") ? undefined : encrypt(content.trim());
    }

    let finalTitle = title === undefined ? undefined : cleanTitle(title);
    let finalMetadata = metadata === undefined ? undefined : cleanMetadata(metadata);

    if (isBlobType(existingCard.type)) {
      // The client holds only the /api URL; new bytes arrive as a data URL
      // (edited text file) or a fresh Storage reference.
      if (content.startsWith("data:") || isStorageRef(content)) {
        const stored = await storeBlob(user.id, content, finalMetadata);
        finalContent = stored.content;
        finalMetadata = stored.metadata;
        if (isStorageRef(existingCard.content)) replacedObject = refToPath(existingCard.content);
      } else {
        finalContent = undefined;
      }
    }

    if (existingCard.type === "LINK") {
      const enriched = await enrichYouTube(content, finalTitle ?? null, finalMetadata);
      if (enriched.metadata !== finalMetadata) {
        finalMetadata = enriched.metadata;
        if (!finalTitle) finalTitle = enriched.title;
      }
    }

    const updated = await prisma.card.update({
      where: { id, userId: user.id },
      data: {
        content: finalContent,
        title: finalTitle,
        metadata: finalMetadata === undefined ? undefined : finalMetadata ?? undefined,
      },
    });
    if (replacedObject) await removeObjects([replacedObject]);

    return toClientCard(updated);
  });
}

export async function revealApiKey(cardId: string): Promise<string> {
  const user = await getAuthUser();
  const card = await prisma.card.findFirst({
    where: { id: cardId, userId: user.id },
    select: { type: true, content: true },
  });
  if (!card) {
    throw new UserError("Card not found or unauthorized");
  }
  if (card.type !== "API_KEY") {
    throw new UserError("Card is not of type API_KEY");
  }
  return decrypt(card.content);
}

// ─── Profile ─────────────────────────────────────────────────────────────────

export async function updateUserTheme(theme: string) {
  const user = await getAuthUser();
  if (!(THEMES as readonly string[]).includes(theme)) throw new UserError("Unknown theme");
  await prisma.userProfile.update({
    where: { id: user.id },
    data: { selectedTheme: theme, theme },
  });
}

// Storage used by the CURRENT user, in MB. (Previously this called an RPC
// that returned the size of the whole Card table, i.e. every user's data.)
export async function getLiveStorageMetrics(): Promise<number> {
  try {
    const user = await getAuthUser();
    return (await userStorageBytes(user.id)) / (1024 * 1024);
  } catch (err) {
    console.error("Failed to fetch storage metrics:", err);
    return 0;
  }
}

// Delete user account and all data.
export async function deleteUserAccount() {
  const user = await getAuthUser();

  // Files first, while the session that owns them is still valid.
  await removeObjects(await allObjectPaths(user.id));

  // Categories and cards cascade from the profile.
  await prisma.userProfile.deleteMany({ where: { id: user.id } });

  // Also remove the Supabase Auth identity when the service key is available,
  // so "Delete Account" really deletes the login rather than leaving an
  // orphaned auth user that silently gets a fresh profile on next sign-in.
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const admin = createSupabaseAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error } = await admin.auth.admin.deleteUser(user.id);
      if (error) console.error("Failed to delete auth user:", error.message);
    } catch (err) {
      console.error("Failed to delete auth user:", err);
    }
  }

  const supabase = await createClient();
  await supabase.auth.signOut();
  return { success: true };
}

// ─── Backup: export / import ─────────────────────────────────────────────────

// Full-fidelity backup. API keys stay encrypted (ciphertext only decrypts with
// this deployment's API_KEY_ENCRYPTION_KEY). Image/file cards come back as
// `sb:` references; the browser downloads each one through
// /api/cards/:id/content and inlines it as a data URL, so the backup is
// self-contained without pushing every file through one action response.
export async function exportUserData() {
  const user = await getAuthUser();
  const [categories, cards] = await Promise.all([
    prisma.category.findMany({
      where: { userId: user.id },
      orderBy: { order: "asc" },
      select: { id: true, name: true, order: true, parentId: true },
    }),
    prisma.card.findMany({
      where: { userId: user.id },
      orderBy: { order: "asc" },
      select: { id: true, type: true, title: true, content: true, metadata: true, order: true, categoryId: true },
    }),
  ]);
  return { app: "essential-space", version: 2, exportedAt: new Date().toISOString(), categories, cards };
}

export async function importUserData(
  payload: { categories: any[]; cards: any[] },
  mode: "merge" | "replace"
): Promise<ActionResult<any>> {
  return run(async () => {
    const user = await getAuthUser();

    if (mode !== "merge" && mode !== "replace") throw new UserError("Invalid import mode");
    if (!payload || typeof payload !== "object") {
      throw new UserError("Invalid import payload: Must be a valid JSON object.");
    }
    if (!Array.isArray(payload.categories)) {
      throw new UserError("Invalid import payload: 'categories' must be an array.");
    }
    if (!Array.isArray(payload.cards)) {
      throw new UserError("Invalid import payload: 'cards' must be an array.");
    }
    if (payload.categories.length > 2000 || payload.cards.length > 10000) {
      throw new UserError("Import file is too large.");
    }

    // ── 1. Build everything in memory first; nothing is written until the
    //       whole file has been validated. ──
    const idMap = new Map<string, string>();
    const topRows: { id: string; name: string; order: number; userId: string; parentId: null }[] = [];
    const subRows: { id: string; name: string; order: number; userId: string; parentId: string }[] = [];
    const seenNames = new Set<string>();

    for (const cat of payload.categories) {
      if (!cat || cat.parentId || typeof cat.name !== "string" || !cat.name.trim()) continue;
      const name = cat.name.trim().slice(0, MAX_CATEGORY_NAME_CHARS);
      const newId = randomUUID();
      if (cat.id) idMap.set(String(cat.id), newId);
      topRows.push({ id: newId, name, order: Number.isFinite(cat.order) ? cat.order : topRows.length, userId: user.id, parentId: null });
    }
    for (const cat of payload.categories) {
      if (!cat || !cat.parentId || typeof cat.name !== "string" || !cat.name.trim()) continue;
      const parentId = idMap.get(String(cat.parentId));
      const name = cat.name.trim().slice(0, MAX_CATEGORY_NAME_CHARS);
      if (!parentId) continue;
      const key = `${parentId}/${name}`;
      if (seenNames.has(key)) continue; // duplicate within file → unique constraint
      seenNames.add(key);
      const newId = randomUUID();
      if (cat.id) idMap.set(String(cat.id), newId);
      subRows.push({ id: newId, name, order: Number.isFinite(cat.order) ? cat.order : subRows.length, userId: user.id, parentId });
    }

    // In merge mode, uncategorized cards go after the existing inbox cards.
    const inboxOffset =
      mode === "merge" ? await prisma.card.count({ where: { userId: user.id, categoryId: null } }) : 0;

    let skipped = 0;
    let quotaHit = false;
    const cardRows: any[] = [];
    for (const card of payload.cards) {
      try {
        if (!card) throw new UserError("empty");
        assertCardType(card.type);
        assertContent(card.content);
        if (!card.content) throw new UserError("empty content");

        let content: string = card.content;
        if (card.type === "API_KEY") {
          if (content.startsWith("v1:")) {
            decrypt(content); // must be decryptable with this deployment's key
          } else if (/•/.test(content)) {
            throw new UserError("masked key from an old export");
          } else {
            content = encrypt(content); // never store imported keys in plaintext
          }
        }
        let metadata = cleanMetadata(card.metadata);
        if (isBlobType(card.type)) {
          // The browser uploads backup files to Storage first and sends refs;
          // small data URLs are still accepted and uploaded from here.
          try {
            ({ content, metadata } = await storeBlob(user.id, content, metadata));
          } catch (err) {
            if (err instanceof UserError && err.message === QUOTA_MESSAGE) quotaHit = true;
            throw err;
          }
        }

        const categoryId = card.categoryId ? idMap.get(String(card.categoryId)) ?? null : null;
        const order = Number.isFinite(card.order) ? card.order : 0;
        cardRows.push({
          id: randomUUID(),
          type: card.type,
          content,
          title: cleanTitle(card.title),
          metadata: metadata ?? undefined,
          order: categoryId ? order : order + inboxOffset,
          categoryId,
          userId: user.id,
        });
      } catch {
        skipped++;
      }
    }

    if (quotaHit && cardRows.length === 0) throw new UserError(QUOTA_MESSAGE);

    // ── 2. Apply atomically: a failure leaves the existing workspace untouched. ──
    await prisma.$transaction([
      ...(mode === "replace"
        ? [
            prisma.card.deleteMany({ where: { userId: user.id } }),
            prisma.category.deleteMany({ where: { userId: user.id } }),
          ]
        : []),
      prisma.category.createMany({ data: topRows }),
      prisma.category.createMany({ data: subRows }),
      prisma.card.createMany({ data: cardRows }),
    ]);

    // Replace mode: files of the deleted cards are now unreferenced.
    await sweepOrphans(user.id, mode === "replace" ? 0 : 60).catch((err) =>
      console.error("[import] orphan sweep failed:", err),
    );

    return {
      success: true,
      categories: topRows.length + subRows.length,
      cards: cardRows.length,
      skipped,
    };
  });
}

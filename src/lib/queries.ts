import "server-only";
import prisma from "@/lib/db";
import { cache } from "react";
import type { Card } from "@prisma/client";
import { getAuthUser } from "./auth";
import { maskKey } from "./crypto";

// Page-load identity. Wrapped in React cache() so multiple RSC calls in a
// single render tree share one result (zero duplicate DB round trips).
// Uses findUnique + create instead of upsert to avoid unnecessary write locks
// on the hot path when the profile already exists (the common case).
export const getCurrentUser = cache(async () => {
  let authUser;
  try {
    authUser = await getAuthUser();
  } catch {
    return null; // not signed in
  }

  // Database errors must propagate (error.tsx). Reporting them as "signed out"
  // sent the visitor to /login, which sent them back here, in an endless loop.
  const { id, email } = authUser;
  let profile = await prisma.userProfile.findUnique({ where: { email } });
  if (!profile) {
    profile = await prisma.userProfile.create({
      data: { id, email, selectedTheme: "light-gold" },
    });
  }
  return profile;
});

// Get all categories for current user
export async function getCategories(userId: string) {
  return prisma.category.findMany({
    where: { userId },
    orderBy: { order: "asc" },
    select: { id: true, name: true, order: true, parentId: true },
  });
}

const BLOB_TYPES = ["IMAGE", "FILE"] as const;

export function isBlobType(type: string) {
  return type === "IMAGE" || type === "FILE";
}

// Same-origin, authenticated URL that streams an image/file card's bytes.
// `v` busts the private browser cache whenever the card is edited.
export function blobUrl(card: Pick<Card, "id" | "updatedAt">) {
  return `/api/cards/${card.id}/content?v=${card.updatedAt.getTime()}`;
}

export type ClientCard = {
  id: string;
  type: string;
  title: string | null;
  content: string;
  metadata: any;
  order: number;
  categoryId: string | null;
};

// Shape a DB row for the browser:
//  - API keys never leave the server unmasked
//  - image/file bytes are replaced by a lazy URL so they are not inlined into
//    the HTML + RSC payload (they were being shipped twice per page load)
export function toClientCard(
  card: Pick<Card, "id" | "type" | "title" | "metadata" | "order" | "categoryId" | "updatedAt"> & {
    content?: string | null;
  },
): ClientCard {
  let content = card.content ?? "";
  if (card.type === "API_KEY") content = maskKey(content);
  else if (isBlobType(card.type)) content = blobUrl(card);

  return {
    id: card.id,
    type: card.type,
    title: card.title,
    content,
    metadata: card.metadata as any,
    order: card.order,
    categoryId: card.categoryId,
  };
}

// Get all cards for current user without pulling image/file bytes from the DB.
export async function getCards(userId: string): Promise<ClientCard[]> {
  const [rows, textContent] = await Promise.all([
    prisma.card.findMany({
      where: { userId },
      orderBy: { order: "asc" },
      select: {
        id: true,
        type: true,
        title: true,
        metadata: true,
        order: true,
        categoryId: true,
        updatedAt: true,
      },
    }),
    prisma.card.findMany({
      where: { userId, type: { notIn: [...BLOB_TYPES] } },
      select: { id: true, content: true },
    }),
  ]);

  const contentById = new Map(textContent.map((c) => [c.id, c.content]));
  return rows.map((row) => toClientCard({ ...row, content: contentById.get(row.id) ?? "" }));
}

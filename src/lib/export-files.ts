"use client";

import { STORAGE_REF_PREFIX } from "./limits";
import { blobToDataUrl } from "./upload";

// Backup export: image/file cards come back from `exportUserData` as `sb:`
// Storage refs. Each one is downloaded through /api/cards/:id/content and
// inlined as a data URL so the backup file is self-contained.
// Kept out of Canvas.tsx so the retry / failure policy lives in one place.

export type FileCardLike = {
  id: string;
  title: string | null;
  content: string;
  metadata?: unknown;
};

export type FileFailure = { id: string; title: string; reason: string };

// Message is always safe to show to the user as-is.
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpError";
    this.status = status;
  }
}

const MAX_ATTEMPTS = 3;
const CONCURRENCY = 4;
const BASE_BACKOFF_MS = 800;
// Per-attempt timeout = 30 s + size at an assumed floor of ~50 KB/s, so a hung
// connection is retried instead of freezing the export, while a slow 20 MB
// download on mobile data is not cut off.
const TIMEOUT_BASE_MS = 30_000;
const ASSUMED_BYTES_PER_MS = 50;
const DEFAULT_EXPECTED_BYTES = 5 * 1024 * 1024;

// Only IMAGE/FILE cards hold a Storage ref. A TEXT note that happens to start
// with "sb:" is not a file (the content route would 404 for it).
export function isExportableBlob(card: { type: string; content: string }): boolean {
  return (card.type === "IMAGE" || card.type === "FILE") && card.content.startsWith(STORAGE_REF_PREFIX);
}

function expectedBytes(metadata: unknown): number {
  const size = (metadata as { size?: unknown } | null | undefined)?.size;
  return typeof size === "number" && size > 0 ? size : DEFAULT_EXPECTED_BYTES;
}

// 408/425/429/5xx and network-level failures are worth another try. Other 4xx
// (missing file, forbidden…) answer the same way every time.
function isRetryable(err: unknown): boolean {
  if (err instanceof HttpError) {
    return err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500;
  }
  return true; // dropped connection, timeout, interrupted body
}

function describeFailure(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 404) return "the file is missing from storage";
    if (err.status === 403) return "access was denied";
    return `server error (${err.status})`;
  }
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return "the download timed out";
  }
  return "network error";
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function downloadAsDataUrl(card: FileCardLike): Promise<string> {
  // Whole number: AbortSignal.timeout() rejects fractions in some runtimes.
  const timeoutMs = Math.round(TIMEOUT_BASE_MS + expectedBytes(card.metadata) / ASSUMED_BYTES_PER_MS);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`/api/cards/${encodeURIComponent(card.id)}/content`, {
        cache: "no-store", // always mint a fresh signed URL
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new HttpError(res.status);
      return await blobToDataUrl(await res.blob());
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !isRetryable(err)) throw err;
      // Exponential backoff with jitter: ~0.8 s, then ~1.6 s.
      await sleep(BASE_BACKOFF_MS * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5));
    }
  }
}

// Downloads every card's file (4 at a time from a shared queue, so one slow
// file never stalls the others) and replaces `card.content` with a data URL.
// Returns the cards that could not be downloaded; the caller decides whether
// to export without them. An expired session (401) aborts the whole export,
// since every remaining file would fail the same way.
export async function inlineCardFiles(
  cards: FileCardLike[],
  onProgress?: (done: number, total: number) => void,
): Promise<FileFailure[]> {
  const failures: FileFailure[] = [];
  const state: { next: number; done: number; fatal: ExportError | null } = { next: 0, done: 0, fatal: null };

  const worker = async () => {
    while (!state.fatal) {
      const card = cards[state.next++];
      if (!card) return;
      try {
        card.content = await downloadAsDataUrl(card);
      } catch (err) {
        if (err instanceof HttpError && err.status === 401) {
          state.fatal = new ExportError("Your session has expired. Reload the page, sign in again, and retry the export.");
          return;
        }
        failures.push({ id: card.id, title: card.title || "Untitled file", reason: describeFailure(err) });
      }
      onProgress?.(++state.done, cards.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, cards.length) }, worker));
  if (state.fatal) throw state.fatal;
  return failures;
}

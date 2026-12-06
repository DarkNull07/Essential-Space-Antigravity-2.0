// Shared limits used by both the client (pre-flight checks, compression) and
// the server (authoritative validation). Keep them in one place so the UI never
// promises something the server will reject.

export const CARD_TYPES = ["TEXT", "CHECKLIST", "LINK", "API_KEY", "IMAGE", "FILE"] as const;
export type CardTypeName = (typeof CARD_TYPES)[number];

export const THEMES = [
  "light-gold",
  "light-swiss",
  "light-forest",
  "dark-gold",
  "dark-cyber",
  "dark-mono",
] as const;
export type ThemeName = (typeof THEMES)[number];

// Images and files go from the browser straight to Supabase Storage (private
// bucket "card-files"), so they are not bound by Vercel's 4.5 MB request
// ceiling. Keep MAX_UPLOAD_BYTES in sync with the bucket's file_size_limit
// (supabase/sql/2026-12-07_card_files_storage.sql).
export const STORAGE_BUCKET = "card-files";
export const STORAGE_REF_PREFIX = "sb:";
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// Data sent THROUGH a server action (notes, edited text files, legacy data
// URLs in imports). Base64 inflates by ~33%, so 2.5 MB → ~3.4 MB of request
// body, under the bodySizeLimit in next.config.ts (4 MB).
export const MAX_INLINE_BYTES = 2.5 * 1024 * 1024;

// Largest card `content` string the server will accept in a request.
export const MAX_CONTENT_CHARS = Math.ceil(MAX_INLINE_BYTES * 1.37) + 1024;

// Images larger than this on their longest side are downscaled before upload.
export const MAX_IMAGE_DIMENSION = 2560;

export const MAX_TITLE_CHARS = 300;
export const MAX_CATEGORY_NAME_CHARS = 80;
export const MAX_METADATA_CHARS = 64 * 1024;

// Per-user storage quota shown in the profile menu and enforced on uploads.
// Also hard-coded in the Storage insert policy (same SQL file as above).
export const STORAGE_QUOTA_MB = 50;

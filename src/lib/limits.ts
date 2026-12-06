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

// Raw file size accepted from drag/drop/paste (after image compression).
// Base64 inflates by ~33%, so 2.5 MB → ~3.4 MB of request body, which stays
// under the server action body limit configured in next.config.ts (4 MB) and
// Vercel's 4.5 MB serverless request ceiling.
export const MAX_UPLOAD_BYTES = 2.5 * 1024 * 1024;

// Largest card `content` string the server will store (data URLs included).
export const MAX_CONTENT_CHARS = Math.ceil(MAX_UPLOAD_BYTES * 1.37) + 1024;

// Images larger than this on their longest side are downscaled before upload.
export const MAX_IMAGE_DIMENSION = 2560;

export const MAX_TITLE_CHARS = 300;
export const MAX_CATEGORY_NAME_CHARS = 80;
export const MAX_METADATA_CHARS = 64 * 1024;

// Per-user storage quota shown in the profile menu and enforced on uploads.
export const STORAGE_QUOTA_MB = 10;

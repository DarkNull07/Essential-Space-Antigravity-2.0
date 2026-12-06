"use client";

import { createClient } from "@/lib/supabase/client";
import {
  MAX_IMAGE_DIMENSION,
  MAX_UPLOAD_BYTES,
  STORAGE_BUCKET,
  STORAGE_QUOTA_MB,
  STORAGE_REF_PREFIX,
} from "./limits";

export type PreparedUpload = {
  kind: "IMAGE" | "FILE";
  blob: Blob;
  name: string;
  metadata: { size: number; mimeType: string; width?: number; height?: number };
};

export function formatBytes(bytes?: number) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("File reading failed"));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function imageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = dataUrl;
  });
}

// Downscale + re-encode raster images in the browser before upload.
// Screenshots and phone photos are routinely 3–12 MB; after this they are
// typically 150–600 KB, which keeps the database (and page loads) lean.
// GIF (animation) and SVG (vector) are passed through untouched.
async function compressImage(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const passthrough = /^image\/(gif|svg\+xml)$/i.test(file.type);
  if (!passthrough && typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close?.();
        let blob = await canvasToBlob(canvas, "image/webp", 0.86);
        // Browsers without WebP encoding silently return PNG — fall back to JPEG
        // only for originally-JPEG files (keeps transparency for PNGs).
        if (blob && blob.type !== "image/webp" && /jpe?g/i.test(file.type)) {
          blob = await canvasToBlob(canvas, "image/jpeg", 0.86);
        }
        // Keep whichever is smaller (tiny PNG icons often beat WebP).
        if (blob && (blob.size < file.size || scale < 1)) return { blob, width, height };
        return { blob: file, width, height };
      }
      bitmap.close?.();
    } catch {
      // Unsupported format for decoding (e.g. HEIC on some browsers) — upload as-is.
    }
  }
  const size = await imageSize(await blobToDataUrl(file));
  return { blob: file, ...size };
}

export async function prepareUpload(file: File, displayName?: string): Promise<PreparedUpload> {
  const isImage = file.type.startsWith("image/");
  const name = displayName || file.name || (isImage ? "Image" : "File");

  if (isImage) {
    const { blob, width, height } = await compressImage(file);
    if (blob.size > MAX_UPLOAD_BYTES) {
      throw new Error(`"${name}" is ${formatBytes(blob.size)} even after compression (max ${formatBytes(MAX_UPLOAD_BYTES)}).`);
    }
    return {
      kind: "IMAGE",
      blob,
      name,
      metadata: { size: blob.size, width, height, mimeType: blob.type || file.type },
    };
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(`"${name}" is ${formatBytes(file.size)} (max ${formatBytes(MAX_UPLOAD_BYTES)}).`);
  }
  return {
    kind: "FILE",
    blob: file,
    name,
    metadata: { size: file.size, mimeType: file.type || "application/octet-stream" },
  };
}

// Decode a data URL without fetch() (the CSP's connect-src has no data:).
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = dataUrl.match(/^data:([^;,]*)((?:;[\w=.+-]+)*?)(;base64)?,(.*)$/s);
  if (!match) throw new Error("Invalid data URL");
  const [, mime, , isBase64, payload] = match;
  if (!isBase64) return new Blob([decodeURIComponent(payload)], { type: mime || "text/plain" });
  const bin = atob(payload);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

// Upload straight from the browser to the private Storage bucket, into the
// signed-in user's own folder (enforced by RLS, which also refuses uploads
// once the quota is used up). Returns the `sb:` reference to save on a card.
export async function uploadToStorage(userId: string, blob: Blob, name = "file"): Promise<string> {
  const path = `${userId}/${crypto.randomUUID()}`;
  const { error } = await createClient()
    .storage.from(STORAGE_BUCKET)
    .upload(path, blob, {
      contentType: blob.type || "application/octet-stream",
      upsert: false,
      cacheControl: "31536000",
    });
  if (error) {
    const msg = String(error.message || "");
    if (/row-level security|violates|unauthori[sz]ed|403/i.test(msg)) {
      throw new Error(`Storage limit reached (${STORAGE_QUOTA_MB} MB). Delete some images or files first.`);
    }
    if (/maximum allowed size|too large|413/i.test(msg)) {
      throw new Error(`"${name}" is larger than ${formatBytes(MAX_UPLOAD_BYTES)}.`);
    }
    throw new Error(`Could not upload "${name}": ${msg || "network error"}`);
  }
  return STORAGE_REF_PREFIX + path;
}

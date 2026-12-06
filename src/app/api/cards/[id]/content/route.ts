import { NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { getStoredObject, isStorageRef, refToPath, signedUrl } from "@/lib/storage";

export const runtime = "nodejs";

// Serves the bytes of an IMAGE/FILE card.
//  - Files in Supabase Storage (`sb:` refs): 302 to a 1-hour signed URL on the
//    Supabase domain, so the bytes never pass through this function.
//  - Older rows that still hold a data URL: streamed from here.
// Keeping these out of the page payload means the dashboard HTML stays small
// no matter how many images a user has; browsers fetch them lazily instead.

const RASTER = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i;

function cleanFilename(title: string | null, type: string) {
  return (title || (type === "IMAGE" ? "image" : "file")).replace(/[\r\n"\\]/g, "").slice(0, 150);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let userId: string;
  try {
    userId = (await getAuthUser()).id;
  } catch {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const { id } = await params;
  const card = await prisma.card.findFirst({
    where: { id, userId, type: { in: ["IMAGE", "FILE"] } },
    select: { type: true, title: true, content: true },
  });
  if (!card) return new NextResponse("Not found", { status: 404 });

  const wantsDownload = new URL(request.url).searchParams.has("download");
  const filename = cleanFilename(card.title, card.type);

  if (isStorageRef(card.content)) {
    const path = refToPath(card.content);
    const obj = await getStoredObject(path);
    if (!obj) return new NextResponse("Not found", { status: 404 });
    // Anything that isn't a plain raster image is served as an attachment.
    const inline = card.type === "IMAGE" && RASTER.test(obj.mimeType) && !wantsDownload;
    try {
      const url = await signedUrl(path, inline ? {} : { download: filename });
      return new NextResponse(null, {
        status: 302,
        headers: {
          Location: url,
          // Shorter than the signed URL's 1h lifetime; ?v= changes on edit.
          "Cache-Control": "private, max-age=3000",
        },
      });
    } catch (err) {
      console.error("[content] signed URL failed:", err);
      return new NextResponse("Unavailable", { status: 502 });
    }
  }

  const match = card.content.match(/^data:([^;,]*)(;base64)?,(.*)$/s);
  if (!match) return new NextResponse("Not found", { status: 404 });

  const [, rawMime, isBase64, payload] = match;
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? rawMime : "application/octet-stream";
  const body = isBase64
    ? Buffer.from(payload, "base64")
    : Buffer.from(decodeURIComponent(payload), "utf8");

  const isRasterImage = card.type === "IMAGE" && RASTER.test(mime);

  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(body.byteLength),
      // URL carries ?v=<updatedAt>, so the private copy can be kept forever.
      "Cache-Control": "private, max-age=31536000, immutable",
      // Anything that isn't a plain raster image is downloaded, never rendered
      // inline on our origin (blocks stored-XSS via HTML/SVG uploads).
      "Content-Disposition": `${isRasterImage && !wantsDownload ? "inline" : "attachment"}; filename="${filename.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

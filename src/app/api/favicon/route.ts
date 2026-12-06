import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// Hostname only: labels of letters/digits/hyphens, at least one dot, no
// scheme/path/port. Keeps this from being a general-purpose image proxy.
const HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const ALLOWED_SIZES = [16, 32, 64, 128, 256];

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const domain = (searchParams.get("domain") || "").trim().toLowerCase().replace(/^www\./, "");
  const requested = Number(searchParams.get("sz")) || 64;
  const sz = ALLOWED_SIZES.reduce((best, s) => (Math.abs(s - requested) < Math.abs(best - requested) ? s : best));

  if (!HOSTNAME_RE.test(domain)) {
    return new NextResponse("Invalid domain", { status: 400 });
  }

  try {
    const res = await fetch(
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${sz}`,
      { signal: AbortSignal.timeout(4000) }
    );

    if (!res.ok) {
      return new NextResponse("Favicon not found", {
        status: 404,
        headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" },
      });
    }

    const contentType = res.headers.get("content-type") || "image/png";
    if (!contentType.startsWith("image/")) {
      return new NextResponse("Favicon not found", { status: 404 });
    }

    return new NextResponse(await res.arrayBuffer(), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        // Browser keeps it a week; Vercel's CDN serves it for 30 days and
        // refreshes in the background, so each domain hits Google ~once/month.
        "Cache-Control": "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Favicon proxy error:", error);
    return new NextResponse("Failed to fetch favicon", { status: 502 });
  }
}

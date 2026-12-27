import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { OUTAGE_HTML, OUTAGE_RETRY_SECONDS } from "@/lib/outage";

export const runtime = 'nodejs';

// With an expired session and Supabase unreachable, supabase-js keeps retrying
// the token refresh for ~30 s, so every page looked frozen. Normal refreshes
// take well under a second.
const AUTH_TIMEOUT_MS = 8000;

function outageResponse(isApi: boolean) {
  const headers = { "Retry-After": String(OUTAGE_RETRY_SECONDS), "Cache-Control": "no-store" };
  if (isApi) return NextResponse.json({ error: "Database unavailable" }, { status: 503, headers });
  return new NextResponse(OUTAGE_HTML, {
    status: 503,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function middleware(request: NextRequest) {
  if (request.headers.has("x-middleware-subrequest")) {
    return new NextResponse(null, { status: 400 });
  }

  // ── PostHog same-origin reverse proxy ────────────────────────────────────
  // Proxy /ingest/* requests to PostHog with the correct Host header.
  // This bypasses the Supabase auth checks and fixes Vercel 400/503 errors.
  const url = request.nextUrl.clone();
  if (url.pathname.startsWith("/ingest")) {
    const isStaticOrArray =
      url.pathname.startsWith("/ingest/static/") ||
      url.pathname.startsWith("/ingest/array/");
    const hostname = isStaticOrArray
      ? "us-assets.i.posthog.com"
      : "us.i.posthog.com";

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("host", hostname);
    // Never forward first-party credentials (Supabase session cookies, auth
    // headers) to the third-party analytics host.
    requestHeaders.delete("cookie");
    requestHeaders.delete("authorization");

    url.protocol = "https";
    url.hostname = hostname;
    url.port = "443";
    url.pathname = url.pathname.replace(/^\/ingest/, "");

    return NextResponse.rewrite(url, {
      request: {
        headers: requestHeaders,
      },
    });
  }

  // ── Favicon proxy bypass ─────────────────────────────────────────────────
  // Allow public edge caching of favicon images without running Supabase auth
  if (url.pathname === "/api/favicon") {
    return NextResponse.next();
  }

  // ── Supabase keep-alive (Vercel Cron) ───────────────────────────────────
  // Called without a session; the route does its own checks.
  if (url.pathname.startsWith("/api/keepalive/")) {
    return NextResponse.next();
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: any }[]) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getClaims() verifies the JWT locally when the project uses asymmetric
  // signing keys (no Auth round trip) and refreshes the session if needed.
  // With legacy symmetric keys it falls back to a getUser()-style check.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    supabase.auth.getClaims(),
    new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), AUTH_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));

  // Unreachable is not the same as signed out: keep the cookies and say so.
  if (result === "timeout" || (result.error && isAuthRetryableFetchError(result.error))) {
    console.error("[middleware] Supabase Auth unreachable");
    return outageResponse(request.nextUrl.pathname.startsWith("/api"));
  }
  const user = result.data?.claims?.sub ? result.data.claims : null;

  const isLoginPage = request.nextUrl.pathname === "/login";

  // Redirect to login if user is not authenticated and trying to access a protected page
  if (!user && !isLoginPage) {
    if (request.nextUrl.pathname.startsWith("/api")) {
      const apiResponse = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie") {
          apiResponse.headers.append(key, value);
        }
      });
      return apiResponse;
    }
    const redirectResponse = NextResponse.redirect(new URL("/login", request.url));
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") {
        redirectResponse.headers.append(key, value);
      }
    });
    return redirectResponse;
  }

  // Redirect to home if user is authenticated and trying to access login page
  if (user && isLoginPage) {
    const redirectResponse = NextResponse.redirect(new URL("/", request.url));
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") {
        redirectResponse.headers.append(key, value);
      }
    });
    return redirectResponse;
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - _next/static   (static files)
     * - _next/image    (image optimization)
     * - favicon.ico    (favicon)
     * - auth/callback  (auth flow redirects)
     * - manifest.webmanifest / robots.txt (must be public for browsers/crawlers)
     * - public files   (svg, png, jpg, jpeg, gif, webp, ico, avif)
     * Note: /ingest/* is matched so that the middleware proxy catches it.
     */
    "/((?!_next/static|_next/image|_vercel|favicon.ico|manifest.webmanifest|robots.txt|auth/callback|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|avif)$).*)",
  ],
};

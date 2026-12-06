# Essential Space — Optimization Plan (2026-12-07)

Stack: Next.js 15.5 (App Router) on Vercel `sin1` · Supabase Auth + Postgres (`ap-southeast-1`) via Prisma · Tailwind v4 · dnd-kit · framer-motion · PostHog.

Current data (read-only check): 3 users, 22 categories, 56 cards, ~8 KB of card content, 0 image cards, no Storage buckets.

Items are in priority order. Status: ✅ done in this pass · 🟡 needs your approval (touches production) · ⏭ deferred.

---

## P0 — Security

| # | Finding | Impact | Fix |
|---|---|---|---|
| 1 | `next@15.5.19` has a **critical** advisory; transitive highs in `dompurify`, `postcss`, `nanoid`, `sharp`, `source-map-js` | Known remote vulns in the framework | Bump to `next@15.5.29` (same minor) + `npm audit fix` ✅ |
| 2 | `/ingest` PostHog proxy in `middleware.ts` forwards **all request headers, including the Supabase session cookies**, to PostHog | Session tokens leave your origin to a third party on every analytics beacon | Strip `cookie` / `authorization` before rewriting ✅ |
| 3 | `moveCardToCategory` does not check that the *target* category belongs to the user | IDOR: a card can be attached to someone else's category id | Ownership check, same as `createCard` ✅ |
| 4 | Server actions trust client input: card `type`, theme string, category names, metadata size, import payload | Garbage/oversized rows; Prisma enum errors leak as 500s | Central validation helpers (type/theme whitelists, length caps, metadata cap) ✅ |
| 5 | `importUserData('replace')` deletes everything **before** inserting, row-by-row, outside a transaction | A malformed file or timeout mid-import = permanent data loss | Validate first, then run delete + inserts in one `$transaction` with `createMany` ✅ |
| 6 | Imported cards are trusted: plaintext API keys stored unencrypted; FILE `href` can be any scheme | Plaintext secrets at rest; `javascript:` href on a download link | Encrypt non-`v1:` API keys on import; only allow `data:`/same-origin URLs for file/image sources ✅ |
| 7 | `/api/favicon` accepts any `domain`/`sz`, no auth, client doesn't URL-encode the domain | Open image proxy; odd query injection into Google URL | Hostname regex, clamp `sz`, CDN `s-maxage` caching, encode on client ✅ |
| 8 | CSP allows `'unsafe-eval'` in production | Widens XSS blast radius | Only allow `unsafe-eval` in dev ✅ |
| 9 | Storage meter calls `get_cards_disk_size()` (SECURITY DEFINER) which returns the size of the **whole** `Card` table | Shows every user the total of all users' data; meter is wrong per user | Compute the current user's bytes with Prisma ✅ — revoke the RPC 🟡 |
| 10 | `anon` / `authenticated` still hold `TRUNCATE, TRIGGER, REFERENCES` on all public tables (RLS does not apply to TRUNCATE) | Defense-in-depth gap | SQL migration that revokes them 🟡 (written, not applied) |
| 11 | Design source files are publicly served from `/public` (`stitch_custom_professional_website_replica/*`, `essential_space_logo.af`) | Anyone can download your design source/mockups | Move to `docs/design/` ✅ |

## P1 — Correctness bugs found

| # | Bug | Fix |
|---|---|---|
| 12 | **Export writes masked API keys** (`abcd••••wxyz`) — re-importing a backup silently destroys every key | New `exportUserData` server action returns ciphertext; import keeps ciphertext ✅ |
| 13 | Export builds a giant `data:` URI (breaks with large workspaces) | Use `Blob` + `URL.createObjectURL` ✅ |
| 14 | Login "System status" queries table `cards` (doesn't exist, real table is `Card`, and anon has no SELECT) → **always reports OFFLINE** | Ping Supabase Auth `/auth/v1/health` ✅ |
| 15 | Upload limits disagree: client allows 10 MB, server action body limit is 1 MB → anything over ~700 KB fails with a generic error | Client-side image compression (max 2560 px, WebP/JPEG) + honest limits + `serverActions.bodySizeLimit` ✅ |
| 16 | Deleting a parent category leaves its subcategories and its cards' `categoryId` stale in client state (only hidden by the full-page revalidation) | Update local state properly ✅ |
| 17 | Leftover `console.log("[YT DEBUG]")`, `alert()` in Sidebar, card badge shows `010` for order 10 | Cleanup ✅ |

## P2 — Loading performance

| # | Finding | Fix |
|---|---|---|
| 18 | Every mutation calls `revalidatePath("/")` → server re-runs auth + both queries and ships the **entire** dataset back with each action response; the client then overwrites its optimistic state with it | Remove from actions (client state is already authoritative after each call) ✅ |
| 19 | Image/file cards are stored as base64 data URLs and embedded in the page **twice** (SSR HTML + RSC payload). Page weight grows linearly with every image | Page payload now carries a URL (`/api/cards/:id/content`) instead of the bytes; images stream lazily with private caching ✅. Bytes moved to a private Supabase Storage bucket (PR #21): direct browser uploads up to 20 MB, RLS per-user folders, 50 MB quota ✅ |
| 20 | `posthog-js` (~170 KB) initialised synchronously at module load on every page | Lazy-load after first idle; tiny wrapper queues calls ✅ |
| 21 | Each inline link widget runs a `MutationObserver` for theme + re-fetches YouTube oEmbed on every mount | CSS `dark:` variants + in-memory oEmbed cache ✅ |
| 22 | Auth: middleware + server components each call `auth.getUser()` (network round trip to Supabase Auth) | Use `auth.getClaims()` (verifies JWT locally when asymmetric signing keys are enabled; falls back safely) ✅ |
| 23 | No loading UI: blank screen while the dashboard renders | `app/loading.tsx` skeleton ✅ |
| 24 | `cardCounts` is O(categories × cards) each render | Single pass + `useMemo` ✅ |

## P3 — File management & hygiene

- Remove unused code: `posthog-server.ts` + `posthog-node` dependency (never wired), `LinkFavicon`, `updateCategoryOrder` alias ✅
- Rename icons with spaces (`512 Essential Space.png`) → `icon-512.png` etc. and wire `icons`/`apple-touch-icon`/web manifest ✅
- Move design docs out of `public/` ✅
- `npm run lint` uses deprecated `next lint` with no config ⏭

## P4 — Visual / UX

- Brand-styled `error.tsx` and `not-found.tsx` ✅
- Inline link widget follows the theme palette instead of hard-coded black/white ✅
- `themeColor`, manifest, apple icon metadata ✅
- `aria-label`s on icon-only buttons ✅
- Images: `loading="lazy"`, `decoding="async"`, intrinsic width/height to avoid layout shift ✅

## Extra bug found while working

- **Editing an API-key card through the pencil editor destroyed the key**: the editor showed the masked value (`sk_l••••abcd`) and Save re-encrypted that mask over the real secret, even if only the title changed. Now the field is a blank "replace key" input; blank or masked input keeps the stored key ✅

- **Uploads over ~750 KB still failed after the first deploy (found in live testing)**: React's server-action decoder (bundled with Next 15.5.29) counts every string inside a multi-element argument list toward a fixed 1,000,000-character limit and throws "Maximum array nesting exceeded", regardless of `bodySizeLimit`. `createCard` / `updateCard` now take an object argument (strings in objects are not counted) ✅

## Results (measured)

| Metric | Before | After |
|---|---|---|
| Dashboard First Load JS | 314 kB | 249 kB (−21%) |
| `npm audit --omit=dev` | 7 vulns (1 critical, 5 high) | 0 |
| Login "status" check | always OFFLINE | OPERATIONAL (verified headless) |
| CSP `unsafe-eval` in prod | yes | no (hydration verified headless) |
| PostHog | loaded synchronously | loaded on idle (verified requests fire after idle) |
| Image bytes in page HTML | inlined twice per image | 0 (lazy `/api/cards/:id/content`) |

## Manual test checklist (needs a signed-in session)

1. Sign in → dashboard loads with skeleton first.
2. Drop a large phone photo (5–10 MB) → uploads compressed; card shows image; lightbox opens.
3. Rename that image in the lightbox → image still displays (bytes untouched).
4. Drop a `.txt` file → pencil opens editor with text; edit + save; "Download" works.
5. API key card → pencil → change only the title → Save → Reveal still shows the original key.
6. Export → re-import (Merge) → API keys still reveal correctly.
7. Delete a parent category with subcategories → subcategories disappear; their cards show under "All".
8. Create a duplicate category name → clear error message (not a generic one).
9. Profile menu → storage meter shows your own usage.

## Needs your go-ahead (production)

1. Apply `supabase/sql/2026-12-07_revoke_unused_grants.sql` (revokes stray grants + unused RPC).
2. Commit / push (Vercel will redeploy `main`).

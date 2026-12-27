// Shown when Supabase can't be reached (paused project, outage). Plain HTML
// on purpose: it is returned from middleware, before any page renders.
// Reloads itself, and session cookies are left alone, so the visitor lands
// back in their workspace, still signed in, once the database is back.

export const OUTAGE_RETRY_SECONDS = 30;

export const OUTAGE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${OUTAGE_RETRY_SECONDS}">
<meta name="robots" content="noindex">
<title>Essential Space is waking up</title>
<style>
  :root { --bg: #f6f1e4; --card: #fffdf7; --fg: #1c1a17; --muted: #5f584c; --accent: #8a6412; }
  @media (prefers-color-scheme: dark) { :root { --bg: #14130f; --card: #1e1c17; --fg: #f3ecdb; --muted: #b3a98f; --accent: #e0b64a; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--fg); font-family: ui-monospace, Consolas, Menlo, monospace; }
  main { max-width: 440px; background: var(--card); border: 4px solid var(--fg); box-shadow: 6px 6px 0 var(--fg); padding: 24px; }
  h1 { margin: 0 0 12px; font: 800 26px/1.15 system-ui, sans-serif; }
  p { margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: var(--muted); }
  a { color: var(--accent); font-weight: 700; }
</style>
</head>
<body>
<main>
  <h1>The database isn't responding</h1>
  <p>Your data is safe and you're still signed in. This page checks again every ${OUTAGE_RETRY_SECONDS} seconds and opens your workspace when the database is back.</p>
  <a href="">Try again now</a>
</main>
</body>
</html>`;

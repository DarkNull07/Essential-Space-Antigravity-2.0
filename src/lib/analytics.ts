"use client";

import type { PostHog } from "posthog-js";

// Lazy PostHog wrapper. posthog-js is large; loading it eagerly at module
// scope put it on the critical path of every page. It is now fetched after the
// page is idle, and calls made before that are queued and replayed.

let client: PostHog | null = null;
let loading: Promise<PostHog | null> | null = null;
const queue: Array<(ph: PostHog) => void> = [];

function load(): Promise<PostHog | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return Promise.resolve(null);
  if (!loading) {
    loading = import("posthog-js")
      .then(({ default: posthog }) => {
        posthog.init(key, {
          api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST, // "/ingest" — same-origin proxy
          ui_host: process.env.NEXT_PUBLIC_POSTHOG_UI_HOST,
          capture_pageview: "history_change",
          capture_pageleave: true,
          capture_performance: { web_vitals: true },
          person_profiles: "identified_only",
          session_recording: {
            maskAllInputs: true,
            maskTextSelector: ".ph-no-capture, [data-ph-mask]",
          },
        });
        client = posthog;
        queue.splice(0).forEach((fn) => fn(posthog));
        return posthog;
      })
      .catch((err) => {
        console.warn("Analytics failed to load:", err);
        return null;
      });
  }
  return loading;
}

// Calls before the idle load are queued (not a reason to load early).
function withClient(fn: (ph: PostHog) => void) {
  if (client) fn(client);
  else queue.push(fn);
}

/** Start loading analytics once the browser is idle. */
export function initAnalytics() {
  if (typeof window === "undefined") return;
  const start = () => void load();
  if ("requestIdleCallback" in window) {
    (window as Window & { requestIdleCallback: (cb: () => void, o?: { timeout: number }) => number })
      .requestIdleCallback(start, { timeout: 4000 });
  } else {
    setTimeout(start, 2000);
  }
}

export const analytics = {
  capture: (event: string, properties?: Record<string, unknown>) =>
    withClient((ph) => ph.capture(event, properties)),
  identify: (id: string, properties?: Record<string, unknown>) =>
    withClient((ph) => ph.identify(id, properties)),
  reset: () => {
    // Nothing to reset if analytics never loaded.
    if (client) client.reset();
  },
};

"use client";

import { useEffect, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { analytics, initAnalytics } from "@/lib/analytics";

/** Loads analytics after idle and wires Supabase auth state → PostHog identity. */
function AnalyticsBootstrap() {
  useEffect(() => {
    initAnalytics();

    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user) {
        analytics.identify(session.user.id, { email: session.user.email });
      }
      if (event === "SIGNED_OUT") {
        analytics.reset();
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  return null;
}

export function PHProvider({ children }: { children: ReactNode }) {
  return (
    <>
      <AnalyticsBootstrap />
      {children}
    </>
  );
}

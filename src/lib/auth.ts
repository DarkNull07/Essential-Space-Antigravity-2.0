import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

// Lightweight auth identity used by every server action and server component.
// Returns ONLY what callers need (id/email). No Prisma call here.
export type AuthUser = { id: string; email: string };

// getClaims() validates the session JWT. With asymmetric signing keys this is
// a local WebCrypto check (no network); with the legacy shared secret it falls
// back to asking the Auth server, same as getUser(). Wrapped in React cache()
// so one render pass (layout + page) verifies the token only once.
export const getAuthUser = cache(async (): Promise<AuthUser> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;

  if (error || !claims?.sub || typeof claims.email !== "string" || !claims.email) {
    throw new Error("Unauthorized");
  }

  return { id: claims.sub, email: claims.email };
});

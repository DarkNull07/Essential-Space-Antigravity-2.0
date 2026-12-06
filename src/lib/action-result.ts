// Result envelope for server actions whose errors should reach the user.
// Next.js strips thrown error messages from server actions in production
// ("An error occurred in the Server Components render…"), so actions return
// this shape instead and the client rethrows with the real message.

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function unwrap<T>(result: ActionResult<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

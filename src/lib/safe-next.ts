/**
 * Where to go after an email link logs someone in. `next` comes from the
 * link, so anyone could craft one: only follow it to a page on this same
 * site, never to another website (an "open redirect" would let a fake login
 * page borrow our domain). Anything else goes to /app.
 */
export function safeNext(next: string | null, origin: string): string {
  if (!next) return "/app";
  try {
    const target = new URL(next, origin);
    if (target.origin !== origin) return "/app";
    return target.pathname + target.search;
  } catch {
    return "/app";
  }
}

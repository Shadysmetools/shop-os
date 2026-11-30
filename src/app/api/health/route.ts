// GET /api/health: a tiny check that a deploy is alive, and which version it runs.
// Example answer: { "status": "ok", "env": "staging", "commit": "abc1234" }
// Never put secrets or database details here: this URL is public.

export function GET() {
  // APP_ENV is set per environment in Vercel ("staging", "production").
  // If someone forgot it, Vercel's own VERCEL_ENV ("preview", "production")
  // still tells the truth. Neither is set on a laptop, so we say "development".
  const env = process.env.APP_ENV || process.env.VERCEL_ENV || "development";

  // Vercel sets the full Git commit hash at deploy time. 7 characters is
  // enough to find it on GitHub. Unset on a laptop, so we say "local".
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "local";

  return Response.json(
    { status: "ok", env, commit },
    // An old cached answer would hide a broken or outdated deploy.
    { headers: { "Cache-Control": "no-store" } },
  );
}

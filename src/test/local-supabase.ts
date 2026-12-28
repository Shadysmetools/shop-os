// Helpers for database tests (*.db.test.ts) against the LOCAL Supabase
// (`pnpm db:start`). They talk to the same HTTP API the browser will use, so a
// test sees exactly what a real user would see.
//
// The secret key appears here only to set up and clean up test data. It skips
// RLS, so it must never be used in app or browser code (CLAUDE.md rule 3).

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const secretKey = process.env.SUPABASE_SECRET_KEY!;

export type TestUser = { id: string; email: string; token: string };
export type ApiResult = { status: number; body: unknown };

async function call(path: string, init: RequestInit): Promise<ApiResult> {
  const res = await fetch(`${url}${path}`, init);
  const text = await res.text();
  try {
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } catch {
    // Not JSON (for example an HTML error page): keep the text so the failing
    // test shows what really came back.
    return { status: res.status, body: text };
  }
}

function headers(key: string, token?: string, extra: HeadersInit = {}) {
  return {
    apikey: key,
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

/** Creates a confirmed user with a random password and signs them in. */
export async function createUser(
  email: string,
  fullName?: string,
): Promise<TestUser> {
  const password = crypto.randomUUID();
  const created = await call("/auth/v1/admin/users", {
    method: "POST",
    headers: headers(secretKey),
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      ...(fullName ? { user_metadata: { full_name: fullName } } : {}),
    }),
  });
  if (created.status !== 200)
    throw new Error(`createUser: ${JSON.stringify(created)}`);

  const login = await call("/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: headers(publishableKey),
    body: JSON.stringify({ email, password }),
  });
  if (login.status !== 200) throw new Error(`signIn: ${JSON.stringify(login)}`);

  const { access_token } = login.body as { access_token: string };
  return {
    id: (created.body as { id: string }).id,
    email,
    token: access_token,
  };
}

/**
 * Signs up through the public API, exactly like the app does, with extra
 * user data (for example { shop_name }). Email confirmation is on (T-ACC-12),
 * so by default the helper then confirms the email with the secret key (as
 * if the 6-digit code was typed) and logs in, returning a session.
 * `{ confirm: false }` leaves the account unconfirmed, with no session.
 */
export async function signUp(
  email: string,
  data: Record<string, string> = {},
  password: string = crypto.randomUUID(),
  { confirm = true }: { confirm?: boolean } = {},
): Promise<{ status: number; body: unknown; user: TestUser | null }> {
  const res = await call("/auth/v1/signup", {
    method: "POST",
    headers: headers(publishableKey),
    body: JSON.stringify({ email, password, data }),
  });
  // Unconfirmed: the answer is the new user itself, without a session.
  const id = (res.body as { id?: string } | null)?.id;
  if (res.status !== 200 || !id || !confirm) return { ...res, user: null };

  const confirmed = await call(`/auth/v1/admin/users/${id}`, {
    method: "PUT",
    headers: headers(secretKey),
    body: JSON.stringify({ email_confirm: true }),
  });
  if (confirmed.status !== 200)
    throw new Error(`confirm: ${JSON.stringify(confirmed)}`);
  const login = await call("/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: headers(publishableKey),
    body: JSON.stringify({ email, password }),
  });
  if (login.status !== 200) throw new Error(`signIn: ${JSON.stringify(login)}`);
  const { access_token } = login.body as { access_token: string };
  return { ...res, user: { id, email, token: access_token } };
}

/**
 * T-ACC-13: does this password still work for this email? "ok", or
 * Supabase's error code: "email_not_confirmed" means the password is right
 * but the email isn't confirmed; "invalid_credentials" means it's wrong.
 */
export async function passwordCheck(
  email: string,
  password: string,
): Promise<string> {
  const login = await call("/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: headers(publishableKey),
    body: JSON.stringify({ email, password }),
  });
  if (login.status === 200) return "ok";
  return String((login.body as { error_code?: string }).error_code);
}

/** Logs in an existing user (e.g. one from a seed file); throws if it can't. */
export async function logInWithPassword(
  email: string,
  password: string,
): Promise<TestUser> {
  const login = await call("/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: headers(publishableKey),
    body: JSON.stringify({ email, password }),
  });
  if (login.status !== 200)
    throw new Error(`Can't log in as ${email}: ${JSON.stringify(login.body)}`);
  const body = login.body as { access_token: string; user: { id: string } };
  return { id: body.user.id, email, token: body.access_token };
}

/** Finds a user by email with the secret key (null if there is none). */
export async function findUserByEmail(email: string) {
  const res = await call("/auth/v1/admin/users?per_page=1000", {
    method: "GET",
    headers: headers(secretKey),
  });
  const users = (res.body as { users: { id: string; email: string }[] }).users;
  return users.find((u) => u.email === email) ?? null;
}

export async function deleteUser(id: string) {
  await call(`/auth/v1/admin/users/${id}`, {
    method: "DELETE",
    headers: headers(secretKey),
  });
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

/** Calls the REST API (/rest/v1/...) as a signed-in user, or as an anonymous visitor. */
export function asUser(
  user: TestUser | null,
  method: Method,
  path: string,
  body?: unknown,
  // "return=minimal" sends nothing back. Use it to test a write rule on its
  // own: asking for the row back also needs the READ rule, which can hide
  // a write that was wrongly allowed.
  prefer: "return=representation" | "return=minimal" = "return=representation",
) {
  return call(`/rest/v1/${path}`, {
    method,
    headers: headers(publishableKey, user?.token, { Prefer: prefer }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Same call with the secret key: skips RLS. Only for test setup and checks. */
export function asAdmin(method: Method, path: string, body?: unknown) {
  return call(`/rest/v1/${path}`, {
    method,
    headers: headers(secretKey, undefined, { Prefer: "return=representation" }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** The rows of a 200 (read) or 201 (created) response, or [] when refused. */
export function rowsOf(result: ApiResult): Record<string, unknown>[] {
  return (result.status === 200 || result.status === 201) &&
    Array.isArray(result.body)
    ? result.body
    : [];
}

/**
 * Supabase Storage as a user (T-ACC-7): upload ("POST", with bytes), replace
 * ("PUT"), download ("GET") or delete a file at `bucket/path`. Storage has
 * its own RLS on storage.objects, so this shows what that user may do.
 */
export async function asStorageUser(
  user: TestUser | null,
  method: "POST" | "PUT" | "GET" | "DELETE",
  bucketPath: string,
  file?: { bytes: Uint8Array; type: string },
): Promise<ApiResult> {
  const where = method === "GET" ? `authenticated/${bucketPath}` : bucketPath;
  const res = await fetch(`${url}/storage/v1/object/${where}`, {
    method,
    headers: {
      apikey: publishableKey,
      ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
      ...(file ? { "Content-Type": file.type } : {}),
    },
    body: file ? Buffer.from(file.bytes) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text };
}

/**
 * The one-time token a Supabase Auth email would contain, without sending
 * the email (admin API, secret key: test setup only). For "signup" it also
 * creates the user, with `data` as their metadata (e.g. { shop_name }).
 */
export async function emailLinkToken(
  type: "signup" | "magiclink",
  email: string,
  options: { password?: string; data?: Record<string, string> } = {},
): Promise<string> {
  const res = await call("/auth/v1/admin/generate_link", {
    method: "POST",
    headers: headers(secretKey),
    body: JSON.stringify({ type, email, ...options }),
  });
  const token = (res.body as { hashed_token?: string })?.hashed_token;
  if (!token) throw new Error(`generate_link: ${JSON.stringify(res)}`);
  return token;
}

/** Uses a one-time email token (as the /auth/confirm link would). Status. */
export async function verifyEmailToken(tokenHash: string): Promise<number> {
  return (await verifyEmailSession(tokenHash)).status;
}

/** Same, and the session token it logs in with (null if refused). */
export async function verifyEmailSession(
  tokenHash: string,
): Promise<{ status: number; token: string | null }> {
  const res = await call("/auth/v1/verify", {
    method: "POST",
    headers: headers(publishableKey),
    body: JSON.stringify({ token_hash: tokenHash, type: "email" }),
  });
  const token =
    (res.body as { access_token?: string } | null)?.access_token ?? null;
  return { status: res.status, token };
}

/** A user's account details (user_metadata), read with the secret key. */
export async function userMetadataOf(
  id: string,
): Promise<Record<string, unknown>> {
  const res = await call(`/auth/v1/admin/users/${id}`, {
    method: "GET",
    headers: headers(secretKey),
  });
  return (
    (res.body as { user_metadata?: Record<string, unknown> }).user_metadata ??
    {}
  );
}

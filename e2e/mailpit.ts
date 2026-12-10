// Mailpit is the mail catcher inside the local Supabase stack: every email
// local Supabase Auth sends lands there instead of a real inbox. These
// helpers read it through its API. Needs local Supabase (`pnpm db:start`).

const mailpit = "http://127.0.0.1:54324";

type Message = { ID: string; Subject: string };

async function search(to: string): Promise<Message[]> {
  const result = await fetch(
    `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
  ).then((r) => r.json());
  return result.messages ?? [];
}

/**
 * The /auth/confirm link in the newest email to `to` (waits up to 10 s).
 * Pass `newerThan` (a countEmails() result from before) to wait for a NEW
 * email rather than read an old one.
 */
export async function linkFromEmail(
  to: string,
  newerThan = 0,
): Promise<string> {
  // Emails arrive within a second or two; poll briefly.
  for (let i = 0; i < 20; i++) {
    const messages = await search(to);
    const id = messages.length > newerThan ? messages[0]?.ID : undefined;
    if (id) {
      const message = await fetch(`${mailpit}/api/v1/message/${id}`).then((r) =>
        r.json(),
      );
      // Supabase sends HTML only: take the link from href="…" and undo
      // the HTML escaping of "&".
      const href = String(message.HTML).match(
        /href="(http[^"]*\/auth\/confirm\?[^"]*)"/,
      )?.[1];
      if (href) return href.replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email with a link for ${to}`);
}

/**
 * T-ACC-12: the 6-digit code in the newest sign-up email to `to`. Pass
 * `newerThan` (a countEmails() result from before) to wait for a NEW email
 * rather than read an old one. Waits up to 10 s.
 */
export async function codeFromEmail(
  to: string,
  newerThan = 0,
): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const messages = await search(to);
    if (messages.length > newerThan) {
      const message = await fetch(
        `${mailpit}/api/v1/message/${messages[0].ID}`,
      ).then((r) => r.json());
      // The code sits alone in its own <p>: >123456<
      const code = String(message.HTML).match(/>\s*(\d{6})\s*</)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email with a code for ${to}`);
}

/** How many emails Mailpit holds for `to` right now. */
export async function countEmails(to: string): Promise<number> {
  return (await search(to)).length;
}

/** T-ACC-16: the words of the newest email to `to` (HTML tags removed). */
export async function textOfEmail(to: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const id = (await search(to))[0]?.ID;
    if (id) {
      const message = await fetch(`${mailpit}/api/v1/message/${id}`).then((r) =>
        r.json(),
      );
      return String(message.HTML)
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email for ${to}`);
}

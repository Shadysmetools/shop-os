import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// T-ACC-10: our Supabase Auth email templates (kept in the repo so local
// matches hosted). Every link must go through our /auth/confirm page with a
// one-time token_hash, so it logs the person in on their own device. The
// default {{ .ConfirmationURL }} doesn't, with our server-side login.

// Name in config.toml -> [file, the verifyOtp type its link must carry].
const templates = {
  // T-ACC-13: "signup", so /auth/confirm runs the sign-up password check.
  confirmation: ["supabase/templates/confirmation.html", "signup"],
  magic_link: ["supabase/templates/magic_link.html", "email"],
  recovery: ["supabase/templates/recovery.html", "recovery"],
};
const config = readFileSync("supabase/config.toml", "utf8");

describe.each(Object.entries(templates))(
  "%s email template",
  (name, [path, type]) => {
    const html = readFileSync(path, "utf8");

    it("links to /auth/confirm with the one-time token_hash", () => {
      expect(html).toContain(
        `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=${type}`,
      );
      expect(html).not.toContain("{{ .ConfirmationURL }}");
    });

    it("speaks Arabic (right to left) and English", () => {
      expect(html).toMatch(/dir="rtl" lang="ar"/);
      expect(html).toMatch(/dir="ltr" lang="en"/);
    });

    it("is registered in supabase/config.toml, with a subject", () => {
      const section = config.split(`[auth.email.template.${name}]`)[1] ?? "";
      expect(section).toContain(`content_path = "./${path}"`);
      expect(section).toMatch(/subject = ".+"/);
    });
  },
);

// T-ACC-12: the sign-up email carries the 6-digit code for /verify-email.
// Its backup link follows RedirectTo: /app after sign-up, but /invite/<token>
// when a staff invite goes to a brand-new email (Supabase sends this
// "Confirm signup" email instead of the magic link then).
describe("confirmation email (T-ACC-12)", () => {
  const html = readFileSync(templates.confirmation[0], "utf8");

  it("shows the 6-digit code", () => {
    expect(html).toContain("{{ .Token }}");
  });

  it("the backup link goes where the sign-up or invite asked", () => {
    expect(html).toContain("&next={{ .RedirectTo }}");
    expect(html).not.toContain("&next=/app");
  });
});

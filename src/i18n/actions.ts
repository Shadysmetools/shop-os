"use server";

import { cookies } from "next/headers";

import { isLocale, LOCALE_COOKIE } from "./config";

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

// Runs on the server when a language button is pressed. Setting a cookie in a
// Server Action makes Next.js re-render the page you are on, so the text and
// direction change without leaving the page.
export async function setLocale(formData: FormData) {
  const locale = formData.get("locale");
  // Never trust form input: only "ar" or "en" can be saved.
  if (typeof locale !== "string" || !isLocale(locale)) return;

  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: ONE_YEAR_IN_SECONDS,
    sameSite: "lax",
    // HTTPS only on the real site. Local dev runs on plain http://localhost.
    secure: process.env.NODE_ENV === "production",
  });
}

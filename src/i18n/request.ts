import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";

import { getMyMembership } from "@/lib/auth";

import { LOCALE_COOKIE, pickLocale } from "./config";

// next-intl calls this once per request to know the language and its texts.
// Your own choice (cookie) wins; if you never chose and you're logged in,
// your shop's language (T-ACC-7); otherwise Arabic. If your shops can't be
// read (an outage; auth.ts logs it), Arabic too: the error page needs a
// language as well.
export default getRequestConfig(async () => {
  const saved = (await cookies()).get(LOCALE_COOKIE)?.value;
  const shopLanguage = saved
    ? undefined
    : (await getMyMembership().catch(() => null))?.shop.language;
  const locale = pickLocale(saved, shopLanguage);

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Points next-intl at the file that picks the language for each request.
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    serverActions: {
      // Shop logos can be up to 2 MB (PRD 01) and travel in a Server Action
      // with the settings form; the default limit is 1 MB. 3 MB leaves room
      // for the other fields and the form's own overhead.
      bodySizeLimit: "3mb",
    },
  },
  // The invoice PDF reads its font files when it runs (T-SAL-7): without this
  // they would be missing on Vercel.
  outputFileTracingIncludes: {
    "/app/sales/[id]/pdf": ["./src/lib/invoice-pdf/fonts/*.ttf"],
    "/app/sales/[id]/share": ["./src/lib/invoice-pdf/fonts/*.ttf"],
    "/app/reports/pdf": ["./src/lib/invoice-pdf/fonts/*.ttf"],
    // T-AI-4: the assistant's system prompt is read from its file.
    "/api/telegram/webhook": ["./src/lib/ai/prompts/*.md"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

// Database tests read the local Supabase URL and keys from .env.local.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// `pnpm test` runs unit tests only. `pnpm test:db` (vitest --mode db) runs
// *.db.test.ts files, which need the local database (`pnpm db:start`).
// `pnpm perf:check` (--mode perf) runs *.perf.test.ts: speed budgets on the
// big fake shop (`pnpm perf:seed` first, T-REP-5).
const dbTests = ["src/**/*.db.test.ts"];
const perfTests = ["src/**/*.perf.test.ts"];

export default defineConfig(({ mode }) => ({
  resolve: {
    // Same "@/..." import alias as tsconfig.json, so tests can import app code.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test:
    mode === "db"
      ? { include: dbTests }
      : mode === "perf"
        ? { include: perfTests, testTimeout: 120_000, hookTimeout: 120_000 }
        : {
            include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
            exclude: [...configDefaults.exclude, ...dbTests, ...perfTests],
          },
}));

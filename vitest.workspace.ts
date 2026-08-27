import { defineWorkspace } from "vitest/config";

// Node project (shared + server) uses vitest.config.ts; the web package uses
// its own jsdom config. Root `pnpm test` runs both projects.
export default defineWorkspace(["./vitest.config.ts", "./web/vitest.config.ts"]);

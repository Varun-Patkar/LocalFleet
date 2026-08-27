import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    name: "node",
    environment: "node",
    include: ["**/src/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", ".research/**", ".superpowers/**", "web/**"],
  },
});

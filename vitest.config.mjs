import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["scripts/**/*.test.mjs", "packs/**/*.test.mjs", "dashboard/**/*.test.mjs"] },
});

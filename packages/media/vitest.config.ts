import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@tape-deck/domain": `${import.meta.dirname}/../domain/src/index.ts`,
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});

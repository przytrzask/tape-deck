import { defineConfig } from "vite";

const host = `http://127.0.0.1:${process.env.TAPEDECK_PORT ?? "5177"}`;

export default defineConfig({
  build: {
    emptyOutDir: true,
    outDir: "dist",
    rolldownOptions: {
      input: {
        main: `${import.meta.dirname}/index.html`,
        render: `${import.meta.dirname}/render.html`,
      },
    },
  },
  server: {
    proxy: {
      "/api": host,
      "/events": host,
      "/mcp": host,
      "/media": host,
      "/rpc": host,
    },
  },
});

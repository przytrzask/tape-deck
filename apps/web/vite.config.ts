import { defineConfig } from "vite";

const host = `http://127.0.0.1:${process.env.TAPEDECK_PORT ?? "5177"}`;

export default defineConfig({
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    proxy: { "/api": host, "/events": host, "/mcp": host, "/rpc": host },
  },
});

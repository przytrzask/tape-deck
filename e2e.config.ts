import { web } from "@e2e-dev/web";
import type { E2EConfig } from "e2e";

export default {
  tests: "e2e/**/*.e2e.ts",
  targets: [
    {
      app: {
        command: {
          args: [
            "-c",
            'rm -rf ".e2e/data/$TAPEDECK_PORT" && exec node apps/cli/dist/cli.js serve',
          ],
          env: {
            TAPEDECK_DATA_DIR: ".e2e/data/{port}",
            TAPEDECK_HOST: "127.0.0.1",
            TAPEDECK_PORT: "{port}",
          },
          executable: "sh",
          log: ".e2e/logs/app.log",
        },
        url: "http://127.0.0.1:0",
      },
      engine: web(),
      name: "web",
    },
  ],
} satisfies E2EConfig;

import type { E2EConfig } from "e2e";

import config from "./e2e.config.ts";

export default {
  ...config,
  tests: "e2e/fresh/*.e2e.ts",
} satisfies E2EConfig;

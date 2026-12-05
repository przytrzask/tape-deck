import { Config } from "effect";

import { ConfigService } from "./config-service.js";

export class TapeDeckConfig extends ConfigService.Service<TapeDeckConfig>()(
  "@tape-deck/core/TapeDeckConfig",
  {
    assetsDir: Config.option(Config.NonEmptyString("TAPEDECK_ASSETS_DIR")),
    dataDir: Config.NonEmptyString("TAPEDECK_DATA_DIR"),
    footageDir: Config.option(Config.NonEmptyString("TAPEDECK_FOOTAGE_DIR")),
    host: Config.NonEmptyString("TAPEDECK_HOST").pipe(
      Config.withDefault("127.0.0.1")
    ),
    port: Config.Port("TAPEDECK_PORT").pipe(Config.withDefault(5177)),
  }
) {}

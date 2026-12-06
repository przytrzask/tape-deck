import { implement } from "@tape-deck/capability/implement";
import { listOverlaysContract } from "@tape-deck/domain/contracts";

import { Assets } from "../assets/assets.js";

export const listOverlays = implement(listOverlaysContract, () =>
  Assets.use((assets) => assets.listOverlays)
);

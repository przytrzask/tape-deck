import { implement } from "@tape-deck/capability/implement";
import {
  listMusicContract,
  listOverlaysContract,
} from "@tape-deck/domain/contracts";

import { Assets } from "../assets/assets.js";

export const listOverlays = implement(listOverlaysContract, () =>
  Assets.use((assets) => assets.listOverlays)
);

export const listMusic = implement(listMusicContract, () =>
  Assets.use((assets) => assets.listMusic)
);

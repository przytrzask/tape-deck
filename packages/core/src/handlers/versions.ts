import { implement } from "@tape-deck/capability/implement";
import {
  listVersionsContract,
  restoreVersionContract,
  saveVersionContract,
} from "@tape-deck/domain/contracts";
import { Effect } from "effect";

import { Versions } from "../projects/versions.js";
import { snapshotOf } from "./edits.js";

export const listVersions = implement(listVersionsContract, ({ projectId }) =>
  Versions.use((versions) => versions.list(projectId))
);

export const saveVersion = implement(
  saveVersionContract,
  ({ label, projectId }) =>
    Versions.use((versions) => versions.save(projectId, label))
);

export const restoreVersion = implement(
  restoreVersionContract,
  ({ projectId, versionId }) =>
    Versions.use((versions) => versions.restore(projectId, versionId)).pipe(
      Effect.flatMap(snapshotOf)
    )
);

import { implement } from "@rat-stack/capability/implement";
import { Effect } from "effect";

import { inspectFileContract } from "./contracts.js";
import { FileInspector } from "./file-inspector.js";

export const inspectFile = implement(inspectFileContract, ({ path }) =>
  Effect.gen(function* inspectFileHandler() {
    const inspector = yield* FileInspector;

    return yield* inspector.inspect(path);
  })
);

export const capabilities = [inspectFile] as const;

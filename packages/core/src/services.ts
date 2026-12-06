import { Layer } from "effect";

import { AgentEdits } from "./agents/agent-edits.js";
import { Assets } from "./assets/assets.js";
import { Events } from "./events/events.js";
import { Footage } from "./footage/footage.js";
import { JobQueue } from "./jobs/job-queue.js";
import { ProjectStore } from "./projects/project-store.js";
import { Versions } from "./projects/versions.js";

export const CoreServices = Layer.mergeAll(
  Footage.layer,
  Assets.layer,
  Versions.layer
).pipe(
  Layer.provideMerge(ProjectStore.layer),
  Layer.provideMerge(AgentEdits.layer),
  Layer.provideMerge(JobQueue.layer),
  Layer.provideMerge(Events.layer)
);

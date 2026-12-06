import { Layer } from "effect";

import { Assets } from "./assets/assets.js";
import { Events } from "./events/events.js";
import { Footage } from "./footage/footage.js";
import { JobQueue } from "./jobs/job-queue.js";
import { ProjectStore } from "./projects/project-store.js";

export const CoreServices = Layer.mergeAll(
  Footage.layer,
  Assets.layer,
  ProjectStore.layer
).pipe(Layer.provideMerge(JobQueue.layer), Layer.provideMerge(Events.layer));

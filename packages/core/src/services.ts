import { Layer } from "effect";

import { Events } from "./events/events.js";
import { Footage } from "./footage/footage.js";
import { JobQueue } from "./jobs/job-queue.js";

export const CoreServices = Footage.layer.pipe(
  Layer.provideMerge(JobQueue.layer),
  Layer.provideMerge(Events.layer)
);

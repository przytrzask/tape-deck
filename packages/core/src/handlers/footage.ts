import { implement } from "@tape-deck/capability/implement";
import {
  cancelJobContract,
  getClipThumbnailsContract,
  getJobContract,
  listClipsContract,
  listTripsContract,
  prepareClipContract,
  setClockFixContract,
} from "@tape-deck/domain/contracts";

import { Footage } from "../footage/footage.js";
import { JobQueue } from "../jobs/job-queue.js";

export const listTrips = implement(listTripsContract, () =>
  Footage.use((footage) => footage.listTrips)
);

export const listClips = implement(listClipsContract, ({ trip }) =>
  Footage.use((footage) => footage.listClips(trip))
);

export const setClockFix = implement(
  setClockFixContract,
  ({ camera, fix, trip }) =>
    Footage.use((footage) => footage.setClockFix(trip, camera, fix))
);

export const getClipThumbnails = implement(
  getClipThumbnailsContract,
  ({ clipId }) => Footage.use((footage) => footage.thumbnails(clipId))
);

export const prepareClip = implement(prepareClipContract, ({ clipId }) =>
  Footage.use((footage) => footage.prepare(clipId))
);

export const getJob = implement(getJobContract, ({ jobId }) =>
  JobQueue.use((jobs) => jobs.get(jobId))
);

export const cancelJob = implement(cancelJobContract, ({ jobId }) =>
  JobQueue.use((jobs) => jobs.cancel(jobId))
);

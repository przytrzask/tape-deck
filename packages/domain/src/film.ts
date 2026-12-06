import { DateTime, Option } from "effect";

import { planFilm } from "./plan.js";
import type { ClipMedia, FilmPlan } from "./plan.js";
import { clipRefId } from "./project.js";
import type { ClipMediaStateValue, ProjectValue } from "./project.js";

const wallStart = (media: ClipMediaStateValue | undefined): ClipMedia => ({
  wallStartUs: Option.map(
    Option.fromUndefinedOr(media?.takenAt),
    (takenAt) => DateTime.toEpochMillis(takenAt) * 1000
  ),
});

export const planProject = (
  project: ProjectValue,
  media: readonly ClipMediaStateValue[] = []
): FilmPlan => {
  const byClip = new Map<string, ClipMediaStateValue>(
    media.map((entry) => [entry.clipId, entry])
  );

  return planFilm(
    {
      aspect: project.settings.aspect,
      clips: project.clips.map((clip) => ({
        id: clip.id,
        inUs: clip.inUs,
        look: clip.look,
        outUs: clip.outUs,
        source: clipRefId(clip.source),
        transitionToNext: clip.transitionToNext,
      })),
      defaultTransition: project.defaultTransition,
      fps: project.settings.fps,
      framing: project.settings.framing,
      look: project.look,
    },
    (source) => wallStart(byClip.get(source))
  );
};

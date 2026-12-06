import { Schema } from "effect";

export const ProjectId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
)
  .pipe(Schema.brand("ProjectId"))
  .annotate({
    description:
      "Project slug: lowercase letters, digits and single hyphens, for example `laax-2026`",
  });

export const Micros = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  .pipe(Schema.brand("Micros"))
  .annotate({ description: "A time in integer microseconds" });

export const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  .pipe(Schema.brand("Revision"))
  .annotate({
    description: "Project revision; every saved edit adds one",
  });

export const AssetId = Schema.String.check(Schema.isMinLength(1))
  .pipe(Schema.brand("AssetId"))
  .annotate({
    description:
      "An asset from the asset folder, for example an overlay video: `vhs-play08`",
  });

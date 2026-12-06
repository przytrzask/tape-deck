import { Schema } from "effect";

export class MediaFailed extends Schema.TaggedError<
  MediaFailed,
  { readonly brand: unique symbol }
>()("MediaFailed", {
  file: Schema.String,
  message: Schema.String,
  tool: Schema.Literals(["ffmpeg", "ffprobe"]),
}) {}

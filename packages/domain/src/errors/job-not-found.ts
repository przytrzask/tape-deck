import { Schema } from "effect";

export class JobNotFound extends Schema.TaggedError<
  JobNotFound,
  { readonly brand: unique symbol }
>()(
  "JobNotFound",
  {
    jobId: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 404 }
) {}

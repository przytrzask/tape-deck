import { Schema } from "effect";

export class TripNotFound extends Schema.TaggedError<
  TripNotFound,
  { readonly brand: unique symbol }
>()(
  "TripNotFound",
  {
    trip: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 404 }
) {}

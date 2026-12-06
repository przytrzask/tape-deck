import { Schema } from "effect";

export class AssetNotFound extends Schema.TaggedError<
  AssetNotFound,
  { readonly brand: unique symbol }
>()(
  "AssetNotFound",
  {
    assetId: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 404 }
) {}

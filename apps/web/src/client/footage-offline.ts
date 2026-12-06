import { FootageUnavailable } from "@tape-deck/domain";
import { Cause, Option, Schema } from "effect";
import type { Duration } from "effect";
import { AsyncResult } from "effect/reactivity";

import { RequestFailed } from "./request-failed.js";

export const FootageRequestFailed = Schema.Union([
  RequestFailed,
  FootageUnavailable,
]);

export type FootageRequestFailedValue = typeof FootageRequestFailed.Type;

export const FOOTAGE_RETRY: Duration.Input = "10 seconds";

const isUnavailable = Schema.is(FootageUnavailable);

export const toFootageFailure = (cause: {
  readonly message: string;
}): FootageRequestFailedValue =>
  isUnavailable(cause) ? cause : new RequestFailed({ message: cause.message });

export const footageOffline = (cause: Cause.Cause<FootageRequestFailedValue>) =>
  Option.filter(Cause.findErrorOption(cause), isUnavailable);

export const retryWhileOffline = <A>(
  result:
    | AsyncResult.Success<A, FootageRequestFailedValue>
    | AsyncResult.Failure<A, FootageRequestFailedValue>
): Duration.Input | undefined =>
  AsyncResult.isFailure(result) && Option.isSome(footageOffline(result.cause))
    ? FOOTAGE_RETRY
    : undefined;

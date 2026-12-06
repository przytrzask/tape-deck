import type { CameraValue } from "@tape-deck/domain";

export interface CameraHints {
  readonly formatTags: Readonly<Record<string, string>>;
  readonly videoHandler: string | undefined;
}

const tag = (tags: Readonly<Record<string, string>>, name: string) =>
  Object.entries(tags).find(([key]) => key.toLowerCase() === name)?.[1] ?? "";

const RULES: readonly (readonly [RegExp, CameraValue])[] = [
  [/osmo\s*pocket\s*3/iu, "pocket-3"],
  [/action\s*2/iu, "action-2"],
  [/\bneo\b/iu, "neo"],
];

export const cameraOf = ({ formatTags, videoHandler }: CameraHints) => {
  const encoder = tag(formatTags, "encoder");
  const rule = RULES.find(([pattern]) => pattern.test(encoder));

  if (rule !== undefined) {
    return rule[1];
  }

  const model = tag(formatTags, "com.apple.quicktime.model");
  const make = tag(formatTags, "com.apple.quicktime.make");

  if (/iphone/iu.test(model) || /^apple$/iu.test(make)) {
    return "iphone";
  }

  if (/^dji/iu.test(encoder) || /\bdji\.avc\b/iu.test(videoHandler ?? "")) {
    return "dji";
  }

  return "other";
};

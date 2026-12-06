export {
  FIXTURE_TRIP,
  FixtureFootage,
  SECOND_TRIP,
} from "./testing/fixture-footage.js";

export { makeFakeSpawner } from "./testing/fake-spawner.js";

export type {
  FakeLine,
  FakeProcess,
  FakeSpawner,
  SpawnRecord,
} from "./testing/fake-spawner.js";

export {
  LOUDNESS_RATE,
  frameLumas,
  inspectMp4,
  loudestUs,
  makeAlphaClip,
  makeColorClip,
  makeFlashClip,
  makeGreenScreenClip,
  makeToneFile,
  regionAlpha,
  regionColor,
  regionWhiteShare,
  soundLevels,
} from "./testing/inspect-mp4.js";

export type {
  AlphaClip,
  ColorClip,
  FlashClip,
  GreenScreenClip,
  Mp4Facts,
  Region,
  ToneFile,
} from "./testing/inspect-mp4.js";

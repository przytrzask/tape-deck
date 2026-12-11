import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Harness } from "../test/support/harness.ts";
import { encodePng } from "../test/support/png.ts";
import {
  TITLE_CASES,
  TITLE_PROGRESS,
  titleFile,
  titleTimeUs,
} from "../test/support/title-cases.ts";
import {
  TRANSITION_CASES,
  TRANSITION_PROGRESS,
  transitionFile,
} from "../test/support/transition-cases.ts";

const FRAMES = [0, 45, 90];

const SHEET_FRAME = 45;

const fileFor = (caseId: string, frame: number) =>
  `${caseId}-f${String(frame).padStart(3, "0")}.png`;

const pocArgument = () => {
  const at = process.argv.indexOf("--poc");

  return at === -1 ? undefined : process.argv[at + 1];
};

const framesOf = (golden: {
  readonly frames?: readonly number[] | undefined;
}): readonly number[] => golden.frames ?? FRAMES;

const timingNote = (row: {
  readonly cutFrame?: number | undefined;
  readonly frames?: readonly number[] | undefined;
}) =>
  row.frames === undefined
    ? ""
    : ` · frames ${row.frames.join(", ")}${row.cutFrame === undefined ? "" : `, a cut at frame ${row.cutFrame}`}`;

const sheet = (
  rows: readonly {
    readonly cutFrame?: number | undefined;
    readonly frames?: readonly number[] | undefined;
    readonly id: string;
    readonly label: string;
    readonly origin: string;
  }[],
  renderer: string,
  withPoc: boolean
) => {
  const cells = rows
    .map((row) => {
      const goldens = framesOf(row)
        .map((frame) => `<td><img src="${fileFor(row.id, frame)}"></td>`)
        .join("");

      const pocFile =
        row.origin === "poc"
          ? fileFor(row.id, SHEET_FRAME)
          : `poc/${fileFor(row.id, SHEET_FRAME)}`;

      const poc = withPoc ? `<td><img src="${pocFile}"></td>` : "";

      return `<tr><th>${row.label}<small>${row.origin === "poc" ? "golden from the POC engine" : "golden from the new engine"}${timingNote(row)}</small></th>${goldens}${poc}</tr>`;
    })
    .join("\n");

  return `<!doctype html>
<meta charset="utf-8">
<title>Tape Deck engine goldens</title>
<style>
body { background: #0a0a0a; color: #cfcfcf; font: 11px/1.45 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .04em; padding: 14px; }
th { text-align: left; padding-right: 14px; vertical-align: middle; }
th small { display: block; color: #6c6c6c; font-weight: normal; }
td { padding: 4px; }
img { display: block; width: 320px; border-radius: 4px; }
thead th { color: #fff; }
</style>
<p>Rendered by ${renderer}. Each row: the goldens at frames ${FRAMES.join(", ")}, or at the frames its label names${withPoc ? `, then the POC engine at frame ${SHEET_FRAME} on the same fixture (CHROMA GHOST trails in the POC come from its own feedback loop)` : ""}.</p>
<table>
<thead><tr><th>LOOK</th>${FRAMES.map((frame) => `<th>FRAME ${frame}</th>`).join("")}${withPoc ? "<th>POC</th>" : ""}</tr></thead>
${cells}
</table>
<p>Transitions: a cut from fixture frame 59 into fixture frame 30 (the second clip starts 1 s earlier in the footage), at these points of the transition window.</p>
<table>
<thead><tr><th>TRANSITION</th>${TRANSITION_PROGRESS.map((progress) => `<th>P = ${progress}</th>`).join("")}</tr></thead>
${TRANSITION_CASES.map(
  (transition) =>
    `<tr><th>${transition.label}</th>${TRANSITION_PROGRESS.map(
      (progress) =>
        `<td><img src="${transitionFile(transition.id, progress)}"></td>`
    ).join("")}</tr>`
).join("\n")}
</table>
<p>Titles: "LAAX 2026 / SNOW DAYS" from 0.5 s, 1 s in, 0.6 s out. Columns: 30 % and 70 % of the way in, then holding.</p>
<table>
<thead><tr><th>TITLE</th>${TITLE_PROGRESS.map((progress) => `<th>${progress >= 1 ? "HOLD" : `IN ${progress * 100} %`}</th>`).join("")}</tr></thead>
${TITLE_CASES.map(
  (title) =>
    `<tr><th>${title.label}</th>${TITLE_PROGRESS.map(
      (progress) => `<td><img src="${titleFile(title.id, progress)}"></td>`
    ).join("")}</tr>`
).join("\n")}
</table>
`;
};

const program = Effect.gen(function* writeGoldens() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const harness = yield* Harness;
  const pocDir = pocArgument();
  const outDir = path.join(import.meta.dirname, "..", "test", "goldens");
  yield* fs.makeDirectory(path.join(outDir, "poc"), { recursive: true });
  const cases = yield* harness.cases;

  for (const golden of cases) {
    if (golden.origin === "poc" && pocDir === undefined) {
      yield* Effect.logWarning(
        `Kept ${golden.id}: its goldens come from the POC engine. Pass --poc <vhs-memories/app> to rewrite them.`
      );
    } else {
      const frames = framesOf(golden);

      const spec = {
        cutFrame: golden.cutFrame,
        frames,
        steps: golden.steps,
      };

      const shots =
        golden.origin === "poc"
          ? yield* harness.renderPoc(spec)
          : yield* harness.render(spec);

      for (const [index, shot] of shots.entries()) {
        yield* fs.writeFile(
          path.join(outDir, fileFor(golden.id, frames[index] ?? 0)),
          encodePng(shot)
        );
      }
    }

    if (pocDir !== undefined && golden.origin === "engine") {
      const [reference] = yield* harness.renderPoc({
        frames: [SHEET_FRAME],
        steps: golden.steps,
      });

      if (reference !== undefined) {
        yield* fs.writeFile(
          path.join(outDir, "poc", fileFor(golden.id, SHEET_FRAME)),
          encodePng(reference)
        );
      }
    }

    yield* Effect.log(`Wrote ${golden.id} (${golden.origin})`);
  }

  for (const transition of TRANSITION_CASES) {
    const shots = yield* harness.renderTransition({
      progress: TRANSITION_PROGRESS,
      secondSteps: transition.secondSteps,
      steps: transition.steps,
      transition: transition.transition,
    });

    for (const [index, shot] of shots.entries()) {
      yield* fs.writeFile(
        path.join(
          outDir,
          transitionFile(transition.id, TRANSITION_PROGRESS[index] ?? 0)
        ),
        encodePng(shot)
      );
    }

    yield* Effect.log(`Wrote ${transition.id}`);
  }

  for (const title of TITLE_CASES) {
    const shots = yield* harness.renderTitle({
      font: title.font,
      layer: title.layer,
      steps: title.steps,
      style: title.style,
      times: TITLE_PROGRESS.map(titleTimeUs),
    });

    for (const [index, shot] of shots.entries()) {
      yield* fs.writeFile(
        path.join(outDir, titleFile(title.id, TITLE_PROGRESS[index] ?? 0)),
        encodePng(shot)
      );
    }

    yield* Effect.log(`Wrote ${title.id}`);
  }

  const sheetFile = path.join(outDir, "index.html");
  yield* fs.writeFileString(
    sheetFile,
    sheet(cases, harness.renderer, pocDir !== undefined)
  );
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* spawner.string(
    ChildProcess.make("pnpm", ["exec", "oxfmt", sheetFile])
  );
  yield* Effect.log(`Goldens written to ${outDir} by ${harness.renderer}`);
});

const pocDir = pocArgument();

NodeRuntime.runMain(
  program.pipe(
    Effect.provide(
      Layer.merge(
        Harness.layer(pocDir === undefined ? {} : { pocDir }),
        NodeServices.layer
      )
    )
  )
);

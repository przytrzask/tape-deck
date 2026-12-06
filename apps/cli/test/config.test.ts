// @effect-diagnostics nodeBuiltinImport:off asyncFunction:off newPromise:off globalTimers:off globalFetch:off -- Black-box tests of the built binary and the launchd runner script: they spawn processes, send signals and call the server over HTTP, so Node built-ins and Promises are the right tools at that boundary.
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

const cliDir = path.resolve(import.meta.dirname, "..");

const repoRoot = path.resolve(cliDir, "../..");

const cliPath = path.join(cliDir, "dist", "cli.js");

const runner = path.join(repoRoot, "deploy", "macos", "tapedeck-service.sh");

const temp = (prefix: string) =>
  realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));

const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !name.startsWith("TAPEDECK_") && name !== "APP_ENV"
  )
);

const freePort = async () => {
  const probe = createServer();
  // oxlint-disable-next-line promise/avoid-new -- node:net reports listen through a callback.
  await new Promise<void>((resolve) => {
    probe.listen(0, "127.0.0.1", resolve);
  });

  const { port } = Schema.decodeUnknownSync(
    Schema.Struct({ port: Schema.Int })
  )(probe.address());

  // oxlint-disable-next-line promise/avoid-new -- node:net reports close through a callback.
  await new Promise<void>((resolve) => {
    probe.close(() => {
      resolve();
    });
  });

  return port;
};

const sleep = async (ms: number) => {
  // oxlint-disable-next-line promise/avoid-new -- a plain delay between polls.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

const answers = async (url: string) => {
  try {
    const response = await fetch(url);

    return response.ok;
  } catch {
    return false;
  }
};

const waitForHttp = async (url: string, attempts = 100): Promise<void> => {
  if (await answers(url)) {
    return;
  }

  if (attempts <= 0) {
    throw new Error(`${url} did not answer within 10 seconds`);
  }

  await sleep(100);
  await waitForHttp(url, attempts - 1);
};

const exited = async (child: ChildProcess) =>
  // oxlint-disable-next-line promise/avoid-new -- a child process reports its exit through an event.
  await new Promise<number | null>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(child.exitCode);

      return;
    }

    child.on("exit", (code) => {
      resolve(code);
    });
  });

const post = async (base: string, contract: string) => {
  const response = await fetch(`${base}/api/${contract}`, {
    body: "{}",
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  return { body: await response.text(), status: response.status };
};

describe("service config", () => {
  it("serve fails at startup and names TAPEDECK_DATA_DIR when it is not set", () => {
    const result = spawnSync(process.execPath, [cliPath, "serve"], {
      cwd: repoRoot,
      encoding: "utf-8",
      env: { ...baseEnv, TAPEDECK_PORT: "1" },
      timeout: 20_000,
    });

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("TAPEDECK_DATA_DIR");
  });

  it("the launchd runner stops with a varlock report naming every folder the env file leaves out", () => {
    const folder = temp("tapedeck-env-");
    const envFile = path.join(folder, "service.env");

    writeFileSync(envFile, "TAPEDECK_PORT=5299\n");

    const result = spawnSync("/bin/sh", [runner], {
      cwd: folder,
      encoding: "utf-8",
      env: { ...baseEnv, TAPEDECK_ENV_FILE: envFile },
      timeout: 60_000,
    });

    const output = `${result.stdout}${result.stderr}`;

    expect(result.status).toBe(78);

    for (const name of [
      "TAPEDECK_DATA_DIR",
      "TAPEDECK_FOOTAGE_DIR",
      "TAPEDECK_ASSETS_DIR",
    ]) {
      expect(output).toContain(name);
    }

    expect(output).toContain("Fix:");
  });

  it("the launchd runner names a missing env file and how to make one", () => {
    const missing = path.join(temp("tapedeck-env-"), "nothing.env");

    const result = spawnSync("/bin/sh", [runner], {
      encoding: "utf-8",
      env: { ...baseEnv, TAPEDECK_ENV_FILE: missing },
      timeout: 20_000,
    });

    expect(result.status).toBe(78);
    expect(result.stderr).toContain(missing);
    expect(result.stderr).toContain("tapedeck.env.example");
  });

  it("the runner serves with a missing footage folder, answers FootageUnavailable, keeps serving, and stops promptly on SIGTERM", async () => {
    const folder = temp("tapedeck-svc-");
    const port = await freePort();
    const envFile = path.join(folder, "service.env");
    const missingFootage = path.join(folder, "nas-not-mounted");

    writeFileSync(
      envFile,
      [
        "APP_ENV=production",
        `TAPEDECK_DATA_DIR=${path.join(folder, "data")}`,
        `TAPEDECK_FOOTAGE_DIR=${missingFootage}`,
        `TAPEDECK_ASSETS_DIR=${path.join(folder, "assets-not-mounted")}`,
        "TAPEDECK_HOST=127.0.0.1",
        `TAPEDECK_PORT=${port}`,
        "",
      ].join("\n")
    );

    const child = spawn("/bin/sh", [runner], {
      env: { ...baseEnv, TAPEDECK_ENV_FILE: envFile },
      stdio: ["ignore", "ignore", "pipe"],
    });

    const base = `http://127.0.0.1:${port}`;

    try {
      await waitForHttp(`${base}/`);

      const trips = await post(base, "listTrips");

      expect(trips.status).toBe(503);
      expect(trips.body).toContain("FootageUnavailable");
      expect(trips.body).toContain(missingFootage);
      expect(await post(base, "listProjects")).toEqual({
        body: "[]",
        status: 200,
      });

      const events = await fetch(`${base}/events`);

      expect(events.status).toBe(200);

      const started = performance.now();

      child.kill("SIGTERM");
      await exited(child);

      expect(performance.now() - started).toBeLessThan(8000);
    } finally {
      child.kill("SIGKILL");
    }
  });
});

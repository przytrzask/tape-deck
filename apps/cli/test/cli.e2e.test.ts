// @effect-diagnostics nodeBuiltinImport:off asyncFunction:off newPromise:off globalTimers:off -- Black-box tests of the built binary: they spawn dist/cli.js as a child process and assert on stdout, stderr, and exit codes. Node built-ins and a Promise-based stdio conversation are the right tools at that boundary, so the Effect-native diagnostics are off here.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

const cliDir = path.resolve(import.meta.dirname, "..");

const repoRoot = path.resolve(cliDir, "../..");

const cliPath = path.join(cliDir, "dist", "cli.js");

const dataDir = realpathSync(mkdtempSync(path.join(tmpdir(), "tapedeck-cli-")));

const env = { ...process.env, TAPEDECK_DATA_DIR: dataDir };

const decodeOpenApi = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      paths: Schema.Record(
        Schema.String,
        Schema.Record(Schema.String, Schema.Unknown)
      ),
    })
  )
);

const JsonRpcResponse = Schema.Struct({
  error: Schema.optional(Schema.Unknown),
  id: Schema.optional(Schema.Finite),
  result: Schema.optional(Schema.Unknown),
});

const decodeJsonRpcResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(JsonRpcResponse)
);

const decodeToolsList = Schema.decodeUnknownSync(
  Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        annotations: Schema.optional(
          Schema.Struct({ readOnlyHint: Schema.optional(Schema.Boolean) })
        ),
        name: Schema.String,
      })
    ),
  })
);

const OUTPUT_BYTES = 16 * 1024 * 1024;

const runCli = (arguments_: readonly string[]) =>
  spawnSync(process.execPath, [cliPath, ...arguments_], {
    cwd: repoRoot,
    encoding: "utf-8",
    env,
    maxBuffer: OUTPUT_BYTES,
  });

const mcpConversation = async (
  messages: readonly object[]
): Promise<(typeof JsonRpcResponse.Type)[]> =>
  // oxlint-disable-next-line promise/avoid-new -- A child process conversation has no library Promise to return.
  await new Promise<(typeof JsonRpcResponse.Type)[]>((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, "mcp"], {
      cwd: repoRoot,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses: (typeof JsonRpcResponse.Type)[] = [];
    const wanted = messages.filter((message) => "id" in message).length;
    let buffer = "";

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`mcp timed out with stdout: ${buffer}`));
    }, 15_000);

    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (line.trim() === "") {
          continue;
        }

        const message = decodeJsonRpcResponse(line);

        if (message.id !== undefined) {
          responses.push(message);
        }
      }

      if (responses.length >= wanted) {
        clearTimeout(timer);
        child.kill();
        resolve(responses);
      }
    });
    child.on("error", reject);

    for (const message of messages) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    }
  });

describe("built CLI", () => {
  it("prints help and exits cleanly", () => {
    const result = runCli(["--help"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("USAGE");

    for (const name of ["listProjects", "openapi", "serve", "mcp"]) {
      expect(result.stdout).toContain(name);
    }
  });

  it("runs listProjects as a command against the data folder", () => {
    const result = runCli(["listProjects"]);

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([]);
  });

  it("names the missing data folder setting", () => {
    const result = spawnSync(process.execPath, [cliPath, "listProjects"], {
      cwd: repoRoot,
      encoding: "utf-8",
      env: { ...process.env, TAPEDECK_DATA_DIR: "" },
    });

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("TAPEDECK_DATA_DIR");
  });

  it("names the busy port and how to free it when serve cannot listen", async () => {
    const blocker = createServer();
    // oxlint-disable-next-line promise/avoid-new -- node:net reports listen through a callback.
    await new Promise<void>((resolve) => {
      blocker.listen(0, "127.0.0.1", resolve);
    });

    const { port } = Schema.decodeUnknownSync(
      Schema.Struct({ port: Schema.Int })
    )(blocker.address());

    const result = spawnSync(process.execPath, [cliPath, "serve"], {
      cwd: repoRoot,
      encoding: "utf-8",
      env: { ...env, TAPEDECK_HOST: "127.0.0.1", TAPEDECK_PORT: String(port) },
    });

    blocker.close();

    const output = `${result.stdout}${result.stderr}`;

    expect(result.status).not.toBe(0);
    expect(output).toContain(`Could not listen on 127.0.0.1:${port}`);
    expect(output).toContain("Fix:");
  });

  it("prints an OpenAPI document with one /api path per contract", () => {
    const result = runCli(["openapi"]);

    expect(result.status).toBe(0);
    const document = decodeOpenApi(result.stdout);
    expect(document.paths["/api/listProjects"]?.post).toBeDefined();
  });
});

describe("built MCP server", () => {
  it("lists the capabilities as tools over stdio", async () => {
    const responses = await mcpConversation([
      {
        id: 1,
        jsonrpc: "2.0",
        method: "initialize",
        params: {
          capabilities: {},
          clientInfo: { name: "e2e", version: "0.0.0" },
          protocolVersion: "2025-06-18",
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { id: 2, jsonrpc: "2.0", method: "tools/list", params: {} },
    ]);

    const listing = responses.find((response) => response.id === 2);
    expect(listing?.error).toBeUndefined();
    const result = decodeToolsList(listing?.result);

    const tool = result.tools.find(
      (candidate) => candidate.name === "listProjects"
    );

    expect(tool).toBeDefined();
    expect(tool?.annotations?.readOnlyHint).toBe(true);
  });
});

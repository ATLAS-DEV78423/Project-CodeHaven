import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { messageSchema } from "@codehaven/contracts";
import { LANE_CAPABILITY_HEADER } from "../src/api.ts";

/** The real entry point, spawned directly: Node strips the TS types in place. */
const SERVER_ENTRY = fileURLToPath(new URL("../src/server.ts", import.meta.url));

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const LANE_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "55555555-5555-4555-8555-555555555555";

/** The one secret. It lives only in the capability file, never in argv or config. */
const CAPABILITY_TOKEN = "the-lane-capability-token-that-must-stay-in-its-file";

/** A contract-shaped message for the POST /messages response. */
const SEND_RESULT_MESSAGE = messageSchema.parse({
  messageId: "88888888-8888-4888-8888-888888888888",
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  from: { kind: "lane", laneId: LANE_ID },
  to: { kind: "human" },
  body: "hello",
  status: "pending",
  createdAt: "2026-11-06T00:00:00.000Z",
  expiresAt: "2026-11-07T00:00:00.000Z",
  idempotencyKey: "key-1",
});

type Recorded = {
  readonly requests: Array<{
    readonly method: string;
    readonly url: string;
    readonly headers: IncomingHttpHeaders;
    readonly body: string;
  }>;
};

/** A local HTTP stub that records the exact request and answers contract shapes. */
const startApi = async (): Promise<{
  readonly base: string;
  readonly recorded: Recorded;
  readonly close: () => Promise<void>;
}> => {
  const recorded: Recorded = { requests: [] };
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      recorded.requests.push({
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        body,
      });
      const payload =
        request.url?.includes("/messages/receipt") === true
          ? { messages: [] }
          : request.method === "GET"
            ? { messages: [] }
            : { message: SEND_RESULT_MESSAGE, deduplicated: false };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(payload));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return {
    base: `http://127.0.0.1:${address.port}`,
    recorded,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
};

/**
 * Write the two real files a launch hands the server: a config that names the
 * capability file by path, and the capability file that holds the token.
 */
const writeConfigFiles = async (apiUrl: string): Promise<{
  readonly directory: string;
  readonly configPath: string;
  readonly capabilityPath: string;
}> => {
  const directory = await mkdtemp(join(tmpdir(), "codehaven-mcp-stdio-"));
  const capabilityPath = join(directory, "capability.json");
  const configPath = join(directory, "config.json");
  await writeFile(capabilityPath, JSON.stringify({ token: CAPABILITY_TOKEN }), { mode: 0o600 });
  await writeFile(
    configPath,
    JSON.stringify({
      apiUrl,
      workspaceId: WORKSPACE_ID,
      laneId: LANE_ID,
      sessionId: SESSION_ID,
      capabilityFile: capabilityPath,
    }),
  );
  return { directory, configPath, capabilityPath };
};

type Frame = { id?: number; method?: string; params?: unknown; result?: unknown; error?: unknown };

/** Spawn the real program with `--config <abs config.json>` and speak NDJSON. */
const runServer = (
  configPath: string,
): {
  readonly request: (frame: unknown) => void;
  readonly next: () => Promise<Frame>;
  readonly argv: readonly string[];
  readonly stderr: () => string;
  readonly close: () => void;
} => {
  const argv = [SERVER_ENTRY, "--config", configPath];
  const child = spawn(process.execPath, argv, {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let stderr = "";
  const frames: Frame[] = [];
  let waiter: ((frame: Frame) => void) | undefined;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line !== "") {
        const frame = JSON.parse(line) as Frame;
        const resolve = waiter;
        waiter = undefined;
        if (resolve !== undefined) resolve(frame);
        else frames.push(frame);
      }
      newline = buffer.indexOf("\n");
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  return {
    argv,
    stderr: () => stderr,
    close: () => {
      child.stdin.end();
      child.kill();
    },
    request: (frame) => {
      child.stdin.write(`${JSON.stringify(frame)}\n`);
    },
    next: async () => {
      const queued = frames.shift();
      if (queued !== undefined) return queued;
      return new Promise<Frame>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timed out waiting for a frame")), 10_000);
        waiter = (frame) => {
          clearTimeout(timer);
          resolve(frame);
        };
      });
    },
  };
};

test("the real server answers initialize, tools/list and tools/call over stdio", async (t) => {
  const { base, recorded, close } = await startApi();
  t.after(close);
  const { directory, configPath } = await writeConfigFiles(base);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = runServer(configPath);
  t.after(() => server.close());

  server.request({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
  });
  const initialized = await server.next();
  assert.equal(initialized.id, 1);
  const initResult = initialized.result as {
    protocolVersion: string;
    capabilities: { tools: unknown };
  };
  assert.equal(typeof initResult.protocolVersion, "string");
  assert.notEqual(initResult.capabilities.tools, undefined);

  server.request({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const listed = await server.next();
  const tools = (listed.result as { tools: Array<{ name: string; description: string }> }).tools;
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ["acknowledge_messages", "get_messages", "send_message"],
    "exactly the three tools are listed",
  );
  const send = tools.find((tool) => tool.name === "send_message");
  assert.ok(send !== undefined);
  assert.equal(/does not assign work/i.test(send.description), true);
  assert.equal(/does not authorize/i.test(send.description), true);
  assert.equal(/does not make the recipient act/i.test(send.description), true);

  server.request({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "send_message", arguments: { to: { kind: "human" }, body: "hello" } },
  });
  const called = await server.next();
  assert.equal(called.id, 3);
  const content = (called.result as { content: Array<{ type: string; text: string }> }).content;
  assert.equal(content[0]?.type, "text");
  assert.equal(content[0]?.text.includes("88888888-8888-4888-8888-888888888888"), true);

  assert.equal(recorded.requests.length, 1, "one POST reached the API");
  const request = recorded.requests[0];
  assert.equal(request?.method, "POST");
  assert.equal(request?.url, `/v1/workspaces/${WORKSPACE_ID}/messages`);
  assert.equal(
    request?.headers[LANE_CAPABILITY_HEADER.toLowerCase()],
    CAPABILITY_TOKEN,
    "the lane capability travels in its own header",
  );
  assert.equal(request?.headers.authorization, undefined, "no Authorization header is sent");
  assert.equal(
    request?.body.includes("hello"),
    true,
    "the body the agent wrote is what travelled",
  );
});

test("the real server refuses a tool call it does not know", async (t) => {
  const { base, close } = await startApi();
  t.after(close);
  const { directory, configPath } = await writeConfigFiles(base);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = runServer(configPath);
  t.after(() => server.close());

  server.request({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "assign_work" },
  });
  const answered = await server.next();
  const result = answered.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(result.isError, true);
});

test("the capability token is not in argv or the config file, only in the capability file", async (t) => {
  const { base, close } = await startApi();
  t.after(close);
  const { directory, configPath, capabilityPath } = await writeConfigFiles(base);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = runServer(configPath);
  t.after(() => server.close());

  const joined = server.argv.join(" ");
  assert.equal(joined.includes(CAPABILITY_TOKEN), false, "the token is not in argv");
  assert.equal(joined.includes(configPath), true, "the config path travels, not the token");

  const configText = await readFile(configPath, "utf8");
  assert.equal(configText.includes(CAPABILITY_TOKEN), false, "the token is not in the config file");
  const config = JSON.parse(configText) as { capabilityFile: string };
  assert.equal(
    config.capabilityFile,
    capabilityPath,
    "the config names the capability file by path",
  );

  const capabilityText = await readFile(capabilityPath, "utf8");
  assert.equal(
    capabilityText.includes(CAPABILITY_TOKEN),
    true,
    "the token lives only in the capability file",
  );
});

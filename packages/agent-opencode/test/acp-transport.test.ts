import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { createAcpTransport } from "../src/acp-transport.ts";

const peer = () => {
  const toPeer = new PassThrough();
  const fromPeer = new PassThrough();
  const transport = createAcpTransport({ input: toPeer, output: fromPeer });
  const sent: Record<string, unknown>[] = [];
  let buffered = "";
  toPeer.on("data", (chunk: Buffer) => {
    buffered += chunk.toString("utf8");
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) if (line.length > 0) sent.push(JSON.parse(line));
  });
  const reply = (frame: unknown) => fromPeer.write(`${JSON.stringify(frame)}\n`);
  return { transport, sent, reply, fromPeer };
};

test("a response is correlated to its request by id, even when replies arrive out of order", async () => {
  const { transport, sent, reply } = peer();
  const first = transport.request("initialize", { protocolVersion: 1 });
  const second = transport.request("session/new", { cwd: "/tmp/w", mcpServers: [] });
  const ids = sent.map((frame) => frame.id as number);
  assert.deepEqual(ids, [1, 2]);

  reply({ jsonrpc: "2.0", id: ids[1], result: { sessionId: "ses_1" } });
  reply({ jsonrpc: "2.0", id: ids[0], result: { agentCapabilities: {} } });

  assert.deepEqual(await second, { sessionId: "ses_1" });
  assert.deepEqual(await first, { agentCapabilities: {} });
});

test("a JSON-RPC error rejects the request with its code and message", async () => {
  const { transport, sent, reply } = peer();
  const pending = transport.request("session/load", {});
  const id = sent[0]?.id;
  reply({ jsonrpc: "2.0", id, error: { code: -32_602, message: "session not found" } });
  await assert.rejects(pending, /session not found/);
});

test("a frame without an id is dispatched as a notification, split across chunks", () => {
  const { transport, fromPeer } = peer();
  const seen: string[] = [];
  transport.onNotification((notification) => seen.push(notification.method));
  const frame = `${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: {} })}\n`;
  fromPeer.write(frame.slice(0, 20));
  fromPeer.write(frame.slice(20));
  assert.deepEqual(seen, ["session/update"]);
});

test("the output ending closes the transport and rejects what is pending", async () => {
  const { transport, fromPeer } = peer();
  let closed = false;
  transport.onClose(() => {
    closed = true;
  });
  const pending = transport.request("session/prompt", {});
  fromPeer.end();
  await assert.rejects(pending, /closed/);
  assert.equal(closed, true);
});

test("a frame larger than the limit closes the transport instead of buffering it", async () => {
  const { transport, fromPeer } = peer();
  let closed = false;
  transport.onClose(() => {
    closed = true;
  });
  const pending = transport.request("session/prompt", {});
  fromPeer.write("x".repeat(1_048_577));
  await assert.rejects(pending, /closed/);
  assert.equal(closed, true);
});

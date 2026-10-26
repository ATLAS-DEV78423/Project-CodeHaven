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
  assert.equal(typeof id, "number", "the request must have been sent with a numeric id");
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

test("a peer request reaches onRequest and is answered with respond", async () => {
  const { transport, sent, reply } = peer();
  const requests: unknown[] = [];
  transport.onRequest((request) => requests.push(request));

  const ours = transport.request("session/prompt", { prompt: [] });
  const ourId = sent[0]?.id as number;

  // The peer's ids start at 1 too, so this id collides with our pending request.
  reply({ jsonrpc: "2.0", id: ourId, method: "session/request_permission", params: { sessionId: "s" } });

  assert.deepEqual(requests, [
    { id: ourId, method: "session/request_permission", params: { sessionId: "s" } },
  ]);

  transport.respond(ourId, { outcome: { outcome: "selected", optionId: "allow" } });
  assert.deepEqual(sent[sent.length - 1], {
    jsonrpc: "2.0",
    id: ourId,
    result: { outcome: { outcome: "selected", optionId: "allow" } },
  });

  // Still correlated to our own request: had the request frame resolved it, this
  // await would yield `undefined` and the response below would be dropped.
  reply({ jsonrpc: "2.0", id: ourId, result: { stopReason: "end_turn" } });
  assert.deepEqual(await ours, { stopReason: "end_turn" });
});

test("a peer request with no handler is answered method-not-supported instead of hanging", () => {
  const { sent, reply } = peer();
  reply({ jsonrpc: "2.0", id: 7, method: "session/request_permission", params: {} });
  assert.deepEqual(sent[sent.length - 1], {
    jsonrpc: "2.0",
    id: 7,
    error: { code: -32_601, message: "method not supported" },
  });
});

test("notify sends a frame with a method and no id", () => {
  const { transport, sent } = peer();
  transport.notify("session/cancel", { sessionId: "ses_1" });
  assert.deepEqual(sent, [{ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "ses_1" } }]);
});

test("an explicit close rejects what is pending, fires close once, and throws on notify", async () => {
  const { transport } = peer();
  let closes = 0;
  transport.onClose(() => {
    closes += 1;
  });
  const pending = transport.request("session/prompt", {});
  transport.close();
  transport.close();
  await assert.rejects(pending, /closed/);
  assert.equal(closes, 1);
  await assert.rejects(transport.request("session/prompt", {}), /closed/);
  assert.throws(() => transport.notify("session/cancel", {}), /closed/);
});

test("a frame that is not JSON is dropped and the next frame in the chunk still arrives", () => {
  const { transport, fromPeer } = peer();
  const seen: string[] = [];
  transport.onNotification((notification) => seen.push(notification.method));
  fromPeer.write(`{"not":"a frame"\n${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: {} })}\n`);
  assert.deepEqual(seen, ["session/update"]);
});

test("a throwing notification handler does not lose the rest of the chunk", () => {
  const { transport, fromPeer } = peer();
  const seen: string[] = [];
  transport.onNotification(() => {
    throw new Error("handler bug");
  });
  transport.onNotification((notification) => seen.push(notification.method));
  const first = JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: {} });
  const second = JSON.stringify({ jsonrpc: "2.0", method: "session/update_again", params: {} });
  fromPeer.write(`${first}\n${second}\n`);
  assert.deepEqual(seen, ["session/update", "session/update_again"]);
});

test("an error on the child's stdin closes the transport instead of crashing the process", async () => {
  const toPeer = new PassThrough();
  const fromPeer = new PassThrough();
  const transport = createAcpTransport({ input: toPeer, output: fromPeer });
  let closed = false;
  transport.onClose(() => {
    closed = true;
  });
  const pending = transport.request("session/prompt", {});
  // A dead child's stdin: writing to it emits EPIPE, which with no listener is an
  // uncaught 'error' event and takes the extension host down.
  toPeer.destroy(new Error("write EPIPE"));
  await assert.rejects(pending, /closed/);
  assert.equal(closed, true);
});

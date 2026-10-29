import assert from "node:assert/strict";
import test from "node:test";
import { createAcpClient } from "../src/acp.ts";
import type { AgentProcess } from "../src/process.ts";

type FakeProcess = AgentProcess & {
  readonly feed: (value: string) => void;
  readonly end: () => void;
  readonly writes: string[];
};

const fakeProcess = (): FakeProcess => {
  const values: string[] = [];
  const waiters: Array<(result: IteratorResult<string>) => void> = [];
  let ended = false;
  const feed = (value: string): void => {
    const waiter = waiters.shift();
    if (waiter) waiter({ value, done: false });
    else values.push(value);
  };
  const end = (): void => {
    ended = true;
    while (waiters.length > 0) waiters.shift()?.({ value: undefined, done: true });
  };
  const writes: string[] = [];
  return {
    feed,
    end,
    writes,
    stdout: {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<string>> => {
          const value = values.shift();
          if (value !== undefined) return { value, done: false };
          if (ended) return { value: undefined, done: true };
          return new Promise((resolve) => waiters.push(resolve));
        },
      }),
    },
    writeLine: async (line) => {
      writes.push(line);
    },
    endInput: async () => undefined,
    wait: async () => new Promise(() => undefined),
    stop: async () => ({ exitCode: null, signal: "SIGTERM" }),
  };
};

const requestId = (line: string): number => JSON.parse(line).id as number;

test("ACP frames are line-framed, correlated, and notifications are separate", async () => {
  const process = fakeProcess();
  const client = createAcpClient(process);
  const first = client.request("first", { value: 1 });
  const second = client.request("second", { value: 2 });
  assert.equal(process.writes.length, 2);

  const secondWrite = process.writes[1];
  const firstWrite = process.writes[0];
  assert.ok(secondWrite);
  assert.ok(firstWrite);
  process.feed(`{"jsonrpc":"2.0","id":${requestId(secondWrite)},"result":{"second":true}}\n`);
  process.feed(
    `{"jsonrpc":"2.0","method":"session/update","params":{"safe":true,"secret":"not forwarded"}}\n{"jsonrpc":"2.0","id":${requestId(firstWrite)},"result":{"first":true}}\n`,
  );

  assert.deepEqual(await second, { second: true });
  assert.deepEqual(await first, { first: true });
  const notification = await client.notifications[Symbol.asyncIterator]().next();
  assert.deepEqual(notification.value, {
    method: "session/update",
    params: { safe: true, secret: "not forwarded" },
  });
  assert.equal(notification.done, false);
});

test("ACP disconnect rejects pending requests without exposing a frame", async () => {
  const process = fakeProcess();
  const client = createAcpClient(process);
  const pending = client.request("never", {});
  process.end();
  await assert.rejects(pending, { message: "ACP transport disconnected" });
});

test("ACP notifications carry no id, and a closed client refuses them", async () => {
  const process = fakeProcess();
  const client = createAcpClient(process);
  await client.notify("session/cancel", { sessionId: "provider-secret-session-id" });
  assert.equal(process.writes.length, 1);
  const frame = JSON.parse(process.writes[0] ?? "") as {
    id?: unknown;
    method?: unknown;
    params?: unknown;
  };
  assert.equal(frame.id, undefined);
  assert.equal(frame.method, "session/cancel");
  assert.deepEqual(frame.params, { sessionId: "provider-secret-session-id" });

  client.close();
  await assert.rejects(client.notify("session/cancel", { sessionId: "x" }), {
    message: "ACP transport disconnected",
  });
});

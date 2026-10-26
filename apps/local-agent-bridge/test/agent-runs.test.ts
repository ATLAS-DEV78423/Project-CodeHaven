import assert from "node:assert/strict";
import test from "node:test";
import type { AgentAdapter } from "@codehaven/agent-core";
import { type AgentEvent, createLogger, type LaneId } from "@codehaven/contracts";
import { AGENT_EVENT_BUFFER_MAX, createAgentRuns } from "../src/agent-runs.ts";

const logger = createLogger(() => {});

const LANE = "66666666-6666-4666-8666-666666666666" as LaneId;

const event = (type: AgentEvent["type"], detail?: string): AgentEvent => ({
  type,
  agentState: "running",
  occurredAt: "2026-10-26T10:00:00.000Z",
  ...(detail === undefined ? {} : { detail }),
});

/** A stub adapter: no process, a scripted stream, and a record of what it was asked. */
const stubAdapter = (script: {
  events?: readonly AgentEvent[];
  hangUntilEnded?: boolean;
  denyStart?: "not_available";
  invalidEvent?: boolean;
}) => {
  const calls: string[] = [];
  let release: (() => void) | undefined;
  const adapter: AgentAdapter = {
    providerId: "opencode",
    detect: async () => ({ available: true }),
    capabilities: async () => ({
      providerId: "opencode",
      providerVersion: "test",
      detectedAt: "2026-10-26T10:00:00.000Z",
      capabilities: {
        structuredEvents: true,
        approvals: false,
        cancellation: true,
        resume: false,
        hooks: false,
        modelSelection: false,
        transcriptExport: false,
        localOnly: true,
        memoryContext: true,
        structuredMemoryProposals: false,
      },
    }),
    start: async (input) => {
      calls.push(`start:${input.laneId}`);
      if (script.denyStart !== undefined) {
        return { ok: false, reason: script.denyStart };
      }
      return { ok: true, value: { runId: "adapter-run" } };
    },
    send: async () => {
      calls.push("send");
      return { ok: true, value: undefined };
    },
    stop: async () => {
      calls.push("stop");
      return { ok: true, value: { runId: "adapter-run", state: "cancelled", graceful: true } };
    },
    events: async function* () {
      if (script.invalidEvent === true) {
        // A provider event the contract refuses, cast past the type on purpose:
        // the registry must not trust what an adapter hand-builds.
        yield { type: "transcript", agentState: "running" } as unknown as AgentEvent;
        return;
      }
      for (const item of script.events ?? []) {
        yield item;
      }
      if (script.hangUntilEnded === true) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    },
  };
  return { adapter, calls, release: () => release?.() };
};

const setup = (script: Parameters<typeof stubAdapter>[0], options?: { runsMax?: number }) => {
  const stub = stubAdapter(script);
  const registry = createAgentRuns({
    adapters: [{ providerId: "opencode", create: () => stub.adapter }],
    host: { launch: () => Promise.reject(new Error("the stub must not launch")), logger },
    logger,
    ...(options?.runsMax === undefined ? {} : { runsMax: options.runsMax }),
  });
  return { registry, stub };
};

const startRequest = {
  providerId: "opencode" as const,
  laneId: LANE,
  workspaceRoot: "/tmp/w",
  instructions: "memory only",
};

test("events are numbered by the run, from 1, and announced in order", async () => {
  const { registry } = setup({ events: [event("session_started"), event("progress_summary", "one")] });
  const started = await registry.start(startRequest);
  assert.ok(started.ok);
  await new Promise((resolve) => setImmediate(resolve));

  const polled = registry.poll({ runId: started.value.runId, afterSequence: 0 });
  assert.deepEqual(
    polled?.events.map((entry) => entry.sequence),
    [1, 2],
  );
  assert.equal(polled?.finished, true);
});

test("the cursor is exclusive, so a reader never sees an event twice", async () => {
  const { registry } = setup({ events: [event("session_started"), event("progress_summary", "one")] });
  const started = await registry.start(startRequest);
  assert.ok(started.ok);
  await new Promise((resolve) => setImmediate(resolve));

  const after = registry.poll({ runId: started.value.runId, afterSequence: 1 });
  assert.deepEqual(
    after?.events.map((entry) => entry.event.type),
    ["progress_summary"],
  );
});

test("a run that never ended is not finished, and a known run is not the same as a finished one", async () => {
  const { registry, stub } = setup({ hangUntilEnded: true });
  const started = await registry.start(startRequest);
  assert.ok(started.ok);

  assert.equal(registry.poll({ runId: started.value.runId, afterSequence: 0 })?.finished, false);
  assert.equal(registry.poll({ runId: "never-issued", afterSequence: 0 }), undefined);
  stub.release();
});

test("a stream longer than the buffer is ended with an overflow error, not accumulated", async () => {
  const many = Array.from({ length: AGENT_EVENT_BUFFER_MAX + 10 }, () =>
    event("progress_summary", "x"),
  );
  const { registry } = setup({ events: many });
  const started = await registry.start(startRequest);
  assert.ok(started.ok);
  await new Promise((resolve) => setImmediate(resolve));

  const polled = registry.poll({ runId: started.value.runId, afterSequence: 0 });
  assert.ok(polled);
  assert.equal(polled.events.length, AGENT_EVENT_BUFFER_MAX);
  assert.equal(polled.finished, true);
  assert.equal(polled.events.at(-1)?.event.type, "session_error");
  assert.equal(polled.events.at(-1)?.event.detail, "the event buffer overflowed");
});

test("an event the contract refuses ends the run instead of leaving a hole", async () => {
  const { registry } = setup({ invalidEvent: true });
  const started = await registry.start(startRequest);
  assert.ok(started.ok);
  await new Promise((resolve) => setImmediate(resolve));

  const polled = registry.poll({ runId: started.value.runId, afterSequence: 0 });
  assert.equal(polled?.finished, true);
  assert.equal(polled?.events.at(-1)?.event.detail, "the provider emitted an event that is not valid");
});

test("send reaches the adapter, and an unknown run is refused before it is asked", async () => {
  const { registry, stub } = setup({ hangUntilEnded: true });
  const started = await registry.start(startRequest);
  assert.ok(started.ok);

  assert.deepEqual(
    await registry.send({ runId: started.value.runId, message: { kind: "text", text: "again" } }),
    { ok: true, value: undefined },
  );
  assert.deepEqual(
    await registry.send({ runId: "never-issued", message: { kind: "text", text: "x" } }),
    { ok: false, reason: "unknown_run" },
  );
  assert.deepEqual(await registry.stop({ runId: "never-issued" }), {
    ok: false,
    reason: "unknown_run",
  });
  assert.deepEqual(stub.calls, [`start:${LANE}`, "send"]);
  stub.release();
});

test("an unavailable provider is refused, and no run id is issued", async () => {
  const { registry } = setup({ denyStart: "not_available" });
  assert.deepEqual(await registry.start(startRequest), { ok: false, reason: "not_available" });
});

test("a finished run is evicted when the bridge is over its limit, and a running one is not", async () => {
  const finished = setup({ events: [event("session_started")] }, { runsMax: 1 });
  const first = await finished.registry.start(startRequest);
  assert.ok(first.ok);
  await new Promise((resolve) => setImmediate(resolve));

  const second = await finished.registry.start(startRequest);
  assert.ok(second.ok);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(finished.registry.poll({ runId: first.value.runId, afterSequence: 0 }), undefined);
  assert.ok(finished.registry.poll({ runId: second.value.runId, afterSequence: 0 }));
});

test("a provider the bridge was not built with is refused as not available", async () => {
  const { registry } = setup({});
  assert.deepEqual(await registry.start({ ...startRequest, providerId: "codex" }), {
    ok: false,
    reason: "not_available",
  });
  assert.deepEqual(await registry.detect("codex"), { available: false });
});

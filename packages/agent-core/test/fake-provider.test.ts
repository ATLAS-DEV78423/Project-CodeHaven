import assert from "node:assert/strict";
import test from "node:test";
import type { AgentEvent, LaneId } from "@codehaven/contracts";
import type { AgentStartInput } from "../src/adapter.ts";
import { createFakeAdapter, type FakeScript, fakeScripts } from "../src/fake-provider.ts";

/**
 * The ten roadmap scenarios, as fixtures — CP5.3.
 *
 * Each test consumes one fixture and asserts the exact sequence: the types, the
 * states, and the way the stream ends. The endings are the point — finished,
 * failed, crashed and cancelled are four different facts, and a consumer that
 * cannot tell them apart would report a dead agent as a completed one.
 */

const LANE_ID = "66666666-6666-4666-8666-666666666666" as LaneId;

const START: AgentStartInput = {
  laneId: LANE_ID,
  workspaceRoot: "/tmp/worktree",
  instructions: "memory only",
};

const drain = async (iterator: AsyncIterator<AgentEvent>): Promise<AgentEvent[]> => {
  const events: AgentEvent[] = [];
  for (;;) {
    const next = await iterator.next();
    if (next.done === true) {
      return events;
    }
    events.push(next.value);
  }
};

const collect = (stream: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> =>
  drain(stream[Symbol.asyncIterator]());

/** Start a script and hand back the provider, the run and its iterator. */
const open = async (script: FakeScript, input: Partial<AgentStartInput> = {}) => {
  const provider = createFakeAdapter({ script });
  const started = await provider.adapter.start({ ...START, ...input });
  assert.equal(started.ok, true, "the run must start");
  if (!started.ok) {
    throw new Error("unreachable");
  }
  return {
    provider,
    run: started.value,
    iterator: provider.adapter.events(started.value)[Symbol.asyncIterator](),
  };
};

/** Let microtasks settle — the drive loop runs on them. */
const settle = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });
};

test("progress: two steps, then completion", async () => {
  const { provider, run } = await open(fakeScripts.progress());

  const events = await collect(provider.adapter.events(run));

  assert.deepEqual(
    events.map((event) => event.type),
    ["session_started", "progress_summary", "progress_summary", "session_finished"],
  );
  assert.deepEqual(
    events.map((event) => event.agentState),
    ["running", "running", "running", "completed"],
  );
  assert.equal(events[1]?.detail, "reading the plan");
  assert.equal(events[2]?.detail, "writing the change");
});

test("file changes: the paths are repository-relative", async () => {
  const { provider, run } = await open(fakeScripts.fileChanges());

  const events = await collect(provider.adapter.events(run));

  assert.deepEqual(events[1]?.changedPaths, ["src/a.ts", "src/b.ts"]);
});

test("completion: the minimal run", async () => {
  const { provider, run } = await open(fakeScripts.completion());

  const events = await collect(provider.adapter.events(run));

  assert.deepEqual(
    events.map((event) => [event.type, event.agentState]),
    [
      ["session_started", "running"],
      ["session_finished", "completed"],
    ],
  );
});

test("failure: the provider reports it, then finishes as failed", async () => {
  const { provider, run } = await open(fakeScripts.failure());

  const events = await collect(provider.adapter.events(run));

  assert.deepEqual(
    events.map((event) => [event.type, event.agentState]),
    [
      ["session_started", "running"],
      ["session_error", "failed"],
      ["session_finished", "failed"],
    ],
  );
});

test("crash: an error and no finish — a dead run is not a finished one", async () => {
  const { provider, run } = await open(fakeScripts.crash());

  const events = await collect(provider.adapter.events(run));

  assert.deepEqual(
    events.map((event) => event.type),
    ["session_started", "progress_summary", "session_error"],
  );
  assert.equal(
    events.some((event) => event.type === "session_finished"),
    false,
    "a crashed run must not report a finish",
  );
  // The run is over: stopping it again is refused rather than reported as a cancel.
  const stopped = await provider.adapter.stop({ run });
  assert.deepEqual(stopped, { ok: false, reason: "already_finished" });
});

test("duplicates: the same event twice is delivered twice, not deduplicated", async () => {
  const { provider, run } = await open(fakeScripts.duplicates());

  const events = await collect(provider.adapter.events(run));

  // Deduplication is the consumer's business: an adapter that swallowed a
  // re-delivery would be deciding what the provider meant.
  assert.equal(events.length, 4);
  assert.deepEqual(events[1], events[2]);
  assert.equal(events[1]?.occurredAt, "2026-10-25T10:00:05.000Z");
});

test("hang: the provider stays silent until the gate opens", async () => {
  const { provider, iterator } = await open(fakeScripts.hang());

  const first = await iterator.next();
  assert.equal(first.value?.type, "session_started");

  // Keep the pending read: it is the consumer's wait, and dropping it would
  // lose the event it eventually delivers.
  const pending = iterator.next();
  const raced = await Promise.race([
    pending.then(() => "settled" as const),
    settle().then(() => "pending" as const),
  ]);
  assert.equal(raced, "pending");
  assert.deepEqual(provider.control.waiting(), ["gate-1"]);

  provider.control.release("gate-1");

  const released = await pending;
  assert.equal(released.value?.detail, "released");
  const rest = await drain(iterator);
  assert.deepEqual(
    rest.map((event) => event.type),
    ["session_finished"],
  );
});

test("approval: approving continues the run", async () => {
  const { provider, run, iterator } = await open(fakeScripts.approval());

  assert.equal((await iterator.next()).value?.type, "session_started");
  assert.equal((await iterator.next()).value?.type, "approval_waiting");
  // The provider is parked on a decision nobody has made yet.
  assert.deepEqual(provider.control.waiting(), ["approval-1"]);

  const sent = await provider.adapter.send({
    run,
    message: { kind: "approval", approvalId: "approval-1", decision: "approve" },
  });
  assert.deepEqual(sent, { ok: true, value: undefined });

  const rest = await drain(iterator);
  assert.deepEqual(
    rest.map((event) => [event.type, event.agentState]),
    [
      ["progress_summary", "running"],
      ["session_finished", "completed"],
    ],
  );
  assert.deepEqual(provider.control.messages(run.runId), [
    { kind: "approval", approvalId: "approval-1", decision: "approve" },
  ]);
});

test("approval: denying blocks the run rather than failing it", async () => {
  const { provider, run, iterator } = await open(fakeScripts.approval());

  await iterator.next();
  await iterator.next();
  await provider.adapter.send({
    run,
    message: { kind: "approval", approvalId: "approval-1", decision: "deny" },
  });

  const rest = await drain(iterator);
  assert.deepEqual(
    rest.map((event) => [event.type, event.agentState]),
    [["session_finished", "blocked"]],
  );
  assert.match(rest[0]?.detail ?? "", /denied/);
});

test("cancel: stopping a parked run ends it as cancelled", async () => {
  const { provider, run, iterator } = await open(fakeScripts.cancel());

  assert.equal((await iterator.next()).value?.type, "session_started");
  assert.equal((await iterator.next()).value?.type, "progress_summary");

  const stopped = await provider.adapter.stop({ run });
  assert.deepEqual(stopped, {
    ok: true,
    value: { runId: run.runId, state: "cancelled", graceful: true },
  });

  const rest = await drain(iterator);
  assert.deepEqual(
    rest.map((event) => [event.type, event.agentState]),
    [["session_finished", "cancelled"]],
  );

  // A second stop is refused: the run is over.
  assert.deepEqual(await provider.adapter.stop({ run }), {
    ok: false,
    reason: "already_finished",
  });
});

test("resume: a new run continues where the parked one stopped", async () => {
  const provider = createFakeAdapter({ script: fakeScripts.resume() });
  const first = await provider.adapter.start(START);
  assert.equal(first.ok, true);
  if (!first.ok) {
    return;
  }
  const firstIterator = provider.adapter.events(first.value)[Symbol.asyncIterator]();
  assert.equal((await firstIterator.next()).value?.type, "session_started");
  assert.equal((await firstIterator.next()).value?.detail, "part one");
  assert.deepEqual(provider.control.waiting(), ["resume-1"]);

  const second = await provider.adapter.start({
    ...START,
    resume: { fromRunId: first.value.runId },
  });
  assert.equal(second.ok, true);
  if (!second.ok) {
    return;
  }

  const rest = await collect(provider.adapter.events(second.value));
  assert.deepEqual(
    rest.map((event) => event.detail ?? event.type),
    ["part two", "session_finished"],
  );
});

test("the same script and clock produce the same events twice", async () => {
  // Two independent providers, same fixture, no clock injected: the default
  // clock is deterministic, so the two streams must be byte for byte equal.
  const a = createFakeAdapter({ script: fakeScripts.progress() });
  const b = createFakeAdapter({ script: fakeScripts.progress() });
  const firstRun = await a.adapter.start(START);
  const secondRun = await b.adapter.start(START);
  assert.equal(firstRun.ok && secondRun.ok, true);
  if (!firstRun.ok || !secondRun.ok) {
    return;
  }

  const firstEvents = await collect(a.adapter.events(firstRun.value));
  const secondEvents = await collect(b.adapter.events(secondRun.value));

  assert.deepEqual(firstEvents, secondEvents);
  assert.equal(firstEvents.length, 4);
});

test("a run this adapter never started cannot be read or written", async () => {
  const { provider } = await open(fakeScripts.completion());
  const forged = { runId: "fake-run-999" };

  assert.throws(() => provider.adapter.events(forged), /no run/);
  assert.deepEqual(
    await provider.adapter.send({ run: forged, message: { kind: "text", text: "hello" } }),
    { ok: false, reason: "unknown_run" },
  );
  assert.deepEqual(await provider.adapter.stop({ run: forged }), {
    ok: false,
    reason: "unknown_run",
  });
});

test("a non-empty mcpServers input is refused as an unsupported capability", async () => {
  const provider = createFakeAdapter({ script: fakeScripts.completion() });

  const result = await provider.adapter.start({
    ...START,
    mcpServers: [{ name: "codehaven", command: "node", args: ["server.js"] }],
  });

  assert.deepEqual(result, { ok: false, reason: "unsupported_capability" });
});

test("undefined and empty mcpServers inputs still start", async () => {
  const withUndefined = createFakeAdapter({ script: fakeScripts.completion() });
  assert.equal((await withUndefined.adapter.start(START)).ok, true);

  const withEmpty = createFakeAdapter({ script: fakeScripts.completion() });
  assert.equal((await withEmpty.adapter.start({ ...START, mcpServers: [] })).ok, true);
});

test("browser fixture emits only the structured browsing lifecycle", async () => {
  const { run, provider } = await open(fakeScripts.browser());
  const events = await collect(provider.adapter.events(run));
  assert.deepEqual(events.map((item) => [item.type, item.browserActivity]), [
    ["session_started", undefined],
    ["browser_activity", "started"],
    ["progress_summary", undefined],
    ["browser_activity", "finished"],
    ["session_finished", undefined],
  ]);
});

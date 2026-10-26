import assert from "node:assert/strict";
import test from "node:test";
import { agentEventSchema } from "@codehaven/contracts";
import { mapSessionUpdate, mapStopReason } from "../src/acp-events.ts";

const AT = "2026-10-26T10:00:00.000Z";

test("a tool call becomes a short progress summary, never its payload", () => {
  const event = mapSessionUpdate(
    {
      sessionUpdate: "tool_call",
      title: "Read file",
      rawInput: { content: "const secret = process.env.TOKEN" },
    },
    AT,
  );
  assert.equal(event?.type, "progress_summary");
  assert.equal(event?.detail, "Read file");
  assert.doesNotMatch(JSON.stringify(event), /TOKEN/);
});

test("a tool call with no title still produces a summary that carries no payload", () => {
  const event = mapSessionUpdate(
    { sessionUpdate: "tool_call", rawInput: { content: "class A {}" } },
    AT,
  );
  assert.equal(event?.type, "progress_summary");
  assert.ok(event !== undefined && event.detail !== undefined && event.detail.length > 0);
  assert.doesNotMatch(JSON.stringify(event), /class A/);
});

test("tool call locations become repository-relative changed paths", () => {
  const event = mapSessionUpdate(
    {
      sessionUpdate: "tool_call_update",
      locations: [{ path: "/repo/src/a.ts" }, { path: "src/b.ts" }, { path: ".\\src\\c.ts" }],
    },
    AT,
    // An agent reports absolute paths; only a root makes one relative. The
    // Windows path is outside it, so it is dropped rather than reinterpreted.
    { root: "/repo" },
  );
  assert.equal(event?.type, "files_changed");
  assert.deepEqual(event?.changedPaths, ["src/a.ts", "src/b.ts"]);
  assert.doesNotThrow(() => agentEventSchema.parse(event));
});

test("an absolute path is dropped when no root is known, never guessed at", () => {
  // Without a root there is no way to tell where the repository begins, and a
  // path that is not proved to be inside it must not be reported as a change.
  assert.equal(
    mapSessionUpdate(
      { sessionUpdate: "tool_call_update", locations: [{ path: "/repo/src/a.ts" }] },
      AT,
    ),
    undefined,
  );
});

test("a path that cannot be repository-relative is dropped, and an event with no paths is not emitted", () => {
  assert.equal(
    mapSessionUpdate({ sessionUpdate: "tool_call_update", locations: [{ path: "C:\\x\\y.ts" }] }, AT),
    undefined,
  );
  assert.equal(
    mapSessionUpdate({ sessionUpdate: "tool_call_update", locations: [{ path: "../escape.ts" }] }, AT),
    undefined,
  );
});

test("a path under a Windows root becomes repository-relative on any host", () => {
  const event = mapSessionUpdate(
    {
      sessionUpdate: "tool_call_update",
      locations: [{ path: "C:\\work\\repo\\src\\a.ts" }, { path: "C:\\work\\repo\\src\\a.ts" }],
    },
    AT,
    { root: "C:\\work\\repo" },
  );
  assert.equal(event?.type, "files_changed");
  // Deduplicated: one file changed is one entry.
  assert.deepEqual(event?.changedPaths, ["src/a.ts"]);
  assert.doesNotThrow(() => agentEventSchema.parse(event));
});

test("changed paths are capped at the contract's limit", () => {
  const locations = Array.from({ length: 260 }, (_, index) => ({ path: `src/f${index}.ts` }));
  const event = mapSessionUpdate({ sessionUpdate: "tool_call_update", locations }, AT);
  assert.equal(event?.changedPaths?.length, 200);
  assert.doesNotThrow(() => agentEventSchema.parse(event));
});

test("a long title is clamped, not truncated into an invalid event", () => {
  const event = mapSessionUpdate({ sessionUpdate: "tool_call", title: "x".repeat(900) }, AT);
  assert.equal(event?.detail?.length, 500);
});

test("provider reasoning and assistant text are never mapped", () => {
  for (const sessionUpdate of ["agent_thought_chunk", "agent_message_chunk", "user_message_chunk"]) {
    assert.equal(
      mapSessionUpdate({ sessionUpdate, content: { type: "text", text: "reasoning" } }, AT),
      undefined,
      `${sessionUpdate} produced an event`,
    );
  }
});

test("housekeeping updates are never mapped", () => {
  for (const sessionUpdate of ["available_commands_update", "usage_update", "unknown_future_kind"]) {
    assert.equal(mapSessionUpdate({ sessionUpdate }, AT), undefined);
  }
});

test("each stop reason becomes the right ending", () => {
  assert.equal(mapStopReason("end_turn", AT).type, "session_finished");
  assert.equal(mapStopReason("end_turn", AT).agentState, "completed");
  assert.equal(mapStopReason("cancelled", AT).agentState, "cancelled");
  assert.equal(mapStopReason("max_tokens", AT).agentState, "failed");
  assert.equal(mapStopReason(undefined, AT).agentState, "failed");
});

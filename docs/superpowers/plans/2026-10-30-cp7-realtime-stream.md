# CP7 — The realtime lane stream: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking. **Do not commit, push, or open a PR without the user's
> authorization** — this repository's convention, not a default.

**Goal:** A lane row moves because a durable lane event landed, not because someone reopened the
surface — and a deployment with no realtime secret keeps today's two reads instead of breaking.

**Architecture:** One small server seam (lane-event frames on the existing workspace SSE stream,
plus a ticket header path), one ~150-line client in the extension (`fetch` + `ReadableStream`, no
`EventSource`, no dependency), and one pure `applyLaneChange` in the wire. The client is a single
loop in a single file; there is no reconnecting wrapper, no transport interface, and no event bus.

**Tech Stack:** TypeScript (ESM, `nodenext`, explicit `.ts` imports) · `node --test` · Biome ·
zod (`packages/contracts`) · `node:http` for the gate's fake server · global `fetch`,
`ReadableStreamDefaultReader`, `TextDecoder`, `AbortController` (all Node 22 built-ins).

**Spec / authorities:** `AGENTS.md` (the rules; it wins) · `nextsteps.md` §3.3 and §4 (the gap) ·
`docs/adr/ADR-0009-dedicated-durable-lane-events.md` (the durable event contract, especially §1 and
§5) · `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md` (live membership recheck) ·
`docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md` (the plan this one continues).

---

## Global Constraints

Copied from `AGENTS.md`; every task's requirements include these implicitly.

- **Biome is the only linter and formatter.** No ESLint, no Prettier. `node --test` is the only test
  runner. Every dependency is pinned exactly — no `^`, no `~`.
- **No new dependency.** The stream uses `fetch`, `response.body.getReader()`, `TextDecoder` and
  `AbortController`. `EventSource` is not in Node and is not needed.
- **The access token travels only in the `Authorization` header.** `api-client.ts:31-34` states the
  rule and `api-client.test.ts:266-269` pins it. The realtime ticket is a separate, two-minute,
  workspace-scoped credential and it travels in the `Authorization` header too — Task 2, Step 5
  adds the server path that accepts it there. This client never puts a credential in a URL.
- **A client path is resolved against the configured origin and refused before a credential
  attaches.** `api-client.ts:552-556` is the existing check; the stream reuses it.
- **A failure body is never read.** `api-client.ts:581-585`. The stream's non-200 answers are read
  by status only.
- **The stream must not use `api-client.request()`.** That helper sets
  `AbortSignal.timeout(10_000)` (`api-client.ts:572`) and `accept: application/json` (`:558`); both
  are wrong for a response that is meant to stay open.
- **Windows is the dev machine.** The gate uses a loopback `node:http` server on port 0, never a
  Unix socket. No test may require POSIX.
- **Do not add a fixed `sleep` to a test.** Wait for the condition the assertion checks; the
  existing `waitFor` in `realtime-stream.test.ts:200-214` is the pattern.
- **Never weaken, skip, or delete a failing test to make a run green.**
- **Repository source, prompts, transcripts, provider credentials and shell output never reach the
  backend or a log.** A lane frame carries the normalized record only: `type`, `agentState`,
  `occurredAt`, `laneSequence`, ids and the bounded `detail`/`changedPaths` the contract allows.
- **Stop after three attempts at the same failure** and report the blocker.

### Platform rule for every number

Every test count recorded here carries its OS and whether `DATABASE_URL` was set. A count without
those two is the defect this repository keeps repeating.

---

## 1. Where this plan starts

### 1.1 The two halves, verified

| Half | What exists | Evidence |
|---|---|---|
| **Ticket** | `POST /v1/realtime/ticket` mints a workspace-scoped, device-bound ticket with a two-minute lifetime and no role. It reads no body. Without a signing key it answers `501 unsupported` and mints nothing. | `apps/api/src/realtime.ts:22,33-39,94-117`; `apps/api/src/server.ts:3287-3342`; `apps/api/src/main.ts:100-114,274-276` |
| **Stream** | `GET /v1/workspaces/:id/events` verifies the ticket, re-reads the membership, and hands the response to a stream that polls a log, rechecks membership on a timer, heartbeats, and closes on removal. | `apps/api/src/realtime-stream.ts:105-216`; `apps/api/src/server.ts:4311-4383` |
| **Client** | **Nothing.** `grep -rn "EventSource\|text/event-stream\|ReadableStream\|ticket" apps/desktop-extension/src packages/*/src` returns nothing. | verified 2026-10-30 |

So the client is not a wiring task. But the gap description is also incomplete in a way that changes
the dispatch: **the stream that exists does not carry lane events.**

### 1.2 The fact that decides the design: the stream is an activity stream

`createRealtimeStream` takes an `ActivityPort` and polls `activity.eventsAfter(workspaceId, cursor,
BATCH)` (`realtime-stream.ts:165`). The server serializes each row with `activityEventDto`
(`server.ts:2314`), whose cursor is `workspaceSequence` (`server.ts:1768-1780`). That log is
`activity_events`, the coordination log.

Lane events live in `lane_events`, a different table with a per-lane `laneSequence`
(`apps/api/src/adapters/postgres-lane-events.ts:83-170`). The append writes the event and the
`lanes.agent_status` projection in one transaction and **never writes `activity_events`**
(`postgres-lane-events.ts:157-163`). ADR-0009 §1 says why: "An agent event is not copied into
`activity_events`, because two durable records would create two histories for one provider fact"
(`ADR-0009:59-63`). ADR-0009 §5 adds: "E8.2 does not multiplex `lane_events` into the existing
workspace SSE stream… a future push transport may notify that a lane cursor advanced, but it must
preserve the lane cursor and durable-first rule rather than invent a second ordering scheme"
(`ADR-0009:150-154`).

**Consequence.** A client that connects to today's stream receives activity frames and can never
move a lane row. `nextsteps.md:429-433` says the stream "replaces those two reads"; with the code as
it stands, it cannot. The smallest correct change is a lane-event frame on the same stream, gated by
the same ticket and membership check — which is exactly the "future push transport may notify" that
ADR-0009 already permits. This plan adds that frame (Task 2) and then the client (Tasks 3-5). The
client is still the bulk; the server seam is roughly 100 lines across one port method and two
adapters.

### 1.3 Eight things that make this harder than "wire it up"

1. **The stream carries activity, not lane events** (§1.2). This is the one that changes what gets
   dispatched: without Task 2 there is nothing for the client to consume.
2. **The SSE route accepts the ticket only in the query string** (`server.ts:4326-4330`). That is
   correct for `EventSource` and wrong for a client that can set a header. The client must not put a
   credential in a URL, so Task 2, Step 5 adds `Authorization: Bearer <ticket>` and the client uses
   it.
3. **`api-client` collapses `501` to `malformed`.** `kindOfStatus` (`api-client.ts:496-504`) has no
   `501`, so the degrade path cannot tell "this deployment has no realtime secret" from "the server
   answered garbage". Task 1 adds an `unsupported` kind.
4. **The existing request helper would kill the stream after ten seconds** (`api-client.ts:572`).
   The stream needs its own `fetch` call, not `request()`.
5. **A lane frame cannot use SSE `id:`.** The route treats `Last-Event-ID` as the activity cursor
   (`server.ts:4354-4362`). A lane sequence there would make a reconnect skip activity events. The
   lane cursor must travel in the payload.
6. **The lane event record does not carry `agentStatus`.** It carries `agentState`
   (`contracts/src/lane-events.ts:72-81`). The row's label uses `agentStatus`
   (`mission-control.ts:805`), which is the `lanes` projection. A frame with only the record moves
   the description but not the label; the frame must also carry the projected status.
7. **The two reads cannot simply be deleted.** A server with no secret answers `501`, and a server
   without migration 0015 has no lane events to frame. The reads stay as the degrade; the live path
   passes no callback. Task 5 makes that conditional rather than removing the seam.
8. **`onReconnect` must finish its read before the new body is read.** Otherwise a frame can be
   applied to a snapshot that the read then replaces, losing the frame. The loop awaits the read
   before `pump` starts (Task 3, Step 3). This is why the reconnect read is not fire-and-forget.

---

## 2. The design, in seven answers

### 2.1 How the client gets a ticket

`POST /v1/realtime/ticket` with the ordinary device access token in `Authorization: Bearer …`
(`server.ts:3296`), **no body** (`server.ts:3325-3327`), and no workspace in the path: the workspace
comes from the token's binding (`server.ts:3306`). The route re-reads membership before minting
(`server.ts:3317-3323`). The answer is `200 { ticket, expiresAt }` (`server.ts:3341`).

The client adds `mintRealtimeTicket(accessToken)` to `api-client.ts`, parses `{ ticket, expiresAt }`
field by field, and maps `501` to a new `ApiFailureKind: "unsupported"`. It does not cache the
ticket: it mints immediately before every connect, including reconnects. The lifetime is two minutes
(`realtime.ts:22`) and the ticket is only checked at subscribe (`server.ts:4331`), so a stream may
outlive the ticket it opened with; a reconnect needs a fresh one.

**When the route answers `unsupported`** — a deployment whose `CODEHAVEN_REALTIME_SECRET` is absent
or blank (`main.ts:100-114`, `main.ts:274-276`) — `startLaneStream` returns `"unsupported"` without
opening a connection. The caller keeps `onFirstPost` and the settle read exactly as they are today
(`activate.ts:930-932,958-970`). The surface does **not** paint `connection: "unavailable"`: the
control plane still answers reads, and realtime is an enhancement, not the connection's truth.

`401` from the mint is a dead credential: stop and let the normal load path sign out. `403` is a
removed member: call `onRevoked`, paint `access: "revoked"`, stop. `unavailable` is retried with the
same backoff as a dropped stream.

### 2.2 How it connects

The extension host is Node. `EventSource` is not available; `fetch` with a `ReadableStream` is. The
mechanism is:

```ts
const response = await fetch(url, {
  headers: {
    accept: "text/event-stream",
    authorization: `Bearer ${ticket}`,
    ...(lastEventId === undefined ? {} : { "last-event-id": lastEventId }),
  },
  signal,
});
const reader = response.body.getReader();
const decoder = new TextDecoder();
let buffer = "";
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  // split on "\n\n"; keep the tail as the partial frame
}
```

The server writes `\n` line endings (`realtime-stream.ts:172-176`), so the parser splits on `\n\n`
and does not pretend to be a general SSE parser. `retry:` sets the reconnect delay
(`realtime-stream.ts:199`); `:` comments are ignored (`:203`); `event: revoked` stops without a
retry (`:193`).

Named failure modes, and what the client does with each:

| Failure | Behaviour |
|---|---|
| **Partial frame** | The bytes after the last `\n\n` stay in the buffer. A half `data:` line is never parsed. On a dropped connection the partial tail is discarded with the connection. |
| **Reconnect** | On `done` or a read error, wait the server's `retry:` hint (default 1 s), mint a fresh ticket, reconnect with `Last-Event-ID` set to the last activity id, and await the reconnect read before reading the new body. A `401` is retried once, then stops. |
| **A server that never sends anything** | The server writes `retry:` and `event: ready` immediately, then a heartbeat every 15 s (`realtime-stream.ts:203`). The client arms an idle watchdog at 31 s, resets it on every chunk, and aborts/reconnects when it fires. |
| **A server that never answers the headers** | `openEventStream` has no artificial timeout, but the fetch's own connection failure surfaces as `unavailable`; the loop backs off and retries. |
| **`event: revoked`** | Stop, do not retry, call `onRevoked`. The server closes the socket after the frame (`realtime-stream.ts:193-194`). |
| **A 403 at connect** | The membership is gone. Same as `revoked`: paint and stop. |
| **The caller closes** | `AbortController.abort()`; the server's `request.on("close")` clears its timers (`realtime-stream.ts:207-208`). |

### 2.3 The frame format and the dedupe rule

Two event names on one stream:

```text
event: activity
id: 42
data: {"eventId":"…","workspaceSequence":42,"type":"intent.published",…}

event: lane
data: {"laneId":"…","agentStatus":"working","event":{"eventId":"…","runId":"…",
       "runSequence":1,"laneSequence":7,"type":"session_started","agentState":"running",
       "occurredAt":"…","recordedAt":"…"}}
```

The lane frame has **no `id:`**. `Last-Event-ID` is the activity cursor; putting a per-lane sequence
there would make a reconnect skip activity events. The lane cursor is `event.laneSequence`, in the
payload. `agentStatus` is the `lanes.agent_status` projection read in the same poll, so the row's
label moves with the event instead of waiting for a lanes read.

Before either, the server writes `event: ready` with `data: {"lanes":true|false}`. `false` means the
deployment has no lane-event port; the client keeps the two reads.

**The dedupe rule, in one sentence:** apply a lane frame only when `event.laneSequence` is greater
than the highest `laneSequence` already applied for that `laneId`; a frame at or below it is
dropped.

**The test that proves it:** feed the same frame twice, then the next frame, and assert the row
shows the next frame and the apply counter is 2, not 3 (`lane-stream.test.ts`, Task 6, Step 3).

A malformed lane frame is dropped and the stream continues. It is not a snapshot, so there is
nothing to refuse; blanking a working surface over one bad frame would be worse than ignoring it.

### 2.4 The cursor

The stream has exactly one cursor: the activity `workspaceSequence`, carried by `id:` and honoured
from `Last-Event-ID` or `?after=` (`server.ts:4354-4362`). It is **not** a lane cursor. Lane events
are durable and ordered per lane by `laneSequence`, and the replay route is the only cursor
mechanism: `GET …/lanes/:laneId/events?after=N` returns rows with `laneSequence > N`, plus
`nextCursor`, `latest` and `caughtUp` (`ADR-0009:142-148`; `contracts/src/lane-events.ts:88-93`).

So, plainly: **there is no lane cursor on the stream, and this plan does not invent one.** The
server's lane poll watermark is `recorded_at`, internal to the stream, never sent to the client. On
reconnect the client re-reads the surface with `loadMissionControl`, whose replay step is the
existing logic in `control-plane.ts:247-265`: `after=0`, and if that page is not caught up,
`after=latest-1`. The row's own `lastEvent` is the dedupe baseline, not the read cursor. The read is
awaited before the new body is read, so no frame is lost to a snapshot replacement.

- **No gap:** the replay is authoritative and includes anything the socket missed. The stream starts
  its lane watermark five seconds before attach, which covers the open→connect race; the client's
  dedupe makes the overlap harmless.
- **No replay storm:** one bounded read per visible lane per reconnect, `after` is exclusive, and a
  reconnect happens only after a successful new connection. The stream does not re-read on every
  frame.

### 2.5 What it feeds

The wire has no incremental seam today: `missionControlFromWire` assembles a whole snapshot from
route bodies (`mission-control-wire.ts:612-661`), and `deriveMissionControl` is pure over that
snapshot (`mission-control.ts:888`). The smallest seam is one pure function in the wire:

```ts
export const applyLaneChange = (
  snapshot: MissionControlSnapshot,
  change: MissionControlLaneChange,
): MissionControlSnapshot
```

It finds the lane by `laneId`, drops a non-increasing `laneSequence`, and returns a new snapshot
with that lane's `agentState`, `agentStatus` and `lastEvent` replaced. `lastEvent` is the same
four-field projection `lastLaneEvent` already produces (`mission-control-wire.ts:265-278`); extract
that projection into `projectLaneEvent` so there is one mapping, not two.

The call chain is exactly:

```
frame -> startLaneStream onFrame -> loaded = applyLaneChange(loaded, change)
      -> paintMissionControl() -> deriveMissionControl(snapshot) -> laneRows(snapshot)
```

`laneRows` is `mission-control.ts:761`; it reads `lane.lastEvent` and `lane.agentState` and builds
the description and tooltip (`:794-809`). The row moves because the snapshot changed, not because a
read happened. `coordinationState` is never touched: the stream does not carry it, and an agent
event must not imply a coordination decision (ADR-0009 §4).

### 2.6 The two reads it replaces

`nextsteps.md:429-433` names them as "the run's own first-accepted-event read and its own settle
read". The call sites are:

1. **`apps/desktop-extension/src/shell/activate.ts:930-932`** — `onFirstPost: () => { void
   loadMissionControl(); }`, passed into `runLane`. The run calls it once after the first accepted
   event (`lane-run.ts:227-231`).
2. **`apps/desktop-extension/src/shell/activate.ts:958-960`** — the success branch of
   `result.posted.then(() => { void loadMissionControl(); }, …)`, which paints the settle.

On the live path both disappear: `runLane` is called with `onFirstPost: undefined`, and the settle
handler becomes `void result.posted.catch(…)` with the failure warning but no success read. The
failure branch's recovery read becomes conditional on the degraded flag, because when the stream is
live the events that landed are already painted.

What stays: the `onFirstPost` field in `lane-run.ts:127-137` and its call at `:227-231`. It is the
degrade path, and a server with no secret has no stream. Deleting it would either lose the
first-event update on that deployment or force a timer, which is the poll this plan exists to
remove. The run performs zero reads of its own when the stream is live; the only reads are the ones
the surface already does when it is opened, plus one per successful reconnect.

### 2.7 The gate

No person is available to watch a screen, so the gate is a fake SSE server feeding the real client
and the real wire:

- A `node:http` server on `127.0.0.1:0` serves `POST /v1/realtime/ticket` and
  `GET /v1/workspaces/:id/events`. It writes real SSE bytes, holds a response open, can write half a
  frame, can end the connection, and can answer `501`.
- The test builds a snapshot with one lane through `missionControlFromWire`, starts
  `startLaneStream` with the real `createApiClient`, and after each frame asserts the lane row's
  `description`, `tooltip`, `ending` and the presentation's `nextAction.id`.
- It covers: a normal frame sequence; a duplicate frame; a partial frame; a reconnect with a fresh
  ticket; `event: revoked`; a server that sends nothing after `ready`; and a `501` ticket route that
  degrades to the two reads.
- It runs on Windows with no Unix socket and no database.

The specific proof for the dedupe rule is §2.3. The specific proof for "the row moves on the event"
is: after the `session_finished(completed)` frame, the row's `ending` is `"completed"` and the next
action is `lane-completed`, with no call to `loadMissionControl`.

What this gate cannot prove is §6.

---

## 3. File structure

| File | Responsibility |
|---|---|
| `apps/desktop-extension/src/session/lane-stream.ts` (new) | The one client loop: mint, connect, parse, dedupe callback, reconnect, watchdog, close. ~150 lines with comments; the loop and parser are the whole file. |
| `apps/desktop-extension/test/lane-stream.test.ts` (new) | The parser unit tests and the fake-SSE gate. |
| `apps/desktop-extension/src/session/api-client.ts` (modify) | `mintRealtimeTicket`, `openEventStream`, the `unsupported` kind, and the shared origin check. |
| `apps/desktop-extension/src/session/mission-control-wire.ts` (modify) | `MissionControlLaneChange`, `projectLaneEvent`, `applyLaneChange`. |
| `apps/desktop-extension/src/shell/activate.ts` (modify) | Start/stop the stream with the account; apply frames to `loaded`; make the two reads conditional. |
| `apps/api/src/ports.ts` (modify) | `LaneEventChange` and `LaneEventPort.changedAfter`. |
| `apps/api/src/adapters/postgres-lane-events.ts` (modify) | The `changedAfter` query. |
| `apps/api/src/adapters/memory-lane-events.ts` (modify) | The memory implementation for tests. |
| `apps/api/src/realtime-stream.ts` (modify) | `laneTail` option, `event: ready`, `event: lane`, the internal watermark, no `id:` on lane frames. |
| `apps/api/src/server.ts` (modify) | Pass `laneTail`; accept `Authorization: Bearer <ticket>` on the SSE route. |
| `apps/api/test/realtime-stream.test.ts` (modify) | The lane frame, the header ticket, and `ready.lanes`. |

**Do not create** a second SSE parser, a second event mapper, a transport interface with one
implementation, or a generic reconnect wrapper. `AGENTS.md` §5.1: two implementations of one rule is
how this repository's worst drift started.

---

## 4. Tasks

### Task 1: The client's ticket, and `unsupported` as a kind

**Files:**
- Modify: `apps/desktop-extension/src/session/api-client.ts`
- Test: `apps/desktop-extension/test/api-client.test.ts`

**Interfaces:** `mintRealtimeTicket(accessToken: string): Promise<ApiResult<ApiRealtimeTicket>>`;
`ApiFailureKind` gains `"unsupported"`; `kindOfStatus(501)` returns it.

**Why:** the route exists and is tested (`server.ts:3287-3342`), but the client cannot call it and
cannot tell its `501` from a malformed body (`api-client.ts:496-504`). The degrade depends on that
distinction.

- [ ] **Step 1: Add the kind and the status mapping**

```ts
export type ApiFailureKind =
  | "unauthorized" | "forbidden" | "not_found" | "rate_limited"
  | "invalid" | "unavailable" | "malformed" | "unsupported";

const MESSAGE: Readonly<Record<ApiFailureKind, string>> = {
  // …
  unsupported: "this server does not support that feature",
};

const kindOfStatus = (status: number): ApiFailureKind | undefined => {
  // …
  if (status === 501) return "unsupported";
  // …
};
```

`agent-start.ts:86-97` has a `default`, so the new kind does not break its switch.

- [ ] **Step 2: Add the method and its parser**

```ts
export type ApiRealtimeTicket = {
  readonly ticket: string;
  readonly expiresAt: string;
};

readonly mintRealtimeTicket: (accessToken: string) => Promise<ApiResult<ApiRealtimeTicket>>;
```

The implementation is `requestParsed({ method: "POST", path: "/v1/realtime/ticket", accessToken },
parseMintedTicket)`. No body. `parseMintedTicket` reads both strings, rejects a non-date
`expiresAt`, and reads nothing else.

- [ ] **Step 3: Write the tests**

```ts
test("the ticket route is called with the token in the header and nothing in the URL", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: { ticket: "t", expiresAt: "2026-01-01T00:02:00.000Z" },
  }));
  const client = createApiClient({ baseUrl });
  const result = await client.mintRealtimeTicket("access");
  assert.equal(result.ok, true);
  assert.equal(requests[0]?.headers.authorization, "Bearer access");
  assert.equal(requests[0]?.url.includes("access"), false);
});

test("a 501 ticket route is unsupported, not malformed", async (t) => {
  const { baseUrl } = await serve(t, () => ({ status: 501, body: { code: "unsupported" } }));
  const result = await createApiClient({ baseUrl }).mintRealtimeTicket("access");
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.failure.kind, "unsupported");
});
```

- [ ] **Step 4: Run**

```bash
node --test apps/desktop-extension/test/api-client.test.ts
```

**Done when:** the two new tests pass and every existing `api-client` test still passes.

---

### Task 2: The server's missing frame

**Files:**
- Modify: `apps/api/src/ports.ts`
- Modify: `apps/api/src/adapters/postgres-lane-events.ts`
- Modify: `apps/api/src/adapters/memory-lane-events.ts`
- Modify: `apps/api/src/realtime-stream.ts`
- Modify: `apps/api/src/server.ts`
- Test: `apps/api/test/realtime-stream.test.ts`

**Interfaces:**

```ts
export type LaneEventChange = {
  readonly laneId: LaneId;
  readonly agentStatus: LaneAgentStatus;
  readonly event: LaneEventRecord;
};

// on LaneEventPort
readonly changedAfter: (input: {
  readonly workspaceId: WorkspaceId;
  readonly after: string;   // ISO recorded_at, exclusive
  readonly limit: number;
}) => Promise<readonly LaneEventChange[]>;
```

**Why:** §1.2. Without this, the client has nothing to consume. This is the "future push transport
may notify that a lane cursor advanced" ADR-0009 §5 already permits; the durable lane cursor stays
in the payload and the stream's own cursor stays the activity cursor.

- [ ] **Step 1: The port method**

Add `changedAfter` to `LaneEventPort` (`ports.ts:1307-1315`) with the type above. It returns the
latest stored rows for the workspace whose `recorded_at` is greater than `after`, in ascending
`recorded_at` order. It is a notification read, not a replay: the client still uses `replay` for
the durable catch-up.

- [ ] **Step 2: The Postgres implementation**

```sql
select e.lane_id, l.agent_status, e.event_id, e.run_id, e.run_sequence, e.lane_sequence,
       e.type, e.agent_state, e.detail, e.changed_paths, e.occurred_at, e.recorded_at
  from lane_events e
  join lanes l on l.id = e.lane_id and l.workspace_id = e.workspace_id
 where e.workspace_id = $1 and e.recorded_at > $2
 order by e.recorded_at asc, e.lane_id asc, e.lane_sequence asc
 limit $3
```

Wrap it in `inWorkspace` like `replay` (`postgres-lane-events.ts:175-193`). Reuse `toRecord` for
the event; map `agent_status` to `LaneAgentStatus`. No RLS bypass: the existing transaction-local
context is the scope.

- [ ] **Step 3: The memory implementation**

Mirror the same filter and order over the in-memory array, so the route tests do not need Postgres.

- [ ] **Step 4: The stream's lane poll**

Add to `RealtimeStreamOptions`:

```ts
readonly laneTail?: Pick<LaneEventPort, "changedAfter">;
```

and a `const LANE_OVERLAP_MS = 5000;`. In `attach`:

```ts
let laneWatermark = new Date(Date.now() - LANE_OVERLAP_MS).toISOString();
let lanePolling = false;

const pollLanes = async (): Promise<void> => {
  if (closed || lanePolling || laneTail === undefined) return;
  lanePolling = true;
  try {
    const changes = await laneTail.changedAfter({
      workspaceId,
      after: laneWatermark,
      limit: BATCH,
    });
    for (const change of changes) {
      if (closed) return;
      write(`event: lane\ndata: ${JSON.stringify(change)}\n\n`);
      laneWatermark = change.event.recordedAt;
    }
    if (changes.length === BATCH) {
      // A full batch may have ended inside a tie on recorded_at. Step back one
      // millisecond so the next poll re-reads the tie; the client dedupes.
      laneWatermark = new Date(Date.parse(laneWatermark) - 1).toISOString();
    }
  } finally {
    lanePolling = false;
  }
};
```

Start it on the same `pollMs` timer as the activity poll, and clear it in `stop()`
(`realtime-stream.ts:137-142`). Write the capability frame before any event:

```ts
write(`event: ready\ndata: ${JSON.stringify({ lanes: laneTail !== undefined })}\n\n`);
```

Do **not** add `id:` to a lane frame. Do not write a lane frame for an event the client has not
asked about; the frame carries `laneId`, so the client ignores a lane it does not show.

- [ ] **Step 5: Pass the port, and accept the ticket in a header**

In `server.ts`'s `createRealtimeStream` call (`:2308-2318`), add:

```ts
...(options.laneEventPorts === undefined
  ? {}
  : { laneTail: options.laneEventPorts.laneEvents }),
```

In the SSE case (`:4326-4330`), prefer the header:

```ts
const authorization = request.headers.authorization;
const headerTicket =
  typeof authorization === "string" && authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : undefined;
const ticket = headerTicket ?? query.get("ticket");
```

The header wins; a bad header is `401`, not a fallback to the query. The query path stays for
`EventSource` clients and for the existing tests. Update the comment at `:4312-4315`: the header is
this client's path; the query is the browser's.

- [ ] **Step 6: Tests**

In `realtime-stream.test.ts`:

```ts
test("a lane event appended while connected becomes a lane frame", async (t) => {
  const api = await startApi(t, { withLaneEvents: true });
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);
  const stream = await openStream(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/events`, {
    authorization: `Bearer ${ticket}`,
  });
  await waitFor(stream, (frames) => frames.includes("retry: 15"), "the stream is open");
  await api.seedLaneEvent(1);
  await waitFor(stream, (frames) => frames.some((f) => f.includes("event: lane")), "the lane frame");
  const frame = stream.frames.find((f) => f.includes("event: lane"));
  assert.match(frame ?? "", /"laneSequence":1/);
  assert.equal(frame?.includes("id:"), false);
});
```

`startApi` gains a `withLaneEvents` option, a memory lane-event port in `laneEventPorts`, and a
`seedLaneEvent` helper that appends one valid envelope through the port; `lane-event-routes.test.ts`
already builds that envelope.

Add: the header ticket opens the stream and the URL has no `ticket=`; the query ticket still works;
`ready.lanes` is `false` when the server has no `laneEventPorts`; a removed member still closes.

- [ ] **Step 7: Run**

```bash
node --test apps/api/test/realtime-stream.test.ts
```

**Done when:** the lane frame arrives with no `id:`, the header ticket works, the existing query
tests pass, and the removal test still closes the socket.

---

### Task 3: The SSE client, in one file

**Files:**
- Create: `apps/desktop-extension/src/session/lane-stream.ts`
- Test: `apps/desktop-extension/test/lane-stream.test.ts`

**Interfaces:**

```ts
export type LaneStreamStatus = "unsupported" | "revoked" | "stopped";

export const startLaneStream: (input: {
  readonly client: Pick<ApiClient, "mintRealtimeTicket" | "openEventStream">;
  readonly mint: () => Promise<ApiResult<ApiRealtimeTicket>>;
  readonly workspaceId: string;
  readonly onFrame: (change: MissionControlLaneChange) => void;
  readonly onReady: (lanes: boolean) => void;
  readonly onReconnect: () => Promise<void>;
  readonly onRevoked: () => void;
  readonly signal?: AbortSignal;
  readonly retryMs?: number;
  readonly idleMs?: number;
}) => { readonly close: () => void; readonly done: Promise<LaneStreamStatus> };
```

**Why:** no client exists. `EventSource` does not exist in Node; `fetch` does. The whole client is
the loop plus a parser; a wrapper type would be a second place to get the reconnect wrong.

- [ ] **Step 1: The parser (pure)**

`parseFrame(raw)` reads `event`, `id`, `data`, `retry`, ignores `:` comments, and returns
`undefined` for a comment-only frame. `parseFrames(buffer)` splits on `\n\n`, returns the complete
frames and the tail. Test it with: a split `data:` line across two chunks; a comment; a `retry:`
line; two frames in one chunk; a frame with no trailing blank line.

- [ ] **Step 2: `pump` (one connection)**

Read the body, decode with `{ stream: true }`, buffer, parse, and dispatch:

- `retry:` → set the loop's delay (clamp to `[100, 30_000]`).
- `event: ready` → parse `{ lanes: boolean }` and call `onReady`.
- `event: activity` → remember `id` as `lastEventId`; do not paint it.
- `event: lane` → validate with `laneEventRecordSchema` plus `laneId`/`agentStatus`, call `onFrame`.
- `event: revoked` → call `onRevoked`, return `"revoked"`.
- malformed `data` → drop the frame; keep reading.

Arm a per-connection `AbortController` and an idle timer (`idleMs`, default 31_000) that aborts it;
reset the timer on every chunk. The outer `signal` aborts the connection too. `pump` returns
`"ended" | "revoked" | "aborted"`.

- [ ] **Step 3: `startLaneStream` (the loop)**

```ts
let retried401 = false;
while (!controller.signal.aborted) {
  const minted = await input.mint();
  if (!minted.ok) {
    if (minted.failure.kind === "unsupported") return "unsupported";
    if (minted.failure.kind === "forbidden") { input.onRevoked(); return "revoked"; }
    if (minted.failure.kind === "unauthorized") return "stopped";
    await wait(delay, controller.signal); continue;
  }
  const connection = new AbortController();
  const opened = await input.client.openEventStream({
    ticket: minted.value.ticket,
    workspaceId,
    lastEventId,
    signal: connection.signal,
  });
  if (!opened.ok) {
    if (opened.failure.kind === "unsupported") return "unsupported";
    if (opened.failure.kind === "forbidden") { input.onRevoked(); return "revoked"; }
    if (opened.failure.kind === "unauthorized") {
      if (retried401) return "stopped";
      retried401 = true;
    }
    await wait(delay, controller.signal); continue;
  }
  retried401 = false;
  if (connected) await input.onReconnect();   // the read finishes BEFORE the body is read
  connected = true;
  const outcome = await pump(opened.value, { /* callbacks; connection.signal */ });
  if (outcome === "revoked") return "revoked";
  if (outcome === "aborted") return "stopped";
  await wait(delay, controller.signal);
}
return "stopped";
```

`wait(ms, signal)` resolves on the timer or on abort; no unhandled rejection. `close()` aborts the
outer controller and removes the outer listener. `done` never rejects.

- [ ] **Step 4: `openEventStream` on the client**

```ts
readonly openEventStream: (input: {
  readonly ticket: string;
  readonly workspaceId: string;
  readonly lastEventId?: string;
  readonly signal: AbortSignal;
}) => Promise<ApiResult<Response>>;
```

Resolve `/v1/workspaces/${encodeURIComponent(workspaceId)}/events` against `base`; refuse a
different origin **before** the header is built (`api-client.ts:552-556`). Headers:
`accept: text/event-stream`, `authorization: Bearer ${ticket}`, optional `last-event-id`. No
`AbortSignal.timeout`. Read the status only: `401` → `unauthorized`, `403` → `forbidden`, `501` →
`unsupported`, other non-2xx → `unavailable`, missing body → `unavailable`. The ticket never enters
the URL.

- [ ] **Step 5: Tests**

The parser tests are pure. The loop is covered by the gate (Task 6). Add one unit test: a fake
client whose `mintRealtimeTicket` returns `unsupported` — `done` resolves `"unsupported"`,
`openEventStream` was never called, and `onReady` was never called.

- [ ] **Step 6: Run**

```bash
node --test apps/desktop-extension/test/lane-stream.test.ts
```

**Done when:** the parser tests pass, the `unsupported` test passes, and no test opens a socket.

---

### Task 4: The incremental seam in the wire

**Files:**
- Modify: `apps/desktop-extension/src/session/mission-control-wire.ts`
- Test: `apps/desktop-extension/test/mission-control.test.ts` (or a new
  `mission-control-wire.test.ts`)

**Interfaces:**

```ts
export type MissionControlLaneChange = {
  readonly laneId: LaneId;
  readonly agentStatus: MissionControlAgentStatus;
  readonly event: LaneEventRecord;
};

export const applyLaneChange: (
  snapshot: MissionControlSnapshot,
  change: MissionControlLaneChange,
) => MissionControlSnapshot;
```

**Why:** `missionControlFromWire` builds a whole snapshot; there is no function that takes one lane
event and moves one row. Without it, the frame has nowhere to land.

- [ ] **Step 1: Extract the projection**

`lastLaneEvent` (`:265-278`) currently maps the last record to `{ type, agentState, occurredAt,
laneSequence }`. Extract that map as `projectLaneEvent(record): MissionControlLaneEvent` and call it
from both `lastLaneEvent` and `applyLaneChange`. One mapping.

- [ ] **Step 2: `applyLaneChange`**

```ts
export const applyLaneChange = (snapshot, change) => {
  const lane = snapshot.lanes.find((candidate) => candidate.laneId === change.laneId);
  if (lane === undefined) return snapshot;
  if (change.event.laneSequence <= (lane.lastEvent?.laneSequence ?? 0)) return snapshot;
  return {
    ...snapshot,
    lanes: snapshot.lanes.map((candidate) =>
      candidate.laneId !== change.laneId ? candidate : {
        ...candidate,
        agentState: change.event.agentState,
        agentStatus: change.agentStatus,
        lastEvent: projectLaneEvent(change.event),
      },
    ),
  };
};
```

`coordinationState` and `at` are unchanged. A lane not in the snapshot is ignored: a frame about a
lane this surface does not show cannot move a row.

- [ ] **Step 3: Tests**

```ts
test("a lane frame moves the row, and a repeated sequence does not", () => {
  const snapshot = missionControlFromWire({ /* one idle lane */ });
  assert.equal(snapshot.ok, true);
  const once = applyLaneChange(snapshot.snapshot, RUNNING_AT_1);
  const twice = applyLaneChange(once, RUNNING_AT_1);
  assert.equal(twice, once); // the dedupe returns the same object
  const settled = applyLaneChange(once, COMPLETED_AT_2);
  const row = deriveMissionControl(settled).sections.find((s) => s.id === "lanes")?.rows[0];
  assert.match(row?.description ?? "", /Last event: #2 session_finished · completed/);
  assert.equal(row?.ending, "completed");
  assert.equal(deriveMissionControl(settled).nextAction.id, "lane-completed");
});
```

- [ ] **Step 4: Run**

```bash
node --test apps/desktop-extension/test/mission-control.test.ts
```

**Done when:** the row's description, tooltip, `ending` and next action all change from the frame,
and a repeated sequence returns the same snapshot object.

---

### Task 5: The composition, and the two reads

**Files:**
- Modify: `apps/desktop-extension/src/shell/activate.ts`
- Modify (comment only): `apps/desktop-extension/src/session/lane-run.ts:127-137`
- Test: `apps/desktop-extension/test/activate.test.ts`

**Interfaces:** none new outside the file. The state is `laneStream`, `streamDegraded` and
`streamUnsupported`.

**Why:** the client and the wire exist after Tasks 3-4; nothing starts the stream, and the two reads
are still unconditional.

- [ ] **Step 1: Start and stop with the account**

```ts
let laneStream: { close: () => void } | undefined;
let streamDegraded = true;
let streamUnsupported = false;
```

Define `stopLaneStream` first, then start after a successful load (`activate.ts:433-434`), once:

```ts
const stopLaneStream = (): void => {
  laneStream?.close();
  laneStream = undefined;
};

const openLaneStream = (): void => {
  const state = accountState;
  if (
    laneStream !== undefined ||
    streamUnsupported ||
    account === undefined ||
    options.account === undefined ||
    state?.status !== "signed-in" ||
    state.workspaceId === null
  ) {
    return;
  }
  const workspaceId = state.workspaceId;
  // The account's refresh discipline owns the token (account.ts:79-89); the
  // stream never holds one, and a session that moved workspace is not this stream.
  const started = startLaneStream({
    client: options.account.client,
    mint: async () => {
      const session = await account.currentSession();
      if (session === undefined || session.workspaceId !== workspaceId) {
        return {
          ok: false,
          failure: { kind: "unauthorized", message: "the server refused the credential" },
        };
      }
      return options.account.client.mintRealtimeTicket(session.accessToken);
    },
    workspaceId,
    onFrame: (change) => {
      if (loaded === undefined) return;
      loaded = applyLaneChange(loaded, change);
      paintMissionControl();
    },
    onReady: (lanes) => { streamDegraded = !lanes; },
    onReconnect: () => loadMissionControl(),
    onRevoked: () => {
      loaded = loaded === undefined ? loaded : { ...loaded, access: "revoked" };
      paintMissionControl();
      stopLaneStream();
    },
  });
  laneStream = started;
  void started.done.then((status) => {
    if (status === "unsupported") { streamUnsupported = true; streamDegraded = true; }
    if (laneStream === started) laneStream = undefined;
  });
};
```

`startLaneStream` creates its own `AbortController`; `close()` aborts it. The optional `signal`
input is for a caller that wants to tie it to a larger lifetime; `activate` uses `close()`.

Call `stopLaneStream()` at the top of `applyAccount` (before `loaded = undefined`) and in `dispose`.
Reset `streamUnsupported` in `applyAccount`: a new credential deserves a new attempt. A workspace
change is an account transition, which stops the stream, so a stale workspace id cannot outlive it.
Call `openLaneStream()` once after `loaded = result.snapshot` (`activate.ts:433-434`); the guard in
the function makes a second open a no-op. Define `openLaneStream` before `loadMissionControl` is
first invoked (beside it is fine): it is a `const`, and the call inside `loadMissionControl` is not
hoisted.

- [ ] **Step 2: Delete the two reads from the live path**

> **Superseded — implemented differently, and the implementation is right.** Both fragments below
> choose `streamDegraded` at *composition* time, and at that moment the stream has not connected:
> `onFirstPost: streamDegraded ? … : undefined` is evaluated when `runLane` is called, so it is always
> `true` and the read always runs. Deleting the settle branch instead broke an existing test
> (`readsAfterThePost === 2`), and that test was right — without the settle read a deployment with no
> realtime secret freezes on "running" forever.
>
> What shipped gates each read **at fire time** on `streamDegraded`, which starts `true` and is cleared
> by the `ready` frame reporting `lanes: true`. A `501` leaves it degraded and the reads behave exactly
> as before. See `progress.md` §6.45. The fragments are kept below only as a record of what was wrong.

`onFirstPost`:

```ts
onFirstPost: streamDegraded ? () => { void loadMissionControl(); } : undefined,
```

The settle:

```ts
void result.posted.catch(() => {
  if (disposed) return;
  host.showWarning(EVENTS_UNREPORTED_MESSAGE);
  if (streamDegraded) void loadMissionControl();
});
```

The success branch is gone. `onFirstPost` remains the degrade; add one sentence to its doc comment
in `lane-run.ts` saying so.

- [ ] **Step 3: Tests**

In `activate.test.ts`, with a fake client whose stream answers `ready { lanes: true }`:

- start a lane, feed a `session_started` frame through the fake stream, assert the row says
  `running` **without** a second `load` (the fake account counts `load`);
- feed `session_finished(completed)`, assert `ending` and the next action, still one `load`;
- with a `501` ticket route, assert the first post and the settle each call `load` (the degrade).

- [ ] **Step 4: Run**

```bash
node --test apps/desktop-extension/test/activate.test.ts
```

**Done when:** the live path performs one load (the open) and no run-triggered reads; the 501 path
performs the two reads.

---

### Task 6: The gate

**Files:**
- Modify: `apps/desktop-extension/test/lane-stream.test.ts`
- Create: `docs/evidence/2026-10-30-cp7-realtime-stream.md` (the bundle, when the gate is run)

**Why:** no person is available to watch a screen. The gate must move the row from bytes.

- [ ] **Step 1: The fake server**

```ts
const server = createServer((request, response) => {
  if (request.method === "POST" && request.url === "/v1/realtime/ticket") {
    tickets += 1;
    return json(response, 200, { ticket: "t", expiresAt: "2026-01-01T00:02:00.000Z" });
  }
  if (request.method === "GET" && request.url === `/v1/workspaces/${WORKSPACE}/events`) {
    assert.equal(request.headers.authorization, "Bearer t");
    assert.equal(request.url.includes("ticket="), false);
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    });
    response.write("retry: 20\n\n");
    response.write(`event: ready\ndata: {"lanes":true}\n\n`);
    connections.push(response);
    return;
  }
  response.writeHead(404).end();
});
```

`writeFrame(response, frame)` writes a full frame or half of one; `endConnection(response)` ends it.
The test waits for `connections.length`, `paints.length` or `applies` — never a fixed sleep.

- [ ] **Step 2: The snapshot and the assertions**

Build the lane body and call `missionControlFromWire`. Start `startLaneStream` with the real
`createApiClient` pointed at the fake server and the real `applyLaneChange` /
`deriveMissionControl`. After each frame, read the lanes section's first row:

| Frame | Assert |
|---|---|
| `session_started`, `running`, `working`, #1 | description contains `Last event: #1 session_started · running`; label contains `working` |
| `approval_waiting`, `waiting-approval`, `waiting`, #2 | description contains `#2`; label contains `waiting` |
| `session_finished`, `completed`, `idle`, #3 | `ending === "completed"`; `nextAction.id === "lane-completed"`; apply count 3 |

- [ ] **Step 3: The failure cases**

- **Duplicate:** write frame #2 again; assert `applies` is still 2 and the snapshot is the same
  object.
- **Partial:** write `event: lane\ndata: {"laneId":"…","agentStatus":"working","event":{` and
  wait; assert `applies` is unchanged; write the rest; assert it applies once.
- **Reconnect:** end the connection after #1; wait for the second connection; assert `tickets >= 2`,
  `onReconnect` ran once, and re-sending #1 leaves `applies === 1`.
- **Revoked:** write `event: revoked` and end; assert `onRevoked` ran once, `done` is `"revoked"`,
  and `tickets` did not increase again.
- **Never sends:** write only the headers and `ready`, inject `idleMs: 30`; assert a second
  connection appears (the watchdog aborted the first).
- **501 degrade:** a server whose ticket route answers `501`; assert `done` is `"unsupported"`, no
  GET happened, and `onReady` was not called.

- [ ] **Step 4: Run and record**

```bash
node --test apps/desktop-extension/test/lane-stream.test.ts
node --test apps/desktop-extension/test/activate.test.ts
node --test apps/api/test/realtime-stream.test.ts
```

Record each count with `Windows 11`, Node version, and `DATABASE_URL` unset.

**Done when:** every case passes on Windows with no Unix socket and no database, and the evidence
bundle names what was run and what was not.

---

## 5. Order and dependencies

```
Task 1 (ticket)  ─┐
Task 2 (server)  ─┼─> Task 3 (client) ─> Task 5 (composition) ─> Task 6 (gate)
Task 4 (wire)    ─┘
```

- Task 2 and Task 4 share no files and can run in parallel with Task 1.
- Task 3 needs Task 1's `mintRealtimeTicket` and `openEventStream`; it does not need Task 2 to be
  written, only to be run by the gate.
- Task 5 needs Task 3 and Task 4.
- Task 6 needs all of them.
- The server change is a prerequisite for the gate, not for the parser. If the server change is
  rejected, stop: the client cannot move a lane row from activity frames, and shipping it would be a
  connection that proves nothing.

---

## 6. What the gate cannot prove

- **A real server.** The fake writes frames the test chose; it does not prove the Postgres
  `changedAfter` query, the `recorded_at` tie behaviour, or that a real append and a real poll line
  up. That needs the live adapter test, which needs `DATABASE_URL`.
- **A real proxy.** The fake does not buffer, compress, or idle-close. The `no-transform` header and
  the 15 s heartbeat are the mitigations; only a deployment can prove them.
- **A real ticket lifetime.** The fake accepts any ticket. The two-minute expiry and the re-mint on
  reconnect are proven by the client's unit logic, not by a clock.
- **A real display.** The gate calls `deriveMissionControl` and reads the row object. It does not
  prove that `host.setMissionControl` paints it, that the row is visible, or that a person would
  understand it. That remains E.3.
- **Real latency.** The fake's frames arrive in microseconds. A real event's `occurredAt` to row
  latency, and the reconnect catch-up under a slow network, are unmeasured.
- **That the two reads are gone in production.** The gate proves the code path does not call
  `loadMissionControl`; it does not prove a future edit will not re-add one. The `activate` test
  pins the call count, which is the closest a test gets.
- **A real membership removal.** The server's recheck and close are already tested
  (`realtime-stream.test.ts:298-335`); the client's `revoked` handling is tested against a frame,
  not against a live removal.

---

## 7. Explicit non-goals

- **Multiplexing lane events into the activity log.** Rejected by ADR-0009 §1; a second durable
  record for one provider fact is a second history.
- **A second SSE route per lane.** One stream per workspace is enough; the frame carries `laneId`.
- **A lane cursor in `Last-Event-ID`.** It would collide with the activity cursor and skip events.
- **A generic reconnect/backoff/transport abstraction.** The loop is the abstraction.
- **Incremental activity, comments, presence or plan rows.** This slice moves the lane row; the
  other sections still refresh on a read.
- **A UI indicator for the stream's health.** The surface's `connection` describes the control
  plane, not this channel. A stream drop is silent until it recovers; a revocation is not.
- **A new dependency.** `fetch`, `ReadableStream`, `TextDecoder` and `AbortController` are Node 22
  built-ins.
- **A change to the ticket's claims or lifetime.** Two minutes, no role, device-bound, membership
  re-read at mint and at subscribe.

---

## 8. Degrade and rollback

The feature has three independent off-switches, and each leaves the product working:

1. **No `CODEHAVEN_REALTIME_SECRET`** → the ticket route answers `501`; `startLaneStream` returns
   `"unsupported"`; `activate` keeps `onFirstPost` and the settle read. This is today's behaviour.
2. **A secret but no migration 0015 / no `laneEventPorts`** → the ticket route mints, the stream
   opens, `ready.lanes` is `false`; the client keeps the two reads and ignores the absent lane
   frames.
3. **The stream drops** → the client reconnects with backoff and re-reads the surface. The surface
   keeps the last confirmed snapshot; `connection` is unchanged.

Rollback is deleting the `openLaneStream` call in `activate.ts` and restoring the unconditional
`onFirstPost` and settle read. The server's lane frames are additive; an old client ignores an
unknown `event:` name and keeps working. A new client against an old server gets a `401` on connect,
because the old route reads the ticket only from the query; it retries once, stops, and keeps the
two reads. It does not fall back to a URL credential.

The one thing that must not be rolled back silently: the ticket-in-the-header path. If the server
change is reverted, the client has no way to connect without putting a credential in a URL, and the
honest state is "no stream, keep the two reads", not a query fallback.

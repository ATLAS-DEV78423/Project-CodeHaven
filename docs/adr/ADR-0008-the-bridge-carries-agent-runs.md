# ADR-0008: the bridge carries agent runs, and their events are polled with a cursor

- **Status:** Accepted
- **Date:** 2026-10-26
- **Deciders:** not recorded
- **Amends:** lane L2 of `docs/superpowers/plans/2026-10-26-the-loop-programme.md`; resolves the
  transport question left open by CP5.5 in
  `docs/superpowers/plans/2026-10-25-forward-roadmap.md` §3

## Context

`AgentAdapter` has been frozen since CP5.4 (`packages/agent-core/src/adapter.ts`, lines 131–149). Its
last method is the problem:

```ts
events(run: AgentRun): AsyncIterable<AgentEvent>;
```

A provider's run is a stream. Every other method is a question with an answer. Nothing in this
repository can carry the stream today, and the reason is structural rather than an omission:

- **The bridge protocol is a closed request/response union.** `bridgeCommandSchema` is
  `z.enum(["handshake", "workspace.list", "process.launch", "process.stop", "git.status",
  "git.identity"])` and `BRIDGE_PROTOCOL_VERSION` is `1`. There is no command that starts an agent and
  no frame that is not an answer.
- **The response schema has no unsolicited variant.** `bridgeResponseSchema` requires an `id` that
  matches a request, and an `ok`/`error` verdict. A frame arriving with an unknown `id` is refused as
  "a frame that does not match the contract", not dispatched.
- **The client is built around that shape.** `apps/desktop-extension/src/bridge-client/client.ts`
  keeps a `pending: Map<string, PendingRequest>` and settles an entry by looking up the response's id
  (lines 171, 201–205). There is no code path that hands an unsolicited frame to a consumer.
- **The process registry cannot host a conversation.** `ProcessRegistry.launch` spawns with
  `stdio: ["ignore", "pipe", "pipe"]` and immediately calls `.resume()` on both output streams to
  drain and discard them (`apps/local-agent-bridge/src/process-registry.ts`, lines 77–80). That is
  correct for a one-shot command whose output nobody reads. It is fatal for an ACP peer, which needs a
  duplex pipe on **stdin** and reads its answers from **stdout**.

The bridge is also the only process permitted to launch anything: AGENTS.md §5.3 makes it the
monopoly holder for executable, argv, cwd and the closed environment allowlist. So the adapter cannot
be moved to the extension to escape the protocol — that would hand process launch to the editor and
delete CP5.4's hardening.

Three ways exist to carry the stream:

1. **Add push frames to the protocol.** A `notification` variant beside `response`, and a client
   dispatcher that routes unknown ids to subscribers. Honest streaming, lowest latency, and it
   rewrites the client's framing model — the one piece of this system with the most test coverage
   (25 bridge-server tests, 11 client tests) and the least room for a quiet regression.
2. **Poll with a cursor.** One new command, `agent.poll { runId, afterSequence }`, returning the
   events after a position. Reuses the existing frame shape, the existing client, the existing
   refusal codes, and the existing 64 KiB cap unchanged.
3. **Run the agent outside the bridge.** Rejected without argument: it moves process launch into the
   extension, which §5.3 forbids.

## Decision

**The adapter is hosted in the bridge, and its events are read by polling a cursor.**

- The bridge gains five commands — `agent.detect`, `agent.start`, `agent.poll`, `agent.send`,
  `agent.stop` — and `BRIDGE_PROTOCOL_VERSION` becomes `2`. A version bump rather than a silent
  addition: an old client must be refused at the handshake, not fail on its first `agent.*` call.
- `agent.start` takes the rendered instructions and the lane, resolves the provider, and launches it
  through `ProcessRegistry` with a new **interactive** stdio mode: stdin and stdout piped and handed to
  the adapter, stderr piped and discarded as it is today. The closed environment allowlist and cwd
  containment are unchanged — the interactive mode changes which streams are kept, not who may be
  launched or with what.
- `agent.poll { runId, afterSequence }` returns `{ events: [{ sequence, event }], finished }`. The
  `sequence` is **the run's own**, allocated by the bridge, monotonic from 1. It is not the session
  sequence of ADR-0004 and must never be confused with it: one orders a run's events for a reader, the
  other orders a session's log for replay.
- The bridge buffers a run's events in a bounded queue. A run whose queue would exceed
  `AGENT_EVENT_BUFFER_MAX` (256 events) is ended with `session_error` and the detail
  `"the event buffer overflowed"`. A consumer that stops polling loses the run rather than the
  bridge's memory.
- A run does not survive the bridge. Restarting the bridge kills every child; `agent.poll` for a run
  the bridge never had is refused `unknown_run`, which is a distinct fact from "the run finished".

## Consequences

**What this buys.** The client, its framing model, its 36 tests, the 64 KiB frame cap, and the
`refuse()` vocabulary all stay exactly as they are. The only new thing the client learns is five
command names and a result shape.

**What it costs — the latency ceiling.** Polling has a floor: the reader sees an event no sooner than
the next poll. At the interval lane L4 will use (500 ms) the ceiling is 500 ms plus one round trip on a
local socket. That is imperceptible for an agent run that takes seconds to minutes, and it is the
deliberate simplification this ADR records: **when a surface needs sub-100 ms event latency — a
streaming token view, a live approval prompt with a countdown — this decision is what has to be
reopened, and the answer is push frames, not a shorter interval.**

**What it costs — one more buffer to bound.** A push protocol applies backpressure through the socket.
Polling does not: the producer runs whether or not anyone reads. Hence the bounded queue and the
overflow rule above. An agent whose consumer disappeared is ended, not accumulated.

**What it does not decide.** Where the events go once they leave the editor (ADR-0009), what the
surface shows, and whether a run can be reattached after the *editor* disconnects — the last is
`nextsteps.md` §3.1's "disconnect recovery", and it becomes possible only because the bridge now owns
the process lifetime; it is not delivered by this decision.

## Alternatives considered

**(a) Push frames with a notification variant.** Rejected for this increment, not on principle. It is
the better long-term shape and it is what the latency ceiling above points at. It loses today because
it rewrites the one component with the densest test coverage and the least tolerance for a silent
regression, in exchange for latency nothing currently needs. The cost of being wrong here is bounded:
the poll result shape is a subset of what a push frame would carry, so the upgrade is additive.

**(b) A second socket or a separate event stream per run.** Rejected. It duplicates authentication,
workspace scoping, and the frame cap for a second channel with one consumer, and two transports to
authorize is two places to get authorization wrong.

**(c) Long-poll: `agent.poll` blocks until an event exists.** Rejected. It holds a request open
indefinitely, which the current client models as one pending entry with no timeout, and a stuck child
would look like a hung editor rather than a slow run.

**(d) Have the adapter write events straight into SQLite for the editor to read.** Rejected. It gives
a second writer of durable state and puts the bridge's local cache in the path of the product's audit
log, which ADR-0006 and the product boundary both keep out of the agent's reach.

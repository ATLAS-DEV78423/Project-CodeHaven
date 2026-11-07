import { afterEach, describe, expect, it } from "vitest";
import { renderToHtml, renderToText } from "../render.tsx";
import { IncomingChanges, IncomingChangesView, readIncomingChanges, type IncomingState } from "../../src/pages/IncomingChanges.tsx";
import {
  DecisionRefusal,
  MemoryQueue,
  ProposalRow,
  decideRow,
  settleInto,
  type QueueRows,
} from "../../src/pages/MemoryQueue.tsx";
import {
  readWorkspaceMemories,
  SessionError,
  type ActiveWorkspace,
  type MemoryRecord,
  type MemoryStatus,
} from "../../src/lib/api.ts";
import { describe as describeError } from "../../src/lib/session.ts";

/**
 * A proposal in the shape `apps/api` answers with, and the workspace that read
 * it belongs to.
 *
 * These are the wire's fields, not a page's. The statement is deliberately
 * distinctive: a row that painted something else — a fixture left in the page,
 * a sentence it made up — would fail the assertion that names it.
 */
const PROPOSAL: MemoryRecord = {
  memoryId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
  scope: "workspace_shared",
  kind: "constraint",
  statement: "Retries belong at the boundary that can see the deadline.",
  status: "proposed",
  confidence: 0.66,
  author: { actorId: "agent-1", kind: "agent", ownerUserId: "u-2" },
  sourceRefs: [],
  anchors: [{ kind: "file", path: "packages/contracts/src/snapshots.ts", contentHash: "sha256:aaaa" }],
  createdAt: "2026-11-05T09:00:00.000Z",
  updatedAt: "2026-11-05T09:00:00.000Z",
};

const ACTIVE: ActiveWorkspace = {
  workspaceId: "w-1",
  name: "acme-api",
  role: "owner",
  userId: "u-1",
};

const OTHER: MemoryRecord = {
  ...PROPOSAL,
  memoryId: "b1e5c2aa-7f3d-4e6b-8a9c-5d6e7f8a9b0c",
  statement: "Bun is not used here; the runtime is Node.",
};

const SESSION = { sessionId: "s-1", workspaceId: "w-1", goal: "review", baseCommit: "base", state: "open" as const, createdBy: "u-1", createdAt: "2026-11-06T09:00:00.000Z" };
const lane = (laneId: string, actorId: string) => ({
  laneId, sessionId: "s-1", actorId, providerId: "generic" as const,
  capabilities: { structuredEvents: true, approvals: true, cancellation: true, resume: true, hooks: true, modelSelection: true, transcriptExport: true, localOnly: true as const, memoryContext: true, structuredMemoryProposals: true },
  agentStatus: "idle" as const, coordinationState: "active" as const, joinedAt: "2026-11-06T09:00:00.000Z",
});
const SNAPSHOT = {
  snapshotId: "snap-1", workspaceId: "w-1", sessionId: "s-1", laneId: "source-lane", baseCommit: "base0000", commit: "abc12345", tree: "tree", ref: "refs/heads/source", authorId: "u-2", deviceId: "device", idempotencyKey: "key", createdAt: "2026-11-06T09:00:00.000Z", state: "published" as const, reviewedBy: "reviewer-1", appliedLaneId: null, appliedResult: null, resolvedAt: null,
};

const incomingState = (): Extract<IncomingState, { status: "loaded" }> => ({
  status: "loaded",
  page: { status: "loaded", workspace: ACTIVE, session: SESSION, lanes: [{ lane: lane("own-lane", "u-1"), events: [] }, { lane: lane("source-lane", "u-2"), events: [] }], planSteps: [] },
  rows: [{ snapshot: SNAPSHOT, sourceLaneId: "source-lane" }],
});

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { document?: unknown }).document;
});

/** Answers the api layer's fetch with the server's payload. */
const stubFetch = (body: unknown): void => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
};

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body: string | undefined;
}

/** Records every call and answers per-call, for the write flow. */
const stubFetchCalls = (
  answer: (call: Call) => { readonly status: number; readonly body?: unknown },
): Call[] => {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      body: init.body === undefined ? undefined : String(init.body),
    };
    calls.push(call);
    const result = answer(call);
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
};

/** A page with a readable CSRF cookie, so a write does not ask for one first. */
const withCsrfCookie = (): void => {
  (globalThis as { document?: unknown }).document = { cookie: "ch_csrf=test-token" };
};

describe("the two review surfaces", () => {
  it("starts in an explicit loading state without fabricated diff or conflicts", () => {
    const html = renderToHtml(<IncomingChanges />);
    expect(renderToText(<IncomingChanges />)).toMatch(/loading incoming changes/i);
    expect(html).not.toContain("contracts/index.ts");
    expect(html).not.toContain("SNAPSHOT_SCHEMA");
    expect(html).not.toContain("ui-surface");
    expect(html).not.toContain("299fbaaf");
  });

  it("renders snapshot metadata from loaded rows without invented diff or conflict text", () => {
    const html = renderToHtml(<IncomingChangesView state={incomingState()} />);
    expect(html).toContain("source-l");
    expect(html).toContain("abc12345");
    expect(html).toContain("published");
    expect(html).toContain("reviewer-1");
    expect(html).not.toMatch(/conflict side|sample diff|fake diff/i);
    expect(html).toContain("Apply and resolve happen in the editor/bridge, not the browser.");
    expect(html).not.toContain(">Apply<");
    expect(html).not.toContain(">Resolve<");
  });

  it("renders empty and refused reads plainly", () => {
    const loaded = incomingState();
    expect(renderToText(<IncomingChangesView state={{ ...loaded, rows: [] }} />)).toMatch(/nothing waiting/i);
    expect(renderToText(<IncomingChangesView state={{ status: "refused", message: "request denied" }} />)).toMatch(/refused/i);
  });

  it("enables Review only for an owner reviewing a published snapshot they did not author", () => {
    const state = incomingState();
    const buttonDisabled = (html: string) => /<button\b(?=[^>]*>Review<\/button>)[^>]*\sdisabled(?:=""|(?=\s|>))[^>]*>Review<\/button>/.test(html);
    expect(buttonDisabled(renderToHtml(<IncomingChangesView state={state} />))).toBe(false);
    expect(buttonDisabled(renderToHtml(<IncomingChangesView state={{ ...state, page: { ...state.page, workspace: { ...state.page.workspace, role: "editor" } } }} />))).toBe(true);
    expect(buttonDisabled(renderToHtml(<IncomingChangesView state={{ ...state, rows: [{ ...state.rows[0]!, snapshot: { ...state.rows[0]!.snapshot, state: "reviewed" } }] }} />))).toBe(true);
    expect(buttonDisabled(renderToHtml(<IncomingChangesView state={{ ...state, rows: [{ ...state.rows[0]!, snapshot: { ...state.rows[0]!.snapshot, authorId: "u-1" } }] }} />))).toBe(true);
  });

  it("reads session lanes, lists other lanes' snapshots, and skips the caller's own lane", async () => {
    const calls = stubFetchCalls((call) => {
      const body = call.url.endsWith("/me")
        ? { userId: "u-1", workspaceId: "w-1", workspaces: [{ workspaceId: "w-1", name: "acme", role: "owner" }] }
        : call.url.endsWith("/sessions") ? { sessions: [SESSION] }
          : call.url.endsWith("/sessions/s-1") ? { session: SESSION, participants: [] }
            : call.url.endsWith("/lanes") ? { lanes: [lane("own-lane", "u-1"), lane("source-lane", "u-2")] }
              : call.url.includes("/events") ? { events: [], nextCursor: 0, latest: 0, caughtUp: true }
                : call.url.endsWith("/plan") ? { steps: [], dependencies: [] }
                  : { snapshots: [] };
      return { status: 200, body };
    });
    const state = await readIncomingChanges();
    expect(state.status).toBe("loaded");
    expect(calls.filter(({ url }) => url.includes("/snapshots")).map(({ url }) => url)).toEqual([
      "/bff/api/workspaces/w-1/sessions/s-1/lanes/source-lane/snapshots",
    ]);
  });
  it("withholds a secret rather than redacting it", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toMatch(/withheld/i);
    expect(html).not.toMatch(/sk-[a-z0-9]{8}/i);
  });

  it("gives every withheld chunk a reason and never a masked string", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toContain("matches MEMORY_SECRET_PATTERN");
    expect(html).not.toMatch(/\*{3,}/);
    expect(html).not.toMatch(/[•·]{3,}/);
  });

  it("keeps an anchor as a tooltip, not as a pasted excerpt", () => {
    // Was `renderToHtml(<MemoryQueue />)` reading a `PROPOSALS` array baked into
    // the page. The anchor now arrives from `GET …/memory`, so the same claim is
    // made about the row that renders it, with the server's record as its input.
    const html = renderToHtml(
      <ProposalRow proposal={PROPOSAL} workspaceId="w-1" canDecide onSettled={() => {}} />,
    );
    expect(html).toContain('title="anchor file packages/contracts/src/snapshots.ts');
    expect(html).toContain("anchor packages/contracts/src/snapshots.ts");
    // The anchor carries a path and a hash, never the file's text — and the hash
    // is not printed, because it is a digest nobody can read.
    expect(html).not.toMatch(/sha256:/);
  });

  it("paints the server's proposal, and no proposal the server did not send", async () => {
    stubFetch({ memories: [PROPOSAL] });
    const answer = await readWorkspaceMemories("w-1");
    const queue = { workspace: ACTIVE, memories: answer.memories };
    const html = renderToHtml(<MemoryQueue initial={queue} />);

    expect(html).toContain(PROPOSAL.statement);
    expect(html).toContain("0.66");
    expect(html).toContain("workspace_shared/constraint");
    // The count comes from the rows, not from a length baked into the page.
    expect(renderToText(<MemoryQueue initial={queue} />)).toContain("1 proposal");
  });

  it("renders an empty queue as empty rather than as the three examples it used to carry", () => {
    const empty = { workspace: ACTIVE, memories: [] };
    const html = renderToHtml(<MemoryQueue initial={empty} />);
    expect(renderToText(<MemoryQueue initial={empty} />)).toMatch(/nothing waiting/i);
    // The deleted fixture's sentences. If any of these come back it is a mock
    // that shadowed a real read, which is the failure this whole page had.
    expect(html).not.toContain("installs with pnpm");
    expect(html).not.toContain("ADR-0009");
    expect(html).not.toContain("Lane events are durable");
  });

  it("is honest about not having read anything yet", () => {
    // A server render never runs the effect, so this is the state a person sees
    // first. It must say "loading" and show zero proposals, not three.
    const html = renderToHtml(<MemoryQueue />);
    expect(renderToText(<MemoryQueue />)).toMatch(/loading/i);
    expect(html).not.toContain("installs with pnpm");
    expect(html).not.toContain("ADR-0009");
  });

  it("says what approving a proposal does to the next prompt", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toContain("not shared truth until a person approves it");
  });

  it("offers the decision to an owner and states the reason to anyone else", () => {
    // `POST …/memory/:id/decision` is owner-gated by `createRoleMemoryPolicy`.
    // Buttons an editor could click and the server would refuse would be a
    // promise the page cannot keep, so the refusal is said before the click.
    const ownerRow = (
      <ProposalRow proposal={PROPOSAL} workspaceId="w-1" canDecide onSettled={() => {}} />
    );
    const viewerRow = (
      <ProposalRow proposal={PROPOSAL} workspaceId="w-1" canDecide={false} onSettled={() => {}} />
    );

    const owner = renderToHtml(ownerRow);
    expect(owner).toContain(">Approve<");
    expect(owner).toContain(">Reject<");

    const viewer = renderToHtml(viewerRow);
    expect(viewer).not.toContain(">Approve<");
    expect(renderToText(viewerRow)).toMatch(/only an owner can decide/i);
  });

  it("shows the status the server answered, not the one that was clicked", () => {
    const settled = renderToHtml(
      <ProposalRow
        proposal={{ ...PROPOSAL, status: "approved" }}
        workspaceId="w-1"
        canDecide
        onSettled={() => {}}
      />,
    );
    expect(renderToText(<ProposalRow proposal={{ ...PROPOSAL, status: "approved" }} workspaceId="w-1" canDecide onSettled={() => {}} />)).toMatch(
      /approved/i,
    );
    // An already-settled row offers the decision again: nothing here is a button
    // waiting to re-decide a memory the log has closed.
    expect(settled).not.toContain(">Approve<");
  });

  it("carries no invented count on the status line, and labels every shape on the page", () => {
    // Fix round 1, finding 1: the status line used to render `2 withheld`
    // beside the server's proposal count while the withheld panel's own badge
    // said 15 — a fabricated count mixed into the one sentence a person reads
    // as the server's, and the same number stated twice with two values. The
    // invariant a page this invented cannot break: no "N withheld" anywhere in
    // the rendered text, and every panel with no route behind it says so.
    const text = renderToText(<MemoryQueue />);
    expect(text).not.toMatch(/\d+\s+withheld/i);
    expect(text).not.toMatch(/688/);
    expect(text).not.toMatch(/index scan/i);
    // The three panels no route answers, each labelled the way its siblings are.
    expect(text).toMatch(/This section is a shape, not a read/i);
    expect(text).toMatch(/Example entries\. No route answers/i);
    expect(text).toMatch(/This panel is a shape, not a read/i);
  });

  it("keeps the status line's only count the one the server sent", () => {
    const queue = { workspace: ACTIVE, memories: [PROPOSAL] };
    const text = renderToText(<MemoryQueue initial={queue} />);
    expect(text).toMatch(/1 proposal/);
    expect(text).not.toMatch(/\d+\s+withheld/i);
  });
});

/**
 * The decision as one path, not two halves.
 *
 * Fix round 1, finding 2: the POST was proven at `api.ts` and the painting was
 * proven at a row fed an already-settled record, but nothing ran the glue —
 * the clicked row's own `memoryId` reaching the call, `onSettled` firing with
 * the server's status, and the merge landing on exactly that row. A decision
 * that "looked approved but posted the wrong row" lives there, and
 * `tsc --noEmit` cannot see a wrong state update. `decideRow` is what the row's
 * Approve/Reject buttons call, and `settleInto` is what the page's `onSettled`
 * does; run together against a stubbed fetch, they are the whole flow without
 * a DOM.
 */
describe("the decision write flow, start to finish", () => {
  it("posts the clicked row's own id, and the server's status lands in that row of the list", async () => {
    withCsrfCookie();
    // The server answers something other than what was clicked. The list must
    // paint the answer, not the request.
    const calls = stubFetchCalls(() => ({
      status: 200,
      body: { ...PROPOSAL, status: "archived", updatedAt: "2026-11-05T10:00:00.000Z" },
    }));

    let rows: QueueRows = { memories: [OTHER, PROPOSAL], settled: [] };
    await decideRow({
      proposal: PROPOSAL,
      workspaceId: "w-1",
      decision: "approve",
      onSettled: (memoryId, status) => {
        rows = settleInto(rows, memoryId, status);
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(`/bff/api/workspaces/w-1/memory/${PROPOSAL.memoryId}/decision`);
    expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({ decision: "approve" });

    // The merge touched exactly this row: the other one is still a proposal.
    expect(rows.settled).toEqual([PROPOSAL.memoryId]);
    expect(rows.memories.find((row) => row.memoryId === PROPOSAL.memoryId)?.status).toBe("archived");
    expect(rows.memories.find((row) => row.memoryId === OTHER.memoryId)?.status).toBe("proposed");

    const html = renderToHtml(
      <MemoryQueue initial={{ workspace: ACTIVE, memories: rows.memories, settled: rows.settled }} />,
    );
    expect(html).toContain("Archived — no longer proposed to anyone.");
    expect(html).not.toContain("Approved — the next prompt carries it.");
    // The decided row keeps its statement — it left the queue with a visible
    // end — and the other row still carries its buttons.
    expect(html).toContain(PROPOSAL.statement);
    expect(html).toContain(OTHER.statement);
    expect(html).toContain(">Approve<");
    expect(
      renderToText(<MemoryQueue initial={{ workspace: ACTIVE, memories: rows.memories, settled: rows.settled }} />),
    ).toMatch(/1 proposal/);
  });

  it("flips nothing when the server refuses the decision, and says so under the row", async () => {
    withCsrfCookie();
    stubFetchCalls(() => ({
      status: 403,
      body: { code: "forbidden", message: "the actor is not allowed to perform this action" },
    }));

    const reports: Array<readonly [string, MemoryStatus]> = [];
    const refusal = await decideRow({
      proposal: PROPOSAL,
      workspaceId: "w-1",
      decision: "approve",
      onSettled: (memoryId, status) => {
        reports.push([memoryId, status]);
      },
    }).catch((reason: unknown) => reason);

    // A refused write reports nothing, so the page's merge never runs.
    expect(reports).toEqual([]);
    expect(refusal).toBeInstanceOf(SessionError);
    expect((refusal as SessionError).status).toBe(403);

    const html = renderToHtml(<MemoryQueue initial={{ workspace: ACTIVE, memories: [PROPOSAL] }} />);
    expect(html).toContain(">Approve<");
    expect(html).not.toContain("Archived — no longer proposed to anyone.");

    // What the row renders when it catches this: `setError(describe(reason))`
    // into the refusal line, the server's mapped sentence under a fixed prefix.
    const line = renderToText(<DecisionRefusal message={describeError(refusal)} />);
    expect(line).toContain("Not decided — the server refused:");
    expect(line).toMatch(/role does not allow/);
  });
});

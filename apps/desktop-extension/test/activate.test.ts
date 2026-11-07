import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentAdapter,
  AgentProcessPort,
  AgentRun,
  AgentStartInput,
} from "@codehaven/agent-core";
import { type AgentStartMemoryPackage, MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import type {
  AgentEvent,
  AgentLaunchResult,
  AgentStopResult,
  ApplyResult,
  BridgeAgentEvent,
  BridgeWorkspace,
  GitDiffPayload,
  GitDiffResult,
  GitIdentityResult,
  GitMergePreviewPayload,
  GitMergePreviewResult,
  IndexHit,
  LaneEventEnvelope,
  LaneId,
  LaneWorktreeMetadata,
  ProviderId,
  SnapshotCreatePayload,
  SnapshotCreateResult,
  SnapshotMetadata,
  SnapshotPublishPayload,
  SnapshotPushPayload,
  SnapshotPushResult,
  UserId,
  WorkspaceId,
  WorktreeCreatePayload,
  WorktreeCreateResult,
  WorktreeListResult,
} from "@codehaven/contracts";
import type { WorkspaceStateOutcome } from "@codehaven/memory-core";
import type {
  ApiClient,
  ApiFailure,
  ApiLane,
  ApiLaneEventAck,
  ApiLaneWorktree,
  ApiRealtimeTicket,
  ApiResult,
  ApiSession,
  ApiWorkspaceRepository,
  JoinLaneRequest,
} from "../src/session/api-client.ts";
import type { ContextPreviewPresentation } from "../src/session/context-preview.ts";
import { CREDENTIAL_KEY, type SecretStore } from "../src/session/credential.ts";
import { REPOSITORY_REFUSED } from "../src/session/lane-run.ts";
import type { LaunchApprovalPresentation } from "../src/session/launch-approval.ts";
import { activateShell } from "../src/shell/activate.ts";
import { COMMAND_IDS } from "../src/shell/commands.ts";
import type {
  IncomingChangesPresentation,
  MissionControlPresentation,
  ShellHost,
  ShellInputOptions,
  ShellPickItem,
} from "../src/shell/host.ts";
import type { ShellViewItem, StatusBarPresentation } from "../src/shell/model.ts";

/** The session file the shell is configured with. */
const SESSION_FILE_PATH = "/tmp/codehaven/session.json";

/** The instant the shell is told it is, so the surface is reproducible. */
const NOW = new Date("2026-10-24T15:00:00.000Z");

/** One recorded call of the fake host. */
type RecordedCall =
  | { name: "registerCommand"; id: string }
  | { name: "setStatusBar"; presentation: StatusBarPresentation }
  | { name: "setViewItems"; items: readonly ShellViewItem[] }
  | { name: "setMissionControl"; presentation: MissionControlPresentation }
  | { name: "setContextPreview"; presentation: ContextPreviewPresentation }
  | { name: "setIncomingChanges"; presentation: IncomingChangesPresentation }
  | { name: "revealMissionControl" }
  | { name: "revealContextPreview" }
  | { name: "revealIncomingChanges" }
  | { name: "showInformation"; message: string }
  | { name: "showWarning"; message: string }
  | { name: "input"; options: ShellInputOptions }
  | { name: "confirmLaunch"; presentation: LaunchApprovalPresentation }
  | { name: "pick"; items: readonly ShellPickItem[] };

/**
 * A fake host that records every call.
 *
 * The host knows whether the workspace is trusted and when the trust is
 * granted, so the test can drive both the trust and the commands.
 */
const createFakeHost = (
  options: {
    folders?: string[];
    trusted?: boolean;
    /** The answers the prompts give, in order. `undefined` cancels. */
    answers?: (string | undefined)[];
    /** The item the picker chooses, by id. `undefined` dismisses it. */
    choice?: string;
    /** What the person answers to a launch approval. A refusal by default. */
    approve?: boolean;
  } = {},
) => {
  const calls: RecordedCall[] = [];
  const handlers = new Map<string, (argument?: unknown) => void | Promise<void>>();
  const trustListeners: Array<() => void> = [];
  const secrets = new Map<string, string>();
  const answers = [...(options.answers ?? [])];
  let trusted = options.trusted ?? true;
  // The exclusion store and the storage paths, so a test can read what the
  // shell persisted and where it looked, without an editor.
  const excludedIds: string[] = [];
  const exclusionsWritten: string[][] = [];
  const storagePaths: string[] = [];
  // The open folders, held by the fake rather than read from the options, so a
  // test can close the workspace between two commands: a lane start asks the
  // host again, and a folder that is gone is a refusal, not a stale value.
  const folders = [...(options.folders ?? ["/home/ada/project"])];

  const host: ShellHost = {
    workspaceFolders: () => folders,
    isWorkspaceTrusted: () => trusted,
    onWorkspaceTrustGranted: (listener) => {
      trustListeners.push(listener);
      return () => {
        const index = trustListeners.indexOf(listener);
        if (index >= 0) {
          trustListeners.splice(index, 1);
        }
      };
    },
    registerCommand: (id, handler) => {
      calls.push({ name: "registerCommand", id });
      handlers.set(id, handler);
    },
    setStatusBar: (presentation) => {
      calls.push({ name: "setStatusBar", presentation });
    },
    setViewItems: (items) => {
      calls.push({ name: "setViewItems", items });
    },
    setMissionControl: (presentation) => {
      calls.push({ name: "setMissionControl", presentation });
    },
    setContextPreview: (presentation) => {
      calls.push({ name: "setContextPreview", presentation });
    },
    setIncomingChanges: (presentation) => {
      calls.push({ name: "setIncomingChanges", presentation });
    },
    revealMissionControl: () => {
      calls.push({ name: "revealMissionControl" });
    },
    revealContextPreview: () => {
      calls.push({ name: "revealContextPreview" });
    },
    revealIncomingChanges: () => {
      calls.push({ name: "revealIncomingChanges" });
    },
    showInformation: (message) => {
      calls.push({ name: "showInformation", message });
    },
    showWarning: (message) => {
      calls.push({ name: "showWarning", message });
    },
    secrets: {
      get: async (key) => secrets.get(key),
      store: async (key, value) => {
        secrets.set(key, value);
      },
      delete: async (key) => {
        secrets.delete(key);
      },
    } satisfies SecretStore,
    input: async (inputOptions) => {
      calls.push({ name: "input", options: inputOptions });
      return answers.shift();
    },
    pick: async (items) => {
      calls.push({ name: "pick", items });
      return options.choice;
    },
    // No test asks the person to approve a launch unless it says so; a denial is
    // the only safe answer a fake host can give by default.
    confirmLaunch: async (presentation) => {
      calls.push({ name: "confirmLaunch", presentation });
      return options.approve ?? false;
    },
    storagePath: (name) => {
      storagePaths.push(name);
      return `/storage/${name}`;
    },
    exclusions: {
      read: async () => [...excludedIds],
      write: async (ids) => {
        excludedIds.length = 0;
        excludedIds.push(...ids);
        exclusionsWritten.push([...ids]);
      },
    },
  };

  /** The calls of one kind, in the order they happened. */
  const callsOf = <T extends RecordedCall["name"]>(name: T): Extract<RecordedCall, { name: T }>[] =>
    calls.filter((call): call is Extract<RecordedCall, { name: T }> => call.name === name);

  return {
    host,
    calls,
    callsOf,
    secrets,
    excludedIds,
    exclusionsWritten,
    storagePaths,
    trustListenerCount: () => trustListeners.length,
    /** The person closed every workspace folder the editor had open. */
    closeWorkspaceFolders: () => {
      folders.length = 0;
    },
    /**
     * The person opened another folder, and the editor put it first.
     *
     * The previewed folder stays open — this is a reorder, not a close — so the
     * only thing that changed is which folder a lane start would run in. That is
     * the hole the shell's own guard exists for, and nothing else refuses it:
     * a test using this approves the new folder on the bridge as well, so a run
     * that got past the guard would go on to join and create.
     */
    openFolderFirst: (folder: string) => {
      folders.unshift(folder);
    },
    grantTrust: () => {
      trusted = true;
      for (const listener of [...trustListeners]) {
        listener();
      }
    },
    run: async (id: string, argument?: unknown): Promise<void> => {
      const handler = handlers.get(id);
      assert.ok(handler !== undefined, `no command is registered for "${id}"`);
      await handler(argument);
    },
    /** The view items of the last paint. */
    lastViewItems: (): readonly ShellViewItem[] => {
      const last = callsOf("setViewItems").at(-1);
      assert.ok(last !== undefined, "no view items were set");
      return last.items;
    },
    /** The Mission Control surface of the last paint. */
    lastMissionControl: (): MissionControlPresentation => {
      const last = callsOf("setMissionControl").at(-1);
      assert.ok(last !== undefined, "Mission Control was never painted");
      return last.presentation;
    },
    /** The context preview surface of the last paint. */
    lastContextPreview: (): ContextPreviewPresentation => {
      const last = callsOf("setContextPreview").at(-1);
      assert.ok(last !== undefined, "the context preview was never painted");
      return last.presentation;
    },
    /** The incoming-changes surface of the last paint. */
    lastIncomingChanges: (): IncomingChangesPresentation => {
      const last = callsOf("setIncomingChanges").at(-1);
      assert.ok(last !== undefined, "the incoming-changes view was never painted");
      return last.presentation;
    },
  };
};

/** The managed path a fake bridge reports for the worktree it created. */
const WORKTREE_PATH = "/home/ada/.codehaven/worktrees/lane";

/**
 * The workspace id the fake bridge publishes for the open folder.
 *
 * Deliberately a different string from the tenant's `WORKSPACE`: the bridge
 * mints its own UUID for each approved root, and a start that handed the
 * tenant's id to the bridge would be caught by every id recorded below.
 */
const BRIDGE_WORKSPACE = "55555555-5555-5555-8555-555555555555" as WorkspaceId;

/** The root the fake bridge publishes — the folder the fake host reports open. */
const BRIDGE_ROOT = "/home/ada/project";

/**
 * A second approved root, holding a second checkout of the same repository.
 *
 * The bridge publishes an approval for it under its own id, so a lane start that
 * reached the resolver would find one for this folder too, and the repository
 * check would pass: the same repository is checked out in both. The only thing
 * that can stop such a run is that this folder is not the one the preview
 * indexed — which is the shell's guard and nothing else's.
 */
const OTHER_ROOT = "/home/ada/other-checkout";
const OTHER_BRIDGE_WORKSPACE = "88888888-8888-4888-8888-888888888888" as WorkspaceId;

/**
 * The repository the workspace is linked to, as the two sides of the check see it.
 *
 * `github.com/acme/api` is the canonical form the contract's schema accepts —
 * host/path, no scheme, no `.git` — and both the stored link and a `ready`
 * identity carry it by schema, so the run's comparison is plain equality and
 * this file writes no third normalizer (AGENTS.md §5.1). The defaults below let
 * every other lane-start flow through that check without scripting it: what a
 * test scripts is the refusal, not the pass.
 */
const LINKED: ApiWorkspaceRepository = { remoteUrl: "github.com/acme/api", defaultBranch: "main" };
const OTHER_REMOTE = "github.com/acme/other";

const readyIdentity = (remoteUrl: string): GitIdentityResult => ({
  workspaceId: BRIDGE_WORKSPACE,
  identity: {
    state: "ready",
    remoteUrl,
    defaultBranch: "main",
    headCommit: "0123456789abcdef0123456789abcdef01234567",
    remotes: [{ name: "origin", url: remoteUrl }],
  },
});

/**
 * A client the fake connect opens, and the flag that says it was closed.
 *
 * The transport is also the bridge: a lane start creates and lists a worktree
 * through it, and the incoming-changes read asks it what a snapshot's two
 * commits do to this repository, so the fake answers the same commands the real
 * one does. The ids are echoed from the request, because the shell chooses them.
 *
 * The three calls a lane start makes — create, list, launch — record the
 * workspace id they were addressed by, so a test can prove the bridge was
 * addressed by a bridge id. The incoming-changes read's git calls are not
 * recorded here: Task 1b's own suite (`incoming-changes-read.test.ts`) proves
 * that read addresses the bridge by the bridge id, and the ids this fake
 * publishes are what its resolved call reads back.
 */
const createFakeClient = (
  script: {
    readonly createFailure?: boolean;
    /** What `listWorkspaces` publishes. Default: the open folder's own root. */
    readonly bridgeWorkspaces?: readonly BridgeWorkspace[];
    /**
     * Hold `listWorkspaces` until the test releases it.
     *
     * A lane start awaits that one request, so a gate here is how the branch
     * where the extension goes away mid-flight is reached: an answer that
     * resolves at once leaves the await unreachable for a test.
     */
    readonly gateWorkspaceList?: boolean;
    /**
     * What `git.identity` answers for the folder the run is starting in.
     *
     * Default: a `ready` checkout of `LINKED`, the repository the workspace is
     * linked to — so a test that is not about the repository check passes it
     * without scripting it. A `remoteUrl` of `OTHER_REMOTE` is the checkout that
     * belongs to a different repository, and the run refuses on it.
     */
    readonly identity?: GitIdentityResult;
    readonly applyFailure?: boolean;
    readonly applyResult?: { resultCode: "ok" | "conflicted"; conflictedPaths: readonly string[] };
    readonly operationOrder?: string[];
  } = {},
) => {
  let closed = false;
  let created: WorktreeCreateResult | undefined;
  let createCalls = 0;
  let listCalls = 0;
  let diffCalls = 0;
  let previewCalls = 0;
  const applyInputs: unknown[] = [];
  let workspaceListCalls = 0;
  const workspaceListGate = script.gateWorkspaceList === true ? defer() : undefined;
  const launched: Array<{ executable: string; args: string[]; cwd: string }> = [];
  const bridgeWorkspaceIds: string[] = [];
  const listeners = new Set<(event: BridgeAgentEvent) => void>();
  return {
    client: {
      close: () => {
        closed = true;
      },
      // The handshake's workspace list: which roots this bridge was started
      // with, and the id it minted for each.
      listWorkspaces: async (): Promise<BridgeWorkspace[]> => {
        workspaceListCalls += 1;
        await workspaceListGate?.promise;
        return [
          ...(script.bridgeWorkspaces ?? [{ workspaceId: BRIDGE_WORKSPACE, root: BRIDGE_ROOT }]),
        ];
      },
      createWorktree: async (input: WorktreeCreatePayload): Promise<WorktreeCreateResult> => {
        createCalls += 1;
        bridgeWorkspaceIds.push(input.workspaceId);
        if (script.createFailure === true) {
          throw new Error("the bridge refused the worktree");
        }
        created = {
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          laneId: input.laneId,
          metadata: {
            // Derived, not echoed: the real bridge answers with the label it
            // builds from the lane id, and the caller supplies none. The listing
            // below returns this same object, so the two ends agree exactly as a
            // real bridge's do.
            label: "lane-derived-by-the-bridge",
            branch: "codehaven/session/lane",
            baseCommit: input.baseCommit,
            state: "ready",
          },
          path: WORKTREE_PATH,
          resultCode: "ok",
        };
        return created;
      },
      listWorktrees: async (workspaceId: string): Promise<WorktreeListResult> => {
        listCalls += 1;
        bridgeWorkspaceIds.push(workspaceId);
        return {
          workspaceId: workspaceId as WorktreeListResult["workspaceId"],
          worktrees:
            created === undefined
              ? []
              : [
                  {
                    sessionId: created.sessionId,
                    laneId: created.laneId,
                    metadata: created.metadata,
                    path: created.path,
                  },
                ],
        };
      },
      // The git surface the incoming-changes read asks: what one snapshot's two
      // commits do to this repository, and what a merge of them would do. Both
      // echo the ids they were given, because the shell and the read choose them.
      //
      // `gitIdentity` is the lane run's own question — which repository this
      // folder is a checkout of, before anything is joined — and it is recorded
      // with the bridge calls above, because it is addressed by the bridge's id
      // and a run that asked it with the tenant's id must be caught here.
      gitIdentity: async (workspaceId: WorkspaceId): Promise<GitIdentityResult> => {
        bridgeWorkspaceIds.push(workspaceId);
        const answer = script.identity ?? readyIdentity(LINKED.remoteUrl);
        return { ...answer, workspaceId };
      },
      gitDiff: async (input: GitDiffPayload): Promise<GitDiffResult> => {
        diffCalls += 1;
        return {
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          laneId: input.laneId,
          baseCommit: input.baseCommit,
          changedPaths: ["src/incoming.ts"],
          fileCount: 1,
          insertions: 3,
          deletions: 1,
          binaryFiles: 0,
          resultCode: "ok",
        };
      },
      createSnapshot: async (input: SnapshotCreatePayload): Promise<SnapshotCreateResult> => ({
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.laneId,
        metadata: {
          snapshotId: input.snapshotId,
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          laneId: input.laneId,
          baseCommit: input.baseCommit,
          commit: "1".repeat(40),
          tree: "2".repeat(40),
          ref: `refs/codehaven/snapshots/${input.snapshotId}`,
          authorId: input.authorId,
          deviceId: input.deviceId,
          idempotencyKey: input.idempotencyKey,
          createdAt: NOW.toISOString(),
          state: "local",
          reviewedBy: null,
          appliedLaneId: null,
          appliedResult: null,
          resolvedAt: null,
        },
        resultCode: "ok",
      }),
      pushSnapshot: async (input: SnapshotPushPayload): Promise<SnapshotPushResult> => ({
        ...input,
        ref: `refs/codehaven/snapshots/${input.snapshotId}`,
        resultCode: "ok",
      }),
      gitMergePreview: async (input: GitMergePreviewPayload): Promise<GitMergePreviewResult> => {
        previewCalls += 1;
        return {
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          sourceLaneId: input.sourceLaneId,
          targetLaneId: input.targetLaneId,
          baseCommit: input.baseCommit,
          snapshotCommit: input.snapshotCommit,
          treeOid: "c".repeat(40),
          conflictedPaths: [],
          targetDirty: false,
          resultCode: "clean",
        };
      },
      applySnapshot: async (input: {
        workspaceId: string;
        sessionId: string;
        sourceLaneId: string;
        targetLaneId: string;
        baseCommit: string;
        snapshotCommit: string;
      }) => {
        script.operationOrder?.push("bridge");
        applyInputs.push(input);
        if (script.applyFailure === true) throw new Error("private bridge details");
        return {
          workspaceId: input.workspaceId as WorkspaceId,
          sessionId: input.sessionId as ApplyResult["sessionId"],
          sourceLaneId: input.sourceLaneId as ApplyResult["sourceLaneId"],
          targetLaneId: input.targetLaneId as ApplyResult["targetLaneId"],
          baseCommit: input.baseCommit,
          snapshotCommit: input.snapshotCommit,
          resultCode: script.applyResult?.resultCode ?? "ok",
          conflictedPaths: [...(script.applyResult?.conflictedPaths ?? [])],
        };
      },
      // The agent surface: a launch is the one frame a refused run must never
      // send, so every frame is kept for a test to count.
      launchAgent: async (input: {
        workspaceId: string;
        executable: string;
        args: string[];
        cwd: string;
        env: Record<string, string>;
      }): Promise<AgentLaunchResult> => {
        bridgeWorkspaceIds.push(input.workspaceId);
        launched.push({ executable: input.executable, args: input.args, cwd: input.cwd });
        return { agentId: "agent-1", pid: 1001, startedAt: NOW.toISOString() };
      },
      writeAgent: async (): Promise<void> => undefined,
      endAgentInput: async (): Promise<void> => undefined,
      stopAgent: async (agentId: string): Promise<AgentStopResult> => ({
        agentId,
        exitCode: 0,
        signal: null,
      }),
      onAgentEvent: (listener: (event: BridgeAgentEvent) => void): (() => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    isClosed: () => closed,
    createCalls: () => createCalls,
    listCalls: () => listCalls,
    diffCalls: () => diffCalls,
    previewCalls: () => previewCalls,
    applyInputs: () => applyInputs,
    workspaceListCalls: () => workspaceListCalls,
    /** Let a gated `listWorkspaces` answer. */
    releaseWorkspaceList: () => {
      workspaceListGate?.resolve();
    },
    /** The workspace id the bridge was addressed by, in call order. */
    bridgeIds: () => bridgeWorkspaceIds,
    launches: () => launched,
  };
};

/**
 * A promise the test settles by hand.
 *
 * A connect that settles only when the test says so is what makes a late
 * transport reachable: the shell can go away while the connect is in flight.
 */
const defer = () => {
  let settle: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    settle = () => {
      resolve();
    };
  });
  return { promise, resolve: settle };
};

/** Let the shell's fire-and-forget restore settle. */
const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
};

/**
 * Wait for a condition the shell reaches asynchronously.
 *
 * No fixed sleep: the loop ends when the condition holds, and a condition that
 * never holds fails with the sentence that says what was being waited for.
 */
const waitFor = async (condition: () => boolean, what: string): Promise<void> => {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (condition()) {
      return;
    }
    await flush();
  }
  assert.fail(`timed out waiting for ${what}`);
};

const DEVICE_SESSION: ApiSession = {
  deviceId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  workspaceId: null,
  role: null,
  accessToken: "access-token-value",
  refreshToken: "refresh-token-value",
  accessExpiresAt: "2026-10-24T16:00:00.000Z",
  refreshExpiresAt: "2026-11-23T15:00:00.000Z",
};

/**
 * A realtime stream the test writes to.
 *
 * The body is a real `ReadableStream`, so the shell's own client parses the
 * bytes: what is asserted is a row moving from a frame, not that a callback was
 * wired. A frame written before the shell connects stays buffered, which is what
 * lets a test put `ready` in front of the reader instead of racing it.
 */
const createFakeStream = () => {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let ended = false;
  let opens = 0;
  let closes = 0;

  const end = (): void => {
    if (ended) {
      return;
    }
    ended = true;
    controller?.close();
  };

  const body = new ReadableStream<Uint8Array>({
    start: (next) => {
      controller = next;
    },
    cancel: () => {
      ended = true;
    },
  });

  return {
    opens: () => opens,
    closes: () => closes,
    /** The response the SSE route hands the client, tied to the caller's signal. */
    open: (signal: AbortSignal): Response => {
      opens += 1;
      // A real socket ends when the client aborts; a body that ignored the
      // signal would leave the reader parked and the close unproven.
      signal.addEventListener(
        "abort",
        () => {
          closes += 1;
          end();
        },
        { once: true },
      );
      return new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    },
    write: (frame: string): void => {
      if (!ended) {
        controller?.enqueue(encoder.encode(frame));
      }
    },
  };
};

/** A fake API client: enough of it to sign in, list workspaces and sign out. */
const createFakeApi = (
  script: {
    signIn?: ApiResult<ApiSession>;
    me?: ApiResult<{
      userId: string;
      workspaceId: string | null;
      workspaces: readonly { workspaceId: string; name: string; role: "editor" }[];
    }>;
    select?: ApiResult<{ workspaceId: string; role: "editor" }>;
    signOut?: ApiResult<{ signedOut: true }>;
    /** The body `get` answers with, by path. A path with no entry is a 404. */
    gets?: Record<string, unknown>;
    /**
     * What the per-lane snapshot list route answers, for every lane asked.
     *
     * Default: an empty page — a lane that has published nothing. A fake that
     * refused here would fail an incoming-changes paint that scripted nothing.
     */
    snapshots?: ApiResult<readonly SnapshotMetadata[]>;
    /**
     * Held before the snapshot list answers, so a test can act mid-read.
     *
     * An in-flight read is the only way to reach the shell's staleness guard:
     * the account moves while the read is still owed an answer.
     */
    snapshotsWait?: () => Promise<void>;
    review?: ApiResult<SnapshotMetadata>;
    applyRecord?: ApiResult<SnapshotMetadata>;
    operationOrder?: string[];
    /** The failure `get` answers with, whatever the path. */
    getFailure?: ApiFailure;
    /** What the agent-start route answers. Default: a refusal this suite ignores. */
    agentStart?: ApiResult<AgentStartMemoryPackage>;
    /** What the lane join route answers. Default: a refusal this suite ignores. */
    joinLane?: ApiResult<ApiLane>;
    /** What the worktree attachment answers. Default: a refusal this suite ignores. */
    attach?: ApiResult<ApiLaneWorktree>;
    /** What the lane-event route answers. Default: the event is accepted. */
    appendLaneEvent?: ApiResult<ApiLaneEventAck>;
    /**
     * What the realtime ticket route answers.
     *
     * Default: `unsupported`, which is what a deployment with no realtime secret
     * says. Every flow that does not script a stream therefore runs the degrade
     * path, exactly as it does in production.
     */
    ticket?: ApiResult<ApiRealtimeTicket>;
    /** The stream the SSE route opens, when this deployment has one. */
    stream?: ReturnType<typeof createFakeStream>;
  } = {},
) => {
  const calls: string[] = [];
  const sent = {
    joinBodies: [] as JoinLaneRequest[],
    attached: [] as LaneWorktreeMetadata[],
    laneEvents: [] as LaneEventEnvelope[],
    /** The workspace id each lane route was addressed by, in call order. */
    workspaceIds: [] as string[],
    reviewCalls: [] as unknown[][],
    applyRecords: [] as unknown[][],
  };
  const client: ApiClient = {
    baseUrl: "https://api.codehaven.test",
    signIn: async () => {
      calls.push("signIn");
      return script.signIn ?? { ok: false, failure: { kind: "unauthorized", message: "refused" } };
    },
    me: async () => {
      calls.push("me");
      return (
        script.me ?? {
          ok: true,
          value: { userId: DEVICE_SESSION.userId, workspaceId: null, workspaces: [] },
        }
      );
    },
    selectWorkspace: async (_token, workspaceId) => {
      calls.push(`select:${workspaceId}`);
      return script.select ?? { ok: true, value: { workspaceId, role: "editor" } };
    },
    refresh: async () => {
      calls.push("refresh");
      return { ok: false, failure: { kind: "unauthorized", message: "refused" } };
    },
    signOut: async () => {
      calls.push("signOut");
      return script.signOut ?? { ok: true, value: { signedOut: true } };
    },
    get: async (_token, path) => {
      calls.push(`get:${path}`);
      if (script.getFailure !== undefined) {
        return { ok: false, failure: script.getFailure };
      }
      const body = script.gets?.[path];
      return body === undefined
        ? { ok: false, failure: { kind: "not_found", message: "the server does not have that" } }
        : { ok: true, value: body };
    },
    // The context-preview flow is wired into the shell now; the stub is the
    // route a test that does not script an answer never reaches.
    agentStart: async () => {
      calls.push("agentStart");
      return script.agentStart ?? { ok: false, failure: { kind: "invalid", message: "unused" } };
    },
    readWorkspaceRepository: async (_token, workspaceId) => {
      calls.push(`repository:${workspaceId}`);
      sent.workspaceIds.push(workspaceId);
      // Every workspace in this suite is linked to `LINKED`, the repository the
      // fake bridge's identity answer is a checkout of, so the lane run's
      // repository check passes without each test scripting it.
      return { ok: true, value: { repository: LINKED } };
    },
    attachLaneWorktree: async (_token, workspaceId, _sessionId, _laneId, metadata) => {
      calls.push("attach");
      sent.workspaceIds.push(workspaceId);
      sent.attached.push(metadata);
      return script.attach ?? { ok: false, failure: { kind: "invalid", message: "unused" } };
    },
    joinLane: async (_token, workspaceId, _sessionId, body) => {
      calls.push(`join:${body.laneId}`);
      sent.workspaceIds.push(workspaceId);
      sent.joinBodies.push(body);
      return script.joinLane ?? { ok: false, failure: { kind: "invalid", message: "unused" } };
    },
    appendLaneEvent: async (_token, workspaceId, _sessionId, _laneId, envelope) => {
      calls.push(`event:${envelope.runSequence}`);
      sent.workspaceIds.push(workspaceId);
      sent.laneEvents.push(envelope);
      return (
        script.appendLaneEvent ?? {
          ok: true,
          value: { laneSequence: sent.laneEvents.length, recordedAt: envelope.occurredAt },
        }
      );
    },
    // The surface does not read a replay in these flows; the stub exists so the
    // fake satisfies the client the shell is handed.
    // A lane that has not reported anything: the route answers an empty,
    // caught-up page. A fake that refused here would fail the whole paint
    // instead of showing a lane with simply no events yet.
    readLaneEvents: async () => ({
      ok: true,
      value: { events: [], nextCursor: 0, latest: 0, caughtUp: true },
    }),
    // The surface reads one lane's snapshots; reviewing and applying are not
    // wired yet, so those stubs exist only so the fake satisfies the client the
    // shell is handed.
    readSnapshots: async (_token, _workspaceId, _sessionId, laneId) => {
      calls.push(`snapshots:${laneId}`);
      if (script.snapshotsWait !== undefined) {
        await script.snapshotsWait();
      }
      return script.snapshots ?? { ok: true, value: [] };
    },
    publishSnapshot: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    reviewSnapshot: async (...args) => {
      calls.push("reviewSnapshot");
      script.operationOrder?.push("review");
      sent.reviewCalls.push(args);
      return script.review ?? { ok: true, value: reviewedSnapshot() };
    },
    recordSnapshotApply: async (...args) => {
      calls.push("recordSnapshotApply");
      script.operationOrder?.push("record");
      sent.applyRecords.push(args);
      return (
        script.applyRecord ?? {
          ok: true,
          value: appliedSnapshot(),
        }
      );
    },
    // The realtime channel: a ticket is minted immediately before each connect,
    // and the stream is the deployment's answer, not the client's.
    mintRealtimeTicket: async () => {
      calls.push("ticket");
      return script.ticket ?? { ok: false, failure: { kind: "unsupported", message: "unused" } };
    },
    // The shell's lane runs do not script a capability in this suite; the stub
    // refuses without recording a call, so exact `calls` assertions stand.
    mintLaneCapability: async () => ({
      ok: false,
      failure: { kind: "unsupported", message: "unused" },
    }),
    openEventStream: async (input) => {
      calls.push("stream");
      return script.stream === undefined
        ? { ok: false, failure: { kind: "unsupported", message: "unused" } }
        : { ok: true, value: script.stream.open(input.signal) };
    },
  };
  return { client, calls, sent };
};

/** A shell with a fake host and a fake connect. */
const setup = (
  options: {
    folders?: string[];
    trusted?: boolean;
    answers?: (string | undefined)[];
    choice?: string;
    /** What the person answers to a launch approval. A refusal by default. */
    approve?: boolean;
    stored?: ApiSession;
    api?: ReturnType<typeof createFakeApi>;
    /** What the checkout observer answers. Default: an observable clean state. */
    observed?: WorkspaceStateOutcome;
    /** The hits the index answers with. Default: none. */
    hits?: readonly IndexHit[];
    /** The index opening fails, as a machine fact rather than a data one. */
    indexFailure?: boolean;
    /** How a lane start reaches a provider. Default: the fake below, never a real one. */
    adapterFactory?: (process: AgentProcessPort) => AgentAdapter;
    /**
     * The provider a person selected in the settings.
     *
     * Absent means the shell's own default. With no `adapterFactory`, the shell
     * resolves the id through its provider registry, so a test can prove which
     * adapter the configuration actually builds.
     */
    providerId?: ProviderId;
    /**
     * What the fake bridge publishes as its approved workspaces.
     *
     * Default: the open folder's own root, under the bridge's minted id. A test
     * that wants a lane start refused for the workspace publishes a root that
     * does not contain the folder.
     */
    bridgeWorkspaces?: readonly BridgeWorkspace[];
    /**
     * Whether the fake bridge holds its workspace list for the test to release.
     *
     * A lane start awaits that one request, so a test that wants to dispose the
     * extension while the answer is in flight gates it here.
     */
    gateWorkspaceList?: boolean;
    /**
     * What the fake bridge answers for the folder the lane would run in.
     *
     * Default: a `ready` checkout of the linked repository. This is how a test
     * reaches the run's repository refusal — a different `remoteUrl`, or a state
     * like `no_repository` — without the shell knowing which one it is: the
     * sentence, and the fact that nothing was joined, are the run's own answer.
     */
    identity?: GitIdentityResult;
    applyFailure?: boolean;
    applyResult?: { resultCode: "ok" | "conflicted"; conflictedPaths: readonly string[] };
    operationOrder?: string[];
  } = {},
) => {
  const fake = createFakeHost(options);
  if (options.stored !== undefined) {
    fake.secrets.set(CREDENTIAL_KEY, JSON.stringify(options.stored));
  }
  const transport = createFakeClient({
    ...(options.bridgeWorkspaces === undefined
      ? {}
      : { bridgeWorkspaces: options.bridgeWorkspaces }),
    ...(options.gateWorkspaceList === undefined
      ? {}
      : { gateWorkspaceList: options.gateWorkspaceList }),
    ...(options.identity === undefined ? {} : { identity: options.identity }),
    ...(options.applyFailure === undefined ? {} : { applyFailure: options.applyFailure }),
    ...(options.applyResult === undefined ? {} : { applyResult: options.applyResult }),
    ...(options.operationOrder === undefined ? {} : { operationOrder: options.operationOrder }),
  });
  const connectCalls: string[] = [];
  // The machine-facing collaborators, injected: the orchestration is tested
  // without a repository or a scan, and the real ones are tested against real
  // checkouts in their own suites.
  const indexOpens: { root: string; indexPath: string }[] = [];
  let indexCloses = 0;
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    // A frozen clock: the surface carries an instant, and a test that reads the
    // real one can only assert on shapes.
    now: () => NOW,
    ...(options.api === undefined ? {} : { account: { client: options.api.client } }),
    connect: async (sessionFilePath) => {
      connectCalls.push(sessionFilePath);
      return transport.client;
    },
    observeWorkspace: async () =>
      options.observed ?? {
        ok: true,
        state: {
          headCommit: "0123456789abcdef0123456789abcdef01234567",
          fileHashes: new Map(),
          changedPaths: [],
        },
      },
    openIndex: async ({ root, indexPath }) => {
      indexOpens.push({ root, indexPath });
      if (options.indexFailure === true) {
        throw new Error("the index could not be opened");
      }
      return {
        index: {
          hitsFor: () => ({ hits: options.hits ?? [], dropped: 0 }),
          close: () => {
            indexCloses += 1;
          },
        },
      };
    },
    ...(options.adapterFactory === undefined ? {} : { adapterFactory: options.adapterFactory }),
    ...(options.providerId === undefined ? {} : { providerId: options.providerId }),
  });
  return {
    ...fake,
    transport,
    connectCalls,
    controller,
    indexOpens,
    indexCloseCount: () => indexCloses,
  };
};

/** The view item of the bridge row. */
const bridgeItem = (items: readonly ShellViewItem[]) => {
  const found = items.find((entry) => entry.id === "bridge");
  assert.ok(found !== undefined, "no bridge view item");
  return found;
};

test("activation registers exactly the contributed command ids", () => {
  const { callsOf, controller } = setup();

  const registered = callsOf("registerCommand");
  assert.deepEqual(
    registered.map((call) => call.id).sort(),
    Object.values(COMMAND_IDS).slice().sort(),
  );

  controller.dispose();
});

test("activation registers no command outside the contributed ids", () => {
  const { callsOf, controller } = setup();

  const known = new Set<string>(Object.values(COMMAND_IDS));
  for (const call of callsOf("registerCommand")) {
    assert.ok(known.has(call.id), `an unknown command was registered: ${call.id}`);
  }

  controller.dispose();
});

test("activation paints once and starts nothing", () => {
  const { callsOf, connectCalls, controller } = setup();

  assert.equal(callsOf("setStatusBar").length, 1);
  assert.equal(callsOf("setViewItems").length, 1);
  assert.deepEqual(connectCalls, []);

  controller.dispose();
});

test("connecting in an untrusted workspace warns and refuses", async () => {
  const { callsOf, connectCalls, run, lastViewItems, controller } = setup({ trusted: false });

  await run(COMMAND_IDS.connectBridge);

  assert.deepEqual(connectCalls, []);
  assert.equal(callsOf("showWarning").length, 1);
  assert.equal(
    bridgeItem(lastViewItems()).label,
    "Local bridge: Blocked — workspace is not trusted",
  );

  controller.dispose();
});

test("connecting in a trusted workspace connects once and shows the connected state", async () => {
  const { connectCalls, run, lastViewItems, controller } = setup();

  await run(COMMAND_IDS.connectBridge);

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.equal(bridgeItem(lastViewItems()).label, "Local bridge: Connected");

  controller.dispose();
});

test("disconnecting returns to idle and closes the transport", async () => {
  const { transport, run, lastViewItems, controller } = setup();

  await run(COMMAND_IDS.connectBridge);
  assert.equal(transport.isClosed(), false);

  await run(COMMAND_IDS.disconnectBridge);

  assert.equal(transport.isClosed(), true);
  assert.equal(bridgeItem(lastViewItems()).label, "Local bridge: Not running");

  controller.dispose();
});

test("the sign-in command says which setting it needs when there is no server", async () => {
  const { callsOf, run, controller } = setup();

  await run(COMMAND_IDS.signIn);

  const messages = callsOf("showInformation");
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.message ?? "", /codehaven\.api\.baseUrl/);
  assert.equal(callsOf("showWarning").length, 0);
  assert.equal(callsOf("setStatusBar").length, 1);
  assert.equal(callsOf("setViewItems").length, 1);

  controller.dispose();
});

test("Mission Control is painted at activation, and the command repaints it", async () => {
  const { callsOf, run, controller, lastMissionControl } = setup();

  // Painted before any command runs: the view is contributed, so it can be
  // opened from the activity bar, and an unpainted view would say "not loaded"
  // when the truth is "nothing to load".
  const first = lastMissionControl();
  assert.equal(first.nextAction.id, "sign-in");
  assert.equal(first.empty, true);
  assert.deepEqual(first.sections, []);
  assert.equal(callsOf("setMissionControl").length, 1);

  await run(COMMAND_IDS.openMissionControl);

  assert.equal(callsOf("setMissionControl").length, 2);
  assert.equal(callsOf("revealMissionControl").length, 1);
  // The placeholder is gone. Opening the surface must not pop a message saying
  // the surface does not exist.
  assert.equal(callsOf("showInformation").length, 0);
  assert.equal(lastMissionControl().nextAction.id, "sign-in");
  assert.match(lastMissionControl().nextAction.text, /Sign in to see your sessions/);

  controller.dispose();
});

test("the context preview is painted at activation, and explains its empty state", () => {
  const { callsOf, lastContextPreview, controller } = setup();

  // Painted before any command runs: the view is contributed, so it can be
  // opened from the activity bar, and an unpainted tree would read as "not
  // loaded" when the truth is "nothing to load yet".
  const first = lastContextPreview();
  assert.equal(first.empty, true);
  assert.match(first.notice ?? "", /Nothing to preview yet/);
  assert.deepEqual(first.sections, []);
  assert.match(first.subtitle, /0 memory · 0 index hits/);
  assert.equal(callsOf("setContextPreview").length, 1);

  controller.dispose();
});

test("opening the context preview without a server says so, and paints nothing new", async () => {
  const { run, callsOf, lastContextPreview, controller } = setup();

  await run(COMMAND_IDS.openContextPreview);

  // The view is revealed — a person asked for it — and the surface says why
  // nothing can be offered, rather than prompting for a serverless preview.
  assert.equal(callsOf("revealContextPreview").length, 1);
  assert.equal(callsOf("setContextPreview").length, 1);
  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /not connected to a server/);
  assert.equal(lastContextPreview().empty, true);

  controller.dispose();
});

test("granting trust re-derives the state and repaints", () => {
  const { callsOf, grantTrust, lastViewItems, controller } = setup({ trusted: false });

  const before = callsOf("setViewItems").length;
  grantTrust();

  assert.equal(callsOf("setViewItems").length, before + 1);
  const trust = lastViewItems().find((entry) => entry.id === "trust");
  assert.equal(trust?.label, "Workspace trust: Trusted");

  controller.dispose();
});

test("disposing removes the trust subscription", () => {
  const { callsOf, trustListenerCount, grantTrust, controller } = setup({ trusted: false });

  assert.equal(trustListenerCount(), 1);
  controller.dispose();
  assert.equal(trustListenerCount(), 0);

  const before = callsOf("setViewItems").length;
  grantTrust();
  assert.equal(callsOf("setViewItems").length, before);
});

test("granting trust unblocks a refused bridge", async () => {
  const { run, grantTrust, lastViewItems, controller } = setup({ trusted: false });

  await run(COMMAND_IDS.connectBridge);
  assert.equal(
    bridgeItem(lastViewItems()).label,
    "Local bridge: Blocked — workspace is not trusted",
  );

  grantTrust();

  // The view no longer says that a trusted workspace is blocked.
  assert.equal(bridgeItem(lastViewItems()).label, "Local bridge: Not running");
  const trust = lastViewItems().find((entry) => entry.id === "trust");
  assert.equal(trust?.label, "Workspace trust: Trusted");

  controller.dispose();
});

test("a transport that arrives after the dispose is closed", async () => {
  const fake = createFakeHost();
  const transport = createFakeClient();
  const pending = defer();
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async () => {
      await pending.promise;
      return transport.client;
    },
  });

  const connecting = fake.run(COMMAND_IDS.connectBridge);
  controller.dispose();
  pending.resolve();
  await connecting;

  assert.equal(transport.isClosed(), true);
});

test("an abandoned connect closes its transport and keeps the live one", async () => {
  const fake = createFakeHost();
  const opened: ReturnType<typeof createFakeClient>[] = [];
  const gates: Array<() => void> = [];
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async () => {
      const transport = createFakeClient();
      opened.push(transport);
      await new Promise<void>((resolve) => gates.push(resolve));
      return transport.client;
    },
  });

  // The first connect is in flight.
  const first = fake.run(COMMAND_IDS.connectBridge);
  // The user gives up on it and connects again.
  await fake.run(COMMAND_IDS.disconnectBridge);
  const second = fake.run(COMMAND_IDS.connectBridge);

  assert.equal(opened.length, 2, "two transports were opened");

  // Both attempts finish, the abandoned one first.
  gates[0]?.();
  gates[1]?.();
  await Promise.all([first, second]);

  // The abandoned attempt's transport is closed: it arrives too late to be
  // the handle the shell holds.
  assert.equal(opened[0]?.isClosed(), true, "the abandoned transport is still open");
  // The live one is still open: it is the handle the shell holds.
  assert.equal(opened[1]?.isClosed(), false, "the live transport was closed early");

  await fake.run(COMMAND_IDS.disconnectBridge);
  assert.equal(opened[1]?.isClosed(), true, "the live transport was not closed");

  controller.dispose();
});

test("a connect that replaces another closes the one it replaces", async () => {
  const fake = createFakeHost();
  const opened: ReturnType<typeof createFakeClient>[] = [];
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async () => {
      const transport = createFakeClient();
      opened.push(transport);
      return transport.client;
    },
  });

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.connectBridge);

  assert.equal(opened.length, 2, "two transports were opened");
  assert.equal(opened[0]?.isClosed(), true, "the replaced transport is still open");
  assert.equal(opened[1]?.isClosed(), false, "the live transport was closed early");

  controller.dispose();
});

test("a command that runs after the dispose does nothing", async () => {
  const { run, connectCalls, callsOf, controller } = setup();

  const before = callsOf("setViewItems").length;
  controller.dispose();
  await run(COMMAND_IDS.connectBridge);

  assert.deepEqual(connectCalls, []);
  assert.equal(callsOf("setViewItems").length, before);
  assert.equal(callsOf("showWarning").length, 0);
  assert.equal(callsOf("showInformation").length, 0);
});

/**
 * The account wiring: what the shell paints once it holds a credential.
 *
 * The flow itself is `account.test.ts`. These tests are about the surface: three
 * states, and the middle one must not read as "signed out".
 */

const WORKSPACE = "44444444-4444-4444-8444-444444444444";

test("a build with no server keeps saying so when asked to sign in", async () => {
  const { run, callsOf, controller } = setup();

  await run(COMMAND_IDS.signIn);

  const information = callsOf("showInformation");
  assert.equal(information.length, 1);
  assert.match(information[0]?.message ?? "", /not connected to a server/);
  controller.dispose();
});

test("activation restores a stored credential and paints the signed-in surface", async () => {
  const api = createFakeApi();
  const { callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
  });

  await flush();

  // Signed in, with a workspace, and no session loaded: the surface asks for a
  // session, not for a sign-in.
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "no-session");
  controller.dispose();
});

test("an account in no workspace is told to ask for an invite, not to sign in again", async () => {
  const api = createFakeApi();
  const { callsOf, controller } = setup({ stored: DEVICE_SESSION, api });

  await flush();

  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "no-workspace");
  controller.dispose();
});

test("signing in paints the session surface and stores the credential", async () => {
  const api = createFakeApi({
    signIn: { ok: true, value: DEVICE_SESSION },
    me: {
      ok: true,
      value: {
        userId: DEVICE_SESSION.userId,
        workspaceId: null,
        workspaces: [{ workspaceId: WORKSPACE, name: "Codehaven", role: "editor" }],
      },
    },
    select: { ok: true, value: { workspaceId: WORKSPACE, role: "editor" } },
  });
  const { run, callsOf, secrets, controller } = setup({
    answers: ["ada@example.com", "correct horse"],
    api,
  });

  await run(COMMAND_IDS.signIn);

  assert.deepEqual(api.calls, ["signIn", "me", `select:${WORKSPACE}`]);
  assert.equal(secrets.has(CREDENTIAL_KEY), true);
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "no-session");
  controller.dispose();
});

test("a refused sign-in paints signed-out and says why", async () => {
  const api = createFakeApi();
  const { run, callsOf, secrets, controller } = setup({
    answers: ["ada@example.com", "wrong"],
    api,
  });

  await run(COMMAND_IDS.signIn);

  assert.equal(secrets.has(CREDENTIAL_KEY), false);
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "sign-in");
  assert.equal(callsOf("showWarning").length, 1);
  controller.dispose();
});

test("signing out clears the credential and returns to the signed-out surface", async () => {
  const api = createFakeApi();
  const { run, callsOf, secrets, controller } = setup({ stored: DEVICE_SESSION, api });
  await flush();

  await run(COMMAND_IDS.signOut);

  assert.deepEqual(api.calls.includes("signOut"), true);
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "sign-in");
  controller.dispose();
});

test("signing out when nothing is signed in says so and asks nothing of the server", async () => {
  const api = createFakeApi();
  const { run, callsOf, controller } = setup({ api });

  await run(COMMAND_IDS.signOut);

  assert.deepEqual(api.calls, []);
  assert.equal(callsOf("showInformation").length, 1);
  controller.dispose();
});

test("signing in twice does not replace a working credential with a prompt", async () => {
  const api = createFakeApi();
  const { run, callsOf, controller } = setup({ stored: DEVICE_SESSION, api });
  await flush();

  await run(COMMAND_IDS.signIn);

  // No second sign-in reached the client, and the user was told why.
  assert.equal(api.calls.includes("signIn"), false);
  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /already signed in/);
  controller.dispose();
});

/**
 * The load: what the surface shows once a read of the control plane has
 * happened.
 *
 * The read itself is `control-plane.test.ts`, against a real HTTP server.
 * These tests are about the shell: when the read happens, what a failure
 * paints, and what survives a sign-out.
 */

const CONTROL_PLANE_SESSION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const CONTROL_PLANE_BASE = `/v1/workspaces/${WORKSPACE}`;

/** The seven bodies a workspace with one open session serves. */
const controlPlaneBodies = (removed?: boolean): Record<string, unknown> => ({
  [`${CONTROL_PLANE_BASE}/sessions`]: {
    sessions: [
      {
        sessionId: CONTROL_PLANE_SESSION,
        workspaceId: WORKSPACE,
        goal: "Close the gate",
        baseCommit: "0123456789abcdef0123456789abcdef01234567",
        state: "open",
        createdBy: DEVICE_SESSION.userId,
        createdAt: "2026-10-24T12:00:00.000Z",
      },
    ],
  },
  [`${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}`]: {
    session: {
      sessionId: CONTROL_PLANE_SESSION,
      workspaceId: WORKSPACE,
      goal: "Close the gate",
      baseCommit: "0123456789abcdef0123456789abcdef01234567",
      state: "open",
      createdBy: DEVICE_SESSION.userId,
      createdAt: "2026-10-24T12:00:00.000Z",
    },
    participants: [
      {
        userId: DEVICE_SESSION.userId,
        role: "editor",
        joinedAt: "2026-10-24T12:00:02.000Z",
        ...(removed === true ? { removedAt: "2026-10-24T13:00:00.000Z" } : {}),
      },
    ],
  },
  [`${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/lanes`]: { lanes: [] },
  [`${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/plan`]: {
    steps: [
      {
        stepId: "55555555-5555-4555-8555-555555555555",
        ordinal: 1,
        title: "Write the surface",
        state: "pending",
        version: 1,
      },
    ],
    dependencies: [],
  },
  [`${CONTROL_PLANE_BASE}/activity?after=0`]: { events: [] },
  [`${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/comments?includeResolved=true`]: {
    comments: [],
  },
  [`${CONTROL_PLANE_BASE}/presence?sessionId=${CONTROL_PLANE_SESSION}`]: { presence: [] },
});

/** A shell signed into the workspace, with the control plane served. */
const signedIn = (script: Parameters<typeof createFakeApi>[0] = {}) => {
  const api = createFakeApi({ gets: controlPlaneBodies(), ...script });
  return {
    api,
    ...setup({ stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" }, api }),
  };
};

test("opening Mission Control reads the control plane and paints the session", async () => {
  const { run, callsOf, api, controller } = signedIn();
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();

  // The session another client created is the one the surface names, and the
  // next action is the one the plan derives — not "no session is open".
  const surface = callsOf("setMissionControl").at(-1)?.presentation;
  assert.equal(surface?.title, "Close the gate");
  assert.match(surface?.subtitle ?? "", new RegExp(CONTROL_PLANE_SESSION.slice(0, 8)));
  assert.equal(surface?.nextAction.id, "start-next-step");
  // Seven reads, in the order the reader makes them.
  assert.deepEqual(
    api.calls.filter((call) => call.startsWith("get:")),
    [
      `get:${CONTROL_PLANE_BASE}/sessions`,
      `get:${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}`,
      `get:${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/lanes`,
      `get:${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/plan`,
      `get:${CONTROL_PLANE_BASE}/activity?after=0`,
      `get:${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/comments?includeResolved=true`,
      `get:${CONTROL_PLANE_BASE}/presence?sessionId=${CONTROL_PLANE_SESSION}`,
    ],
  );
  controller.dispose();
});

test("activation does not read the control plane: the open command is the load", async () => {
  const { api, controller } = signedIn();

  await flush();

  // The restore made its one request, and that is all activation ever does
  // without being asked. A surface that polled would be a poll.
  assert.equal(api.calls.includes("me"), true);
  assert.deepEqual(
    api.calls.filter((call) => call.startsWith("get:")),
    [],
  );
  controller.dispose();
});

test("opening the surface twice reads twice: the command is also the retry", async () => {
  const { run, api, controller } = signedIn();
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();
  await run(COMMAND_IDS.openMissionControl);
  await flush();

  assert.equal(api.calls.filter((call) => call === `get:${CONTROL_PLANE_BASE}/sessions`).length, 2);
  controller.dispose();
});

test("a read the server cannot answer keeps the credential and says the connection is not live", async () => {
  const { run, callsOf, secrets, controller } = signedIn({
    getFailure: { kind: "unavailable", message: "the server could not be reached" },
  });
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();

  // The credential is fine, so it stays; the surface says the control plane
  // did not answer, which is a different sentence from "sign in".
  assert.equal(secrets.has(CREDENTIAL_KEY), true);
  assert.equal(
    callsOf("setMissionControl").at(-1)?.presentation.nextAction.id,
    "connection-unavailable",
  );
  assert.equal(callsOf("showWarning").length, 1);
  controller.dispose();
});

test("a read the server refuses signs the editor out and clears the credential", async () => {
  const { run, callsOf, secrets, controller } = signedIn({
    getFailure: { kind: "unauthorized", message: "the server refused the credential" },
  });
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();

  assert.equal(secrets.has(CREDENTIAL_KEY), false);
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "sign-in");
  assert.equal(callsOf("showWarning").length, 1);
  controller.dispose();
});

test("a session that removed this editor paints revoked and asks for access", async () => {
  const api = createFakeApi({ gets: controlPlaneBodies(true) });
  const { run, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
  });
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();

  const surface = callsOf("setMissionControl").at(-1)?.presentation;
  assert.equal(surface?.nextAction.id, "access-revoked");
  assert.match(surface?.nextAction.text ?? "", /Ask a workspace owner to restore it/);
  controller.dispose();
});

test("signing out drops the session the control plane loaded", async () => {
  const { run, callsOf, controller } = signedIn();
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.title, "Close the gate");

  await run(COMMAND_IDS.signOut);

  // One editor's session must not survive under another's signed-out surface.
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "sign-in");
  controller.dispose();
});

test("a signed-in editor with no workspace is not read: there is nothing to read", async () => {
  const api = createFakeApi({ gets: controlPlaneBodies() });
  const { run, callsOf, controller } = setup({ stored: DEVICE_SESSION, api });
  await flush();

  await run(COMMAND_IDS.openMissionControl);
  await flush();

  assert.deepEqual(
    api.calls.filter((call) => call.startsWith("get:")),
    [],
  );
  assert.equal(callsOf("setMissionControl").at(-1)?.presentation.nextAction.id, "no-workspace");
  controller.dispose();
});

/**
 * The context preview command: prompt, observe, search, merge, paint.
 *
 * The flow itself is `agent-start.test.ts`; the machine-facing collaborators —
 * the checkout observer and the index — are the real ones' seams, injected so
 * the orchestration is tested without a repository or a scan. What is asserted
 * here is the wiring's own behaviour: which refusals come before the prompt,
 * what a failure paints, and what a toggle re-runs.
 */

const PREVIEW_LANE = "66666666-6666-4666-8666-666666666666";
const MEMORY_LIST_PATH = `/v1/workspaces/${WORKSPACE}/memory?sessionId=${CONTROL_PLANE_SESSION}`;

/** The control plane with one lane, so the preview has a seat to offer to. */
const controlPlaneBodiesWithLane = (): Record<string, unknown> => ({
  ...controlPlaneBodies(),
  [`${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/lanes`]: {
    lanes: [
      {
        laneId: PREVIEW_LANE,
        sessionId: CONTROL_PLANE_SESSION,
        actorId: DEVICE_SESSION.userId,
        providerId: "codehaven.local",
        capabilities: ["read"],
        agentStatus: "idle",
        coordinationState: "active",
        joinedAt: "2026-10-24T12:30:00.000Z",
      },
    ],
  },
});

/** An empty package, as the server's route would answer one. */
const EMPTY_PACKAGE: AgentStartMemoryPackage = {
  promptVersion: MEMORY_PROMPT_VERSION,
  renderedInstructions: "memory only",
  approvedMemory: [],
  contextManifest: { entries: [], approxBytes: 0 },
  promptHash: "a".repeat(64),
  excluded: [],
};

const HIT: IndexHit = {
  id: "src/a.ts#1-2",
  path: "src/a.ts",
  startLine: 1,
  endLine: 2,
  contentHash: "b".repeat(64),
  reason: "fts",
  excerpt: "const PREVIEW_SENTINEL = 1;",
};

/** A signed-in shell whose control plane has a session, a lane and a route. */
const previewSetup = (
  script: Parameters<typeof createFakeApi>[0] = {},
  options: NonNullable<Parameters<typeof setup>[0]> = {},
) => {
  // The bodies object itself, so a test can change what a later read answers:
  // what the session offers when the lane is started need not be what the
  // preview was offered for.
  const gets: Record<string, unknown> = {
    ...controlPlaneBodiesWithLane(),
    [MEMORY_LIST_PATH]: { memories: [] },
  };
  const api = createFakeApi({
    gets,
    agentStart: { ok: true, value: EMPTY_PACKAGE },
    ...script,
  });
  return {
    api,
    gets,
    ...setup({
      stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
      api,
      answers: ["where is the reindex loop"],
      ...options,
    }),
  };
};

test("opening the preview asks for the prompt, then paints what the flow produced", async () => {
  const { run, callsOf, api, lastContextPreview, indexOpens, indexCloseCount, controller } =
    previewSetup({}, { hits: [HIT] });
  await flush();

  await run(COMMAND_IDS.openContextPreview);

  // The prompt is asked first, and the reads that followed are the memory list
  // and the agent-start route — in that order, because freshness is resolved
  // before the package is asked for.
  assert.equal(callsOf("input").length, 1);
  assert.match(callsOf("input")[0]?.options.prompt ?? "", /about to ask the agent/);
  assert.equal(api.calls.includes(`get:${MEMORY_LIST_PATH}`), true);
  assert.equal(api.calls.includes("agentStart"), true);
  // The index is opened under the host's storage path, and closed after the
  // run: the cache is a function of the checkout, and a handle left open is a
  // handle nobody closes.
  assert.deepEqual(indexOpens, [{ root: "/home/ada/project", indexPath: "/storage/index.sqlite" }]);
  assert.equal(indexCloseCount(), 1);
  // The hit reached the preview as an excerpt — here and nowhere else.
  const index = lastContextPreview().sections.find((section) => section.id === "index");
  assert.match(index?.rows[0]?.tooltip ?? "", /const PREVIEW_SENTINEL = 1;/);
  assert.equal(callsOf("showWarning").length, 0);
  controller.dispose();
});

test("cancelling the prompt runs nothing, and an empty prompt says so", async () => {
  const cancelled = previewSetup({}, { answers: [undefined] });
  await flush();
  await cancelled.run(COMMAND_IDS.openContextPreview);

  // A cancelled prompt is not an error and not a failure to report.
  assert.equal(cancelled.api.calls.includes("agentStart"), false);
  assert.equal(cancelled.callsOf("showInformation").length, 0);
  assert.equal(cancelled.callsOf("showWarning").length, 0);
  cancelled.controller.dispose();

  const empty = previewSetup({}, { answers: [""] });
  await flush();
  await empty.run(COMMAND_IDS.openContextPreview);

  assert.equal(empty.api.calls.includes("agentStart"), false);
  assert.match(
    empty.callsOf("showInformation").at(-1)?.message ?? "",
    /Type what you are about to ask/,
  );
  empty.controller.dispose();
});

test("an unobservable checkout says which fact is missing, and paints the empty preview", async () => {
  const { run, callsOf, api, lastContextPreview, controller } = previewSetup(
    {},
    { observed: { ok: false, reason: "not_a_repository" } },
  );
  await flush();

  await run(COMMAND_IDS.openContextPreview);

  // "Unobservable" and "clean" are different facts, and the sentence says
  // which one this is; the flow never ran, because there is no freshness to
  // resolve against a checkout that could not be observed.
  assert.match(callsOf("showWarning").at(-1)?.message ?? "", /not a Git repository/);
  assert.equal(api.calls.includes("agentStart"), false);
  assert.equal(lastContextPreview().empty, true);
  controller.dispose();
});

test("a flow failure is the client's sentence and an empty preview, never a half-read package", async () => {
  const { run, callsOf, lastContextPreview, controller } = previewSetup({
    agentStart: {
      ok: false,
      failure: { kind: "unauthorized", message: "the unauthorized sentence" },
    },
  });
  await flush();

  await run(COMMAND_IDS.openContextPreview);

  assert.match(callsOf("showWarning").at(-1)?.message ?? "", /the unauthorized sentence/);
  assert.equal(lastContextPreview().empty, true);
  controller.dispose();
});

test("a session with no lane has no agent to offer context to", async () => {
  const api = createFakeApi({
    gets: { ...controlPlaneBodies(), [MEMORY_LIST_PATH]: { memories: [] } },
  });
  const { run, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
    answers: ["where is the reindex loop"],
  });
  await flush();

  await run(COMMAND_IDS.openContextPreview);

  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /no lane yet/);
  assert.equal(api.calls.includes("agentStart"), false);
  controller.dispose();
});

test("taking a row out re-runs the flow, and the row stays marked in the preview", async () => {
  const { run, api, lastContextPreview, exclusionsWritten, controller } = previewSetup(
    {},
    { hits: [HIT] },
  );
  await flush();

  await run(COMMAND_IDS.openContextPreview);
  assert.equal(api.calls.filter((call) => call === "agentStart").length, 1);

  await run(COMMAND_IDS.toggleContextExclusion, `hit:${HIT.id}`);

  // The store holds it, the flow ran again with it applied, and the row is
  // still on screen — marked, because a removal is a mark and not a deletion.
  assert.deepEqual(exclusionsWritten, [[`hit:${HIT.id}`]]);
  assert.equal(api.calls.filter((call) => call === "agentStart").length, 2);
  const index = lastContextPreview().sections.find((section) => section.id === "index");
  assert.equal(index?.rows[0]?.removed, true);
  assert.equal(lastContextPreview().removedIds.includes(`hit:${HIT.id}`), true);
  controller.dispose();
});

test("a toggle with no row to name changes nothing", async () => {
  // Invoked from the palette, where no row was clicked: taking something out
  // with nothing pointed at would be a guess with a persistence.
  const { run, exclusionsWritten, api, controller } = previewSetup({}, { hits: [HIT] });
  await flush();

  await run(COMMAND_IDS.openContextPreview);
  await run(COMMAND_IDS.toggleContextExclusion);

  assert.deepEqual(exclusionsWritten, []);
  assert.equal(api.calls.filter((call) => call === "agentStart").length, 1);
  controller.dispose();
});

test("an index that cannot be opened is a machine fact, not a data failure", async () => {
  const { run, callsOf, lastContextPreview, indexCloseCount, controller } = previewSetup(
    {},
    { hits: [HIT], indexFailure: true },
  );
  await flush();

  await run(COMMAND_IDS.openContextPreview);

  assert.match(callsOf("showWarning").at(-1)?.message ?? "", /local index could not be opened/);
  assert.equal(lastContextPreview().empty, true);
  assert.equal(indexCloseCount(), 0);
  controller.dispose();
});

/**
 * The lane-start command: join the lane, provision its worktree, attach the
 * safe metadata, then launch the agent a person approved.
 *
 * The compositions themselves are `lane-start.test.ts` and `lane-run.test.ts`.
 * What is asserted here is the wiring: the refusals that come before any work,
 * that a launch needs a preview for the very lane being started, and that a
 * person's "no" starts nothing.
 */

/** A lane the fake join route answers with, under the loaded session. */
const JOINED_LANE: ApiLane = {
  laneId: PREVIEW_LANE as ApiLane["laneId"],
  sessionId: CONTROL_PLANE_SESSION as ApiLane["sessionId"],
  providerId: "generic",
  agentStatus: "idle",
  coordinationState: "active",
};

/** The route that names the lane the session offers. */
const LANES_PATH = `${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/lanes`;

/**
 * A fake adapter that launches through its port, as a real one does.
 *
 * The executable is a fixture rather than a provider on this machine: what is
 * under test is that the launch reaches the bridge only after a person approved
 * the exact command, not whether OpenCode is installed.
 *
 * `gate` holds the event stream until a test opens it. The run posts its events
 * in a promise the command does not await, so a test that must be watching a
 * connected stream before the first post would otherwise be racing the agent.
 */
const agentAdapterFactory = (gate?: Promise<void>) => {
  const starts: AgentStartInput[] = [];
  const events: readonly AgentEvent[] = [
    { type: "session_started", agentState: "running", occurredAt: NOW.toISOString() },
  ];
  const adapter = (port: AgentProcessPort): AgentAdapter => ({
    providerId: "generic",
    detect: async () => ({ available: true }),
    capabilities: async () => ({
      providerId: "generic",
      providerVersion: "0.0.0-test",
      capabilities: {
        structuredEvents: true,
        approvals: false,
        cancellation: true,
        resume: true,
        hooks: false,
        modelSelection: true,
        transcriptExport: false,
        localOnly: true,
        memoryContext: false,
        structuredMemoryProposals: false,
      },
      detectedAt: NOW.toISOString(),
    }),
    start: async (input) => {
      starts.push(input);
      await port.launch({
        executable: "/cli/opencode",
        args: ["acp"],
        cwd: input.workspaceRoot,
        env: {},
      });
      return { ok: true, value: { runId: "run-1" } as AgentRun };
    },
    send: async () => ({ ok: true, value: undefined }),
    stop: async () => ({
      ok: true,
      value: { runId: "run-1", state: "cancelled", graceful: true },
    }),
    events: () => ({
      [Symbol.asyncIterator]: () => {
        let index = 0;
        return {
          next: async () => {
            if (index === 0 && gate !== undefined) {
              await gate;
            }
            return index < events.length
              ? { value: events[index++] as AgentEvent, done: false }
              : { value: undefined as never, done: true };
          },
        };
      },
    }),
  });
  return { starts, factory: adapter };
};

test("starting a lane without a connected bridge refuses and does no work", async () => {
  const { run, callsOf, api, transport, controller } = signedIn();
  await flush();

  await run(COMMAND_IDS.startLane);

  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /local bridge/i);
  assert.equal(
    api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(transport.createCalls(), 0);
  controller.dispose();
});

test("starting a lane while signed out refuses before joining", async () => {
  const api = createFakeApi();
  const { run, callsOf, transport, controller } = setup({ api });

  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.startLane);

  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /Sign in/);
  assert.equal(
    api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(transport.createCalls(), 0);
  controller.dispose();
});

test("starting a lane with no preview refuses before joining anything", async () => {
  const fake = previewSetup({
    joinLane: { ok: true, value: JOINED_LANE },
  });
  await flush();
  await fake.run(COMMAND_IDS.connectBridge);

  await fake.run(COMMAND_IDS.startLane);

  // Nothing was joined, nothing was created, and no process could have started:
  // the agent would have been told instructions nobody read.
  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /Preview this lane's context/,
  );
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);
  fake.controller.dispose();
});

test("starting a lane previewed for another lane refuses with the same sentence", async () => {
  const fake = previewSetup({ joinLane: { ok: true, value: JOINED_LANE } });
  await flush();
  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);

  // The session offers a different lane by the time the start command reads it.
  fake.gets[LANES_PATH] = {
    lanes: [
      {
        laneId: "77777777-7777-4777-8777-777777777777",
        sessionId: CONTROL_PLANE_SESSION,
        actorId: DEVICE_SESSION.userId,
        providerId: "codehaven.local",
        capabilities: ["read"],
        agentStatus: "idle",
        coordinationState: "active",
        joinedAt: "2026-10-24T12:30:00.000Z",
      },
    ],
  };

  await fake.run(COMMAND_IDS.startLane);

  // A preview for one lane is not a preview for another: the launch is refused
  // rather than telling an agent something a person never reviewed.
  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /Preview this lane's context/,
  );
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);
  fake.controller.dispose();
});

test("starting a previewed lane asks before launching, and a refusal starts nothing", async () => {
  const agent = agentAdapterFactory();
  const fake = previewSetup(
    {
      joinLane: { ok: true, value: JOINED_LANE },
      attach: {
        ok: true,
        value: {
          laneId: JOINED_LANE.laneId,
          sessionId: JOINED_LANE.sessionId,
          worktree: {
            label: "lane",
            branch: "codehaven/session/lane",
            baseCommit: "0123456789abcdef0123456789abcdef01234567",
            state: "ready",
          },
        },
      },
    },
    { adapterFactory: agent.factory },
  );
  await flush();
  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);

  await fake.run(COMMAND_IDS.startLane);

  // The person was asked about the exact command the adapter chose, in the
  // worktree the bridge created — and their "no" is not a failure to report.
  const asked = fake.callsOf("confirmLaunch");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0]?.presentation, {
    executable: "/cli/opencode",
    args: ["acp"],
    cwd: WORKTREE_PATH,
  });
  assert.equal(fake.transport.launches().length, 0);
  assert.equal(agent.starts.length, 1);

  const messages = [...fake.callsOf("showInformation"), ...fake.callsOf("showWarning")].map(
    (call) => call.message,
  );
  assert.match(messages.at(-1) ?? "", /not approved/i);
  assert.equal(
    messages.some((message) => /could not|not available/i.test(message)),
    false,
  );
  fake.controller.dispose();
});

test("starting a previewed lane joins, provisions, attaches, launches, and says the agent is running", async () => {
  const agent = agentAdapterFactory();
  const fake = previewSetup(
    {
      joinLane: { ok: true, value: JOINED_LANE },
      attach: {
        ok: true,
        value: {
          laneId: JOINED_LANE.laneId,
          sessionId: JOINED_LANE.sessionId,
          worktree: {
            label: "lane",
            branch: "codehaven/session/lane",
            baseCommit: "0123456789abcdef0123456789abcdef01234567",
            state: "ready",
          },
        },
      },
    },
    { approve: true, adapterFactory: agent.factory },
  );
  const api = fake.api;
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // The lane was joined once, the worktree created and verified through the
  // bridge, and the metadata attached — in that order.
  const joinAt = api.calls.findIndex((call) => call.startsWith("join:"));
  const attachAt = api.calls.indexOf("attach");
  assert.equal(api.calls.filter((call) => call.startsWith("join:")).length, 1);
  assert.ok(joinAt >= 0 && attachAt > joinAt, "the join must happen before the attachment");
  assert.equal(fake.transport.createCalls(), 1);
  assert.equal(fake.transport.listCalls(), 1);

  // The lane that was started is the one the preview was for, and the join body
  // carries the lane identity and the declaration of the adapter that runs it —
  // the fixture adapter's own manifest, not a constant this shell also knows.
  const joinBody = api.sent.joinBodies[0];
  assert.ok(joinBody !== undefined);
  assert.equal(joinBody.laneId, PREVIEW_LANE);
  assert.equal(joinBody.providerId, "generic");
  assert.deepEqual(
    Object.entries(joinBody.capabilities)
      .filter(([, value]) => value === true)
      .map(([name]) => name),
    ["structuredEvents", "cancellation", "resume", "modelSelection", "localOnly"],
  );
  assert.equal(JSON.stringify(joinBody).includes(WORKTREE_PATH), false);

  // The attached metadata is the four safe fields, and the person is told the
  // lane is ready without the bridge-local path ever being shown.
  assert.deepEqual(Object.keys(api.sent.attached[0] ?? {}).sort(), [
    "baseCommit",
    "branch",
    "label",
    "state",
  ]);
  const messages = [...fake.callsOf("showInformation"), ...fake.callsOf("showWarning")].map(
    (call) => call.message,
  );
  assert.match(messages.at(-1) ?? "", /running in the lane's worktree/);
  assert.equal(
    messages.some((message) => message.includes(WORKTREE_PATH)),
    false,
  );
  assert.equal(fake.callsOf("showWarning").length, 0);

  // The agent started in the worktree the bridge verified, told the package's
  // rendered instructions — and the manifest never travelled with it.
  assert.deepEqual(fake.transport.launches(), [
    { executable: "/cli/opencode", args: ["acp"], cwd: WORKTREE_PATH },
  ]);
  assert.equal(agent.starts.length, 1);
  assert.equal(agent.starts[0]?.workspaceRoot, WORKTREE_PATH);
  assert.equal(agent.starts[0]?.instructions, EMPTY_PACKAGE.renderedInstructions);

  // The run's events reached the durable route: the command returned at once, so
  // the posts settle a turn later — and a delivered event says nothing.
  await flush();
  assert.deepEqual(
    api.sent.laneEvents.map((event) => event.runSequence),
    [1],
  );

  // Each side received only its own workspace id. The bridge was addressed by
  // the UUID it minted for this root on the identity read, create, list and
  // launch; the control plane by the tenant's id on the link read, join,
  // attachment and the event post. The two fixture values are deliberately
  // different strings, so a start that handed one of them to both sides — or
  // swapped them — fails here rather than in the field. Four entries apiece,
  // because the identity read and the link read are the repository check: a run
  // that never made it would show three of each. What these arrays cannot see is
  // order — four equal ids deep-equal the same way in any sequence — so the
  // ordering is the assertion below, on the log that records which route answered
  // when.
  assert.deepEqual(fake.transport.bridgeIds(), [
    BRIDGE_WORKSPACE,
    BRIDGE_WORKSPACE,
    BRIDGE_WORKSPACE,
    BRIDGE_WORKSPACE,
  ]);
  assert.deepEqual(api.sent.workspaceIds, [WORKSPACE, WORKSPACE, WORKSPACE, WORKSPACE]);

  // The repository check runs before the lane is joined, and that is a claim
  // about order: `api.calls` is one chronological log across every route this
  // fake serves, so the link read of the workspace sits before the join of the
  // lane. A run that joined first and asked afterwards fails here, as does one
  // that skipped the check — the read would not be on the log at all. (The order
  // inside `runLane`, where this check lives, is pinned by `lane-run.test.ts`'s
  // own call-order record.)
  const linkReadAt = api.calls.findIndex((call) => call.startsWith("repository:"));
  const joinedAt = api.calls.findIndex((call) => call.startsWith("join:"));
  assert.ok(linkReadAt >= 0, "the run never read the workspace's linked repository");
  assert.ok(joinedAt >= 0, "the lane was never joined");
  assert.ok(linkReadAt < joinedAt, `the link read (call ${linkReadAt}) must precede the join`);

  assert.equal(fake.callsOf("showWarning").length, 0);
  fake.controller.dispose();
});

test("a lane start with no bridge workspace covering the folder refuses before the join", async () => {
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    {
      // The bridge was started against a different checkout: nothing it
      // publishes contains the folder the editor has open.
      bridgeWorkspaces: [{ workspaceId: BRIDGE_WORKSPACE, root: "/home/ada/other-project" }],
    },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // The refusal is the shell's own sentence, and it arrives before the join: a
  // lane this machine cannot run is not written to the control plane first.
  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /no approved workspace for this folder/i,
  );
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);

  // Neither the folder the person has open nor the root the bridge published
  // appears in anything said: a path is a secret, and the reason is a category.
  const messages = [...fake.callsOf("showInformation"), ...fake.callsOf("showWarning")];
  assert.equal(
    messages.some((call) => call.message.includes("/home/ada")),
    false,
  );
  fake.controller.dispose();
});

test("a lane start refuses when an approved folder is not the one the preview used", async () => {
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    {
      // A multi-root workspace: folder 0 is the one the preview indexed and so
      // the folder this run's context came from, folder 1 is the root the bridge
      // was started against. Starting a lane in folder 1's worktree on a prompt
      // read from folder 0 is one thing's id used for another, so this refuses.
      folders: ["/home/ada/elsewhere", "/home/ada/project"],
      bridgeWorkspaces: [{ workspaceId: BRIDGE_WORKSPACE, root: BRIDGE_ROOT }],
    },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // The preview is built from folder 0, which is the folder this start is
  // addressed by — the run's package and the resolved folder are one folder.
  assert.deepEqual(
    fake.indexOpens.map((open) => open.root),
    ["/home/ada/elsewhere"],
  );
  // Exactly that folder is asked of the bridge. A later folder's approval is
  // not this lane's answer, so a resolver that walked the open set would ask
  // twice and this test goes red.
  assert.equal(fake.transport.workspaceListCalls(), 1);
  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /no approved workspace for this folder/i,
  );
  // The control plane is never joined: a lane this machine cannot run is not
  // written down first, and nothing is created or launched.
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);
  fake.controller.dispose();
});

test("a lane start refuses when another folder took the previewed one's place", async () => {
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    {
      // Both open roots are approved by the bridge and both are checkouts of
      // the same repository, so the resolver finds an approval for whichever is
      // first and the run's identity check passes either way. Nothing but the
      // shell's own folder guard can refuse this run.
      bridgeWorkspaces: [
        { workspaceId: BRIDGE_WORKSPACE, root: BRIDGE_ROOT },
        { workspaceId: OTHER_BRIDGE_WORKSPACE, root: OTHER_ROOT },
      ],
    },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  // The person opens another folder and the editor puts it first. The previewed
  // folder stays open, so the bridge still approves it and the resolver would
  // still find it — it is simply no longer the folder this run works in.
  fake.openFolderFirst(OTHER_ROOT);

  await fake.run(COMMAND_IDS.startLane);

  // The refusal is the shell's own sentence: one information message, and no
  // warning — the person is not told twice about a run that never started.
  const information = fake.callsOf("showInformation");
  assert.equal(information.length, 1);
  assert.equal(fake.callsOf("showWarning").length, 0);
  assert.match(
    information[0]?.message ?? "",
    /first open folder is no longer the one this preview was built from/i,
  );
  // The bridge is never asked: not for its workspace list, and not for the
  // folder's identity — no bridge call of any kind happened.
  assert.equal(fake.transport.workspaceListCalls(), 0);
  assert.deepEqual(fake.transport.bridgeIds(), []);
  // And nothing was read from the control plane's repository route or joined:
  // the run that would have asked those two was never entered.
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("repository:")),
    false,
  );
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.api.sent.joinBodies.length, 0);
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);

  // Neither folder's path appears in anything said: the guard names the change,
  // not the two directories, and a path in a message is a path in a log.
  const messages = [...fake.callsOf("showInformation"), ...fake.callsOf("showWarning")];
  assert.equal(
    messages.some((call) => call.message.includes("/home/ada")),
    false,
  );
  fake.controller.dispose();
});

test("a lane start does not refuse a folder the host merely spells differently", {
  // What this case is about is the platform folding a path's case, and POSIX
  // does not: there `/a/B` and `/a/b` are two directories, so a folded match
  // would be a refusal-free pass over two genuinely different folders and the
  // sentence this test asserts has no meaning on that platform.
  skip:
    process.platform === "win32"
      ? false
      : "POSIX paths are case-sensitive, so there is no second spelling of one folder to compare",
}, async () => {
  const previewed = "C:\\Repo\\Proj";
  const spelled = "c:\\repo\\proj";
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    {
      folders: [previewed],
      bridgeWorkspaces: [{ workspaceId: BRIDGE_WORKSPACE, root: previewed }],
    },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  // The same folder, reported by the host in another case. The bridge's own
  // containment test accepts this pair, so a guard that refused it would be
  // two rules disagreeing about one fact — and the person would be told to
  // re-preview a folder that did not change.
  fake.openFolderFirst(spelled);

  await fake.run(COMMAND_IDS.startLane);

  const messages = [...fake.callsOf("showInformation"), ...fake.callsOf("showWarning")].map(
    (call) => call.message,
  );
  assert.equal(
    messages.some((message) => /first open folder is no longer/i.test(message)),
    false,
    "a folder the host spells in another case is the folder the preview indexed",
  );
  // And the run went on to the control plane it was refused above.
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    true,
  );
  fake.controller.dispose();
});

test("a lane start asks one folder and refuses once when it resolves nothing", async () => {
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    {
      folders: ["/home/ada/elsewhere", "/home/ada/also-elsewhere"],
      bridgeWorkspaces: [{ workspaceId: BRIDGE_WORKSPACE, root: BRIDGE_ROOT }],
    },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // One folder is resolved — the one the preview used — and the person hears one
  // refusal. The second open folder is neither asked nor blamed: a walk of the
  // set would ask twice, and that walk is what this start must not do.
  assert.equal(fake.transport.workspaceListCalls(), 1);
  const refusals = fake
    .callsOf("showInformation")
    .filter((call) => /no approved workspace for this folder/i.test(call.message));
  assert.equal(refusals.length, 1);
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  fake.controller.dispose();
});

test("a lane start with no folder open refuses before the bridge is asked", async () => {
  const fake = previewSetup({ joinLane: { ok: true, value: JOINED_LANE } });
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  // The person closes the folder after the preview. The start asks the host
  // again, rather than matching a root the preview saw.
  fake.closeWorkspaceFolders();

  await fake.run(COMMAND_IDS.startLane);

  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /Open a workspace folder in the editor before starting a lane/,
  );
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  // Without a folder there is nothing to match, so the bridge is not even asked
  // what it has: the refusal is the editor's state, not the bridge's answer.
  assert.equal(fake.transport.workspaceListCalls(), 0);
  fake.controller.dispose();
});

test("a lane start disposed while the bridge is asked joins nothing and says nothing", async () => {
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    { gateWorkspaceList: true },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  const messagesBefore = fake.callsOf("showInformation").length;

  // The start is in flight: the bridge holds the request and has not answered.
  const starting = fake.run(COMMAND_IDS.startLane);
  await waitFor(
    () => fake.transport.workspaceListCalls() === 1,
    "the lane start asking the bridge for its workspaces",
  );
  // The person closes the window, and only then does the answer arrive.
  fake.controller.dispose();
  fake.transport.releaseWorkspaceList();
  await starting;

  // The awaited read is the last thing a shell that has gone away may act on:
  // the control plane was never joined, no worktree was created and nothing
  // launched, and the refusal that answer would have produced is a message to a
  // surface nobody is looking at.
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("join:")),
    false,
  );
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);
  assert.equal(fake.callsOf("showInformation").length, messagesBefore);
});

test("the configured provider is the one asked, and a machine without it is refused before the join", async () => {
  // No adapter factory is injected: the shell resolves the id through its own
  // registry, so the sentence below names the provider the setting selected. A
  // build that still launched OpenCode for every lane would say `opencode`.
  const fake = previewSetup({}, { providerId: "codex" });
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);

  // The machine is made deterministic rather than described: an empty `PATH` is
  // a machine with no provider on it, whoever is running these tests. The
  // registry read the same object, so the codex adapter resolves nothing.
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    await fake.run(COMMAND_IDS.startLane);
  } finally {
    if (path === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = path;
    }
  }

  // Detection comes before anything is created, which is the whole point: no
  // join body was sent, no worktree was made and nothing launched.
  assert.equal(fake.api.sent.joinBodies.length, 0);
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);
  // The sentence names codex and says what to do about it. It carries no path,
  // no environment value and nothing the adapter said.
  const warning = fake.callsOf("showWarning").at(-1)?.message ?? "";
  assert.match(warning, /codex/);
  assert.match(warning, /not installed/);
  assert.equal(warning.includes("PATH"), false);
  fake.controller.dispose();
});

test("the row follows the run it started: one read when the first event lands, one when it ends", async () => {
  const agent = agentAdapterFactory();
  const fake = previewSetup(
    {
      joinLane: { ok: true, value: JOINED_LANE },
      attach: {
        ok: true,
        value: {
          laneId: JOINED_LANE.laneId,
          sessionId: JOINED_LANE.sessionId,
          worktree: {
            label: "lane",
            branch: "codehaven/session/lane",
            baseCommit: "0123456789abcdef0123456789abcdef01234567",
            state: "ready",
          },
        },
      },
    },
    { approve: true, adapterFactory: agent.factory },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);
  await flush();

  const calls = fake.api.calls;
  const postedAt = calls.indexOf("event:1");
  assert.ok(postedAt >= 0, "the run must post its first event");
  const readsAfterThePost = calls.filter(
    (call, index) => index > postedAt && call === `get:${CONTROL_PLANE_BASE}/sessions`,
  );
  // Two, and only two: one when the first event landed (the row says the lane is
  // running) and one when the stream settled (the row says how it ended). A
  // surface that read per event, or on a timer, would show up here as a third.
  assert.equal(readsAfterThePost.length, 2);
  fake.controller.dispose();
});

test("a run whose events cannot be reported says so once, and never what the server answered", async () => {
  const agent = agentAdapterFactory();
  const fake = previewSetup(
    {
      joinLane: { ok: true, value: JOINED_LANE },
      attach: {
        ok: true,
        value: {
          laneId: JOINED_LANE.laneId,
          sessionId: JOINED_LANE.sessionId,
          worktree: {
            label: "lane",
            branch: "codehaven/session/lane",
            baseCommit: "0123456789abcdef0123456789abcdef01234567",
            state: "ready",
          },
        },
      },
      appendLaneEvent: {
        ok: false,
        failure: { kind: "unavailable", message: "the server could not be reached" },
      },
    },
    { approve: true, adapterFactory: agent.factory },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // The command confirmed the launch before the run's tail settled: it does not
  // wait for a run that lasts as long as the agent works.
  const readyAt = fake.calls.findIndex(
    (call) =>
      call.name === "showInformation" && /running in the lane's worktree/.test(call.message),
  );
  assert.ok(readyAt >= 0, "the launch was never confirmed");

  await flush();

  const warnings = fake.callsOf("showWarning").map((call) => call.message);
  // One fixed sentence, once: not the client's kind sentence, not the failure
  // the route sent back.
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /could not be reported/);
  assert.equal(warnings[0]?.includes("could not be reached"), false);
  assert.equal(warnings[0]?.includes(WORKTREE_PATH), false);

  // The warning came after the confirmation: had the command waited for the
  // run's tail, it would have held the confirmation for the length of the run.
  const warnedAt = fake.calls.findIndex((call) => call.name === "showWarning");
  assert.ok(warnedAt > readyAt);
  fake.controller.dispose();
});

test("a refused join is surfaced as the join phase and creates no worktree", async () => {
  const agent = agentAdapterFactory();
  const fake = previewSetup(
    {
      joinLane: {
        ok: false,
        failure: { kind: "forbidden", message: "this account does not have access to that" },
      },
    },
    { approve: true, adapterFactory: agent.factory },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  const warning = fake.callsOf("showWarning").at(-1)?.message ?? "";
  // The phase is the message: "could not be joined" says nothing was created
  // here, which is the fact a person needs. The client's kind sentence is kept
  // in the result for a caller that shows more.
  assert.match(warning, /could not be joined/);
  assert.match(warning, /nothing was created/);
  assert.equal(
    warning.includes(JOINED_LANE.laneId),
    false,
    "a rejected lane id must not be echoed",
  );
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.api.calls.includes("attach"), false);
  assert.equal(fake.transport.launches().length, 0);
  assert.equal(agent.starts.length, 0);
  fake.controller.dispose();
});

test("a repository refusal reaches the person as the run's own sentence, once", async () => {
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE } },
    { identity: readyIdentity(OTHER_REMOTE) },
  );
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // The run's own sentence, verbatim. `LANE_START_FAILED` is keyed on the lane
  // phases and has no `repository` row, so a shell that did not pass this phase
  // through would hand the person `undefined` — a refusal told with nothing at
  // all — which is why the run's message travels unchanged.
  const warnings = fake.callsOf("showWarning");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.message, REPOSITORY_REFUSED.remote_mismatch);

  // What the refusal costs: the link was read under the tenant's id and the
  // folder's identity was asked under the bridge's — and that is the whole of
  // the traffic. Nothing was joined, created or launched.
  assert.equal(
    fake.api.calls.some((call) => call.startsWith("repository:")),
    true,
  );
  assert.deepEqual(fake.transport.bridgeIds(), [BRIDGE_WORKSPACE]);
  assert.equal(fake.api.sent.joinBodies.length, 0);
  assert.equal(fake.transport.createCalls(), 0);
  assert.equal(fake.transport.launches().length, 0);

  // And neither remote travels. The sentence is the fixed one, so neither the
  // checkout's url nor the linked one appears in anything said (AGENTS.md §5.3).
  const messages = [...fake.callsOf("showInformation"), ...warnings];
  assert.equal(
    messages.some((call) => call.message.includes(OTHER_REMOTE)),
    false,
  );
  assert.equal(
    messages.some((call) => call.message.includes(LINKED.remoteUrl)),
    false,
  );
  fake.controller.dispose();
});

/**
 * The realtime lane stream: what the surface reads, and what it stops reading.
 *
 * The stream is the shell's own client over a body this test writes to, so a
 * frame travels the path a server's bytes would: parse, validate, apply, paint.
 * What is asserted is the behaviour the change exists for — one read on the live
 * path, the two reads on a deployment that has no stream — not that a callback
 * was called.
 */

/** A ticket route that mints, as a deployment with a realtime secret answers. */
const MINTED_TICKET: ApiResult<ApiRealtimeTicket> = {
  ok: true,
  value: { ticket: "ticket-value", expiresAt: "2026-10-24T15:02:00.000Z" },
};

/** The capability frame the server writes before any event. */
const READY_FRAME = `event: ready\ndata: ${JSON.stringify({ lanes: true })}\n\n`;

/** One lane frame, as the server writes it: no `id:`, the cursor in the payload. */
const laneFrame = (input: {
  readonly laneSequence: number;
  readonly type: "session_started" | "session_finished";
  readonly agentState: "running" | "completed";
  readonly agentStatus: "working" | "idle";
}): string =>
  `event: lane\ndata: ${JSON.stringify({
    laneId: PREVIEW_LANE,
    agentStatus: input.agentStatus,
    event: {
      eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      runId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      runSequence: input.laneSequence,
      laneSequence: input.laneSequence,
      type: input.type,
      agentState: input.agentState,
      occurredAt: NOW.toISOString(),
      recordedAt: NOW.toISOString(),
    },
  })}\n\n`;

/** The lanes section's first row, as the surface would paint it. */
const firstLaneRow = (presentation: MissionControlPresentation) => {
  const section = presentation.sections.find((entry) => entry.id === "lanes");
  assert.ok(section !== undefined, "no lanes section was painted");
  const row = section.rows[0];
  assert.ok(row !== undefined, "the lanes section has no row");
  return row;
};

/** The worktree attachment the run's lane expects. */
const ATTACHED_WORKTREE: ApiResult<ApiLaneWorktree> = {
  ok: true,
  value: {
    laneId: JOINED_LANE.laneId,
    sessionId: JOINED_LANE.sessionId,
    worktree: {
      label: "lane",
      branch: "codehaven/session/lane",
      baseCommit: "0123456789abcdef0123456789abcdef01234567",
      state: "ready",
    },
  },
};

test("a live stream moves the row from its frames, and the run reads nothing of its own", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const agent = agentAdapterFactory(gate);
  const stream = createFakeStream();
  const fake = previewSetup(
    {
      joinLane: { ok: true, value: JOINED_LANE },
      attach: ATTACHED_WORKTREE,
      ticket: MINTED_TICKET,
      stream,
    },
    { approve: true, adapterFactory: agent.factory },
  );
  const loads = (): number =>
    fake.api.calls.filter((call) => call === `get:${CONTROL_PLANE_BASE}/sessions`).length;
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);

  // Two reads so far, and neither is the run's: the preview opened the surface
  // and the start read once before it joined anything. The run's own posts are
  // held, so this is the surface as the stream found it.
  assert.equal(loads(), 2);
  await waitFor(() => stream.opens() === 1, "the stream to open");
  const readsBeforeTheFrames = loads();

  // The capability frame and the first event go in together: the row moving
  // proves the stream said it carries lane events, and the snapshot changed
  // rather than the server being asked again.
  stream.write(READY_FRAME);
  stream.write(
    laneFrame({
      laneSequence: 1,
      type: "session_started",
      agentState: "running",
      agentStatus: "working",
    }),
  );
  await waitFor(
    () =>
      firstLaneRow(fake.lastMissionControl()).description.includes(
        "Last event: #1 session_started · running",
      ),
    "the first frame to move the row",
  );
  assert.match(firstLaneRow(fake.lastMissionControl()).label, /working/);
  assert.equal(loads(), readsBeforeTheFrames);

  // The agent's own events now reach the durable route. The stream had already
  // painted them, so neither the first post nor the settle reads anything: the
  // two reads this surface used to make per run are gone.
  release();
  await waitFor(() => fake.api.calls.includes("event:1"), "the run to post its first event");
  await flush();
  await flush();
  assert.equal(loads(), readsBeforeTheFrames);

  stream.write(
    laneFrame({
      laneSequence: 2,
      type: "session_finished",
      agentState: "completed",
      agentStatus: "idle",
    }),
  );
  await waitFor(
    () => firstLaneRow(fake.lastMissionControl()).ending === "completed",
    "the ending frame to move the row",
  );
  assert.match(
    firstLaneRow(fake.lastMissionControl()).description,
    /Last event: #2 session_finished · completed/,
  );
  assert.equal(fake.lastMissionControl().nextAction.id, "lane-completed");
  assert.equal(loads(), readsBeforeTheFrames);
  fake.controller.dispose();
});

test("a deployment with no realtime secret keeps the run's two reads, and says nothing about it", async () => {
  const agent = agentAdapterFactory();
  const fake = previewSetup(
    { joinLane: { ok: true, value: JOINED_LANE }, attach: ATTACHED_WORKTREE },
    { approve: true, adapterFactory: agent.factory },
  );
  // The fake's default ticket answer is `unsupported`, which is what the `501`
  // of a server with no realtime secret becomes. That is a deployment fact, not
  // a failure, and the surface must keep updating the only way it can.
  await flush();

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.openContextPreview);
  await fake.run(COMMAND_IDS.startLane);
  await flush();

  const calls = fake.api.calls;
  const postedAt = calls.indexOf("event:1");
  assert.ok(postedAt >= 0, "the run must post its first event");
  const readsAfterThePost = calls.filter(
    (call, index) => index > postedAt && call === `get:${CONTROL_PLANE_BASE}/sessions`,
  );
  // Two, and only two: one when the first event lands and one when the run
  // settles. The stream was never opened, so these reads are the only thing
  // that moves the row — deleting them here would freeze the surface.
  assert.equal(readsAfterThePost.length, 2);
  assert.equal(calls.includes("ticket"), true);
  assert.equal(calls.includes("stream"), false);
  // Nobody is told: realtime is an enhancement, and its absence is not an error
  // to report to the person watching the run.
  assert.equal(fake.callsOf("showWarning").length, 0);
  fake.controller.dispose();
});

test("signing out closes the lane stream", async () => {
  const stream = createFakeStream();
  const fake = signedIn({ ticket: MINTED_TICKET, stream });
  await flush();

  await fake.run(COMMAND_IDS.openMissionControl);
  await waitFor(() => stream.opens() === 1, "the stream to open");
  assert.equal(stream.closes(), 0);

  await fake.run(COMMAND_IDS.signOut);

  // A stream that outlived its credential would be a socket reading an account
  // that is no longer signed in.
  await waitFor(() => stream.closes() === 1, "the stream to close");
  fake.controller.dispose();
});

/**
 * The incoming-changes command: read the other lanes, ask this machine about
 * each snapshot, paint.
 *
 * The model is `incoming-changes.test.ts` and the read is
 * `incoming-changes-read.test.ts`; what is asserted here is the wiring's own
 * behaviour — which refusals come before the read, what reaches the painter,
 * what a bridge that is not running costs, and what a stale read must not
 * paint.
 */

// Branded, as the read's own suite brands them: `incomingSnapshot` takes a
// `Partial<SnapshotMetadata>`, whose ids are branded, and a branded id is
// assignable to `string`, so the labels and the recorded call names still read.
const OTHER_INCOMING_LANE = "77777777-7777-4777-8777-777777777777" as LaneId;
const OTHER_INCOMING_ACTOR = "88888888-8888-4888-8888-888888888888" as UserId;
const INCOMING_SNAPSHOT_ID = "55555555-5555-4555-8555-555555555555";

/** The lane's short name as the surface labels it: an opaque id, not a path. */
const laneLabel = (laneId: string): string => `lane ${laneId.slice(0, 8)}`;

/** The person's lane and one other, so a read has another lane to ask. */
const controlPlaneBodiesWithTwoLanes = (): Record<string, unknown> => ({
  ...controlPlaneBodies(),
  [`${CONTROL_PLANE_BASE}/sessions/${CONTROL_PLANE_SESSION}/lanes`]: {
    lanes: [
      {
        laneId: PREVIEW_LANE,
        sessionId: CONTROL_PLANE_SESSION,
        actorId: DEVICE_SESSION.userId,
        providerId: "codehaven.local",
        capabilities: ["read"],
        agentStatus: "idle",
        coordinationState: "active",
        joinedAt: "2026-10-24T12:30:00.000Z",
      },
      {
        laneId: OTHER_INCOMING_LANE,
        sessionId: CONTROL_PLANE_SESSION,
        actorId: OTHER_INCOMING_ACTOR,
        providerId: "codehaven.local",
        capabilities: ["read"],
        agentStatus: "idle",
        coordinationState: "active",
        joinedAt: "2026-10-24T12:31:00.000Z",
      },
    ],
  },
});

/** A snapshot another lane published, in the server's own row shape. */
const incomingSnapshot = (over: Partial<SnapshotMetadata> = {}): SnapshotMetadata =>
  ({
    snapshotId: INCOMING_SNAPSHOT_ID,
    workspaceId: WORKSPACE,
    sessionId: CONTROL_PLANE_SESSION,
    laneId: OTHER_INCOMING_LANE,
    baseCommit: "a".repeat(40),
    commit: "b".repeat(40),
    tree: "c".repeat(40),
    ref: "refs/cosession/x/y/z",
    authorId: OTHER_INCOMING_ACTOR,
    deviceId: "99999999-9999-4999-8999-999999999999",
    idempotencyKey: "idem-1",
    createdAt: "2026-10-24T13:00:00.000Z",
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
    resolvedAt: null,
    ...over,
  }) as SnapshotMetadata;

/** A reviewed snapshot: the one state whose row depends on this machine. */
const reviewedSnapshot = (): SnapshotMetadata =>
  incomingSnapshot({ state: "reviewed", reviewedBy: OTHER_INCOMING_ACTOR });

/** An applied snapshot: the result persisted after the bridge merge. */
const appliedSnapshot = (): SnapshotMetadata =>
  incomingSnapshot({
    state: "applied",
    reviewedBy: OTHER_INCOMING_ACTOR,
    appliedLaneId: OTHER_INCOMING_LANE,
    appliedResult: "ok",
  });

/** A signed-in shell whose session holds the person's lane and one other. */
const incomingSetup = (
  script: Parameters<typeof createFakeApi>[0] = {},
  options: NonNullable<Parameters<typeof setup>[0]> = {},
) => {
  const api = createFakeApi({
    gets: controlPlaneBodiesWithTwoLanes(),
    snapshots: { ok: true, value: [incomingSnapshot()] },
    ...script,
  });
  return {
    api,
    ...setup({
      stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
      api,
      ...options,
    }),
  };
};

/** The snapshot reads a run of the command made, by lane. */
const snapshotReads = (calls: readonly string[]): string[] =>
  calls.filter((call) => call.startsWith("snapshots:"));

test("activation paints no incoming changes, and reads no snapshot to paint with", async () => {
  const { callsOf, api, transport, controller } = incomingSetup();
  await flush();

  // A surface that read in the background would turn a view into a poll: the
  // read belongs to the command, exactly as Mission Control's load does. And an
  // unasked read must not spend a git round trip either.
  assert.equal(callsOf("setIncomingChanges").length, 0);
  assert.deepEqual(snapshotReads(api.calls), []);
  assert.equal(transport.diffCalls(), 0);

  controller.dispose();
});

test("opening incoming changes reads every other lane, and never the person's own", async () => {
  const { run, callsOf, api, lastIncomingChanges, transport, controller } = incomingSetup();
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  // Revealed first: a read can take seconds, and the view a person asked for
  // should not wait on the network to appear.
  assert.equal(callsOf("revealIncomingChanges").length, 1);
  assert.deepEqual(snapshotReads(api.calls), [`snapshots:${OTHER_INCOMING_LANE}`]);
  assert.equal(callsOf("setIncomingChanges").length, 1);

  const presentation = lastIncomingChanges();
  assert.equal(presentation.title, "Incoming changes");
  assert.equal(presentation.rows.length, 1);
  // Another member's published work is reviewable, and a row never offers a verb
  // it would refuse: with no bridge running, no diff was asked for and none was
  // invented.
  assert.deepEqual([...(presentation.rows[0]?.verbs ?? [])], ["review"]);
  assert.equal(transport.diffCalls(), 0);
  assert.equal(callsOf("showWarning").length, 0);

  controller.dispose();
});

test("a published row names its lane and its snapshot, and says what to do next", async () => {
  const { run, lastIncomingChanges, controller } = incomingSetup();
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  const presentation = lastIncomingChanges();
  const row = presentation.rows[0];
  assert.equal(
    row?.label,
    `${laneLabel(OTHER_INCOMING_LANE)} · ${INCOMING_SNAPSHOT_ID.slice(0, 8)}`,
  );
  assert.equal(row?.description, "Published — waiting for review");
  assert.equal(presentation.subtitle, "1 from 1 lane");
  // Rows and the empty sentence are mutually exclusive by construction: a row on
  // screen with "no other lane published" beneath it is a contradiction.
  assert.equal(presentation.empty, "");
  assert.equal(presentation.nextAction, "Review a published snapshot to make it applicable.");
  // The verbs point at the ids the surface contributes, and nowhere else.
  assert.deepEqual(presentation.commands, {
    review: "codehaven.reviewSnapshot",
    apply: "codehaven.applySnapshot",
  });

  controller.dispose();
});

test("a reviewed snapshot with no bridge says the bridge is missing, and keeps its row", async () => {
  const { run, callsOf, lastIncomingChanges, transport, controller } = incomingSetup({
    snapshots: { ok: true, value: [reviewedSnapshot()] },
  });
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  const presentation = lastIncomingChanges();
  const row = presentation.rows[0];
  assert.equal(transport.diffCalls(), 0);
  // "Cannot apply here" and "nothing incoming" are different facts. The row
  // stays, the sentence names the missing machine rather than guessing at the
  // snapshot's contents, and the view says nothing about an empty list.
  assert.equal(row?.description, "Reviewed — cannot apply here");
  assert.match(row?.blocked ?? "", /Apply needs the local bridge, which is not running\./);
  assert.deepEqual([...(row?.verbs ?? [])], []);
  assert.equal(presentation.empty, "");
  assert.equal(presentation.rows.length, 1);
  assert.equal(callsOf("showWarning").length, 0);

  controller.dispose();
});

test("a connected bridge reads the diff, and the same snapshot becomes ready to apply", async () => {
  const { run, callsOf, lastIncomingChanges, transport, controller } = incomingSetup({
    snapshots: { ok: true, value: [reviewedSnapshot()] },
  });
  await flush();

  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.openIncomingChanges);

  // The same server row, and the only thing that changed is this machine's
  // answer: the bridge is running, so the diff was read and apply became honest.
  assert.equal(transport.diffCalls(), 1);
  assert.equal(transport.previewCalls(), 1);

  const presentation = lastIncomingChanges();
  const row = presentation.rows[0];
  assert.equal(row?.description, "Ready to apply");
  assert.deepEqual([...(row?.verbs ?? [])], ["apply"]);
  assert.equal(row?.blocked, undefined);
  // Counts and repository-relative names reached the row; no source text did.
  assert.equal(row?.label, `${laneLabel(OTHER_INCOMING_LANE)} · 1 file`);
  assert.match(row?.tooltip ?? "", /src\/incoming\.ts/);
  assert.doesNotMatch(row?.tooltip ?? "", /\/home\/ada/);
  assert.equal(row?.preview, "No conflicts");
  assert.equal(
    presentation.nextAction,
    "Apply a reviewed snapshot to bring its changes into your lane.",
  );
  assert.equal(callsOf("showWarning").length, 0);

  controller.dispose();
});

const incomingCommandRow = {
  id: INCOMING_SNAPSHOT_ID,
  laneId: OTHER_INCOMING_LANE,
  baseCommit: "a".repeat(40),
  commit: "b".repeat(40),
} as const;

test("reviewing a row sends its snapshot identifiers and refreshes the list", async () => {
  const { run, api, callsOf, controller } = incomingSetup();
  await flush();
  await run(COMMAND_IDS.openIncomingChanges);
  await run(COMMAND_IDS.reviewSnapshot, incomingCommandRow);

  assert.deepEqual(api.sent.reviewCalls[0], [
    DEVICE_SESSION.accessToken,
    WORKSPACE,
    CONTROL_PLANE_SESSION,
    OTHER_INCOMING_LANE,
    INCOMING_SNAPSHOT_ID,
  ]);
  assert.equal(snapshotReads(api.calls).length, 2);
  assert.equal(callsOf("setIncomingChanges").length, 2);
  assert.equal(callsOf("showInformation").at(-1)?.message, "Snapshot reviewed.");
  controller.dispose();
});

test("a refused review keeps the current rows and shows the client's fixed sentence", async () => {
  const api = createFakeApi({
    gets: controlPlaneBodiesWithTwoLanes(),
    snapshots: { ok: true, value: [incomingSnapshot()] },
    review: { ok: false, failure: { kind: "unauthorized", message: "Review is unavailable." } },
  });
  const { run, callsOf, lastIncomingChanges, controller } = incomingSetup(
    {
      gets: controlPlaneBodiesWithTwoLanes(),
    },
    { stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" }, api },
  );
  await flush();
  await run(COMMAND_IDS.openIncomingChanges);
  const previousRows = lastIncomingChanges().rows;
  await run(COMMAND_IDS.reviewSnapshot, incomingCommandRow);
  assert.equal(callsOf("setIncomingChanges").length, 1);
  assert.deepEqual(lastIncomingChanges().rows, previousRows);
  assert.equal(callsOf("showWarning").at(-1)?.message, "Review is unavailable.");
  controller.dispose();
});

test("applying a row merges before recording and sends only identifiers and outcome", async () => {
  const operationOrder: string[] = [];
  const api = createFakeApi({
    gets: controlPlaneBodiesWithTwoLanes(),
    snapshots: { ok: true, value: [reviewedSnapshot()] },
    operationOrder,
  });
  const { run, transport, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
    operationOrder,
  });
  await flush();
  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.applySnapshot, incomingCommandRow);

  assert.deepEqual(operationOrder, ["bridge", "record"]);
  assert.deepEqual(transport.applyInputs(), [
    {
      workspaceId: BRIDGE_WORKSPACE,
      sessionId: CONTROL_PLANE_SESSION,
      sourceLaneId: OTHER_INCOMING_LANE,
      targetLaneId: PREVIEW_LANE,
      baseCommit: "a".repeat(40),
      snapshotCommit: "b".repeat(40),
    },
  ]);
  assert.deepEqual(api.sent.applyRecords[0], [
    DEVICE_SESSION.accessToken,
    WORKSPACE,
    CONTROL_PLANE_SESSION,
    OTHER_INCOMING_LANE,
    INCOMING_SNAPSHOT_ID,
    { targetLaneId: PREVIEW_LANE, resultCode: "ok", conflictedPaths: [] },
  ]);
  assert.equal(api.calls.filter((call) => call.startsWith("snapshots:")).length, 1);
  controller.dispose();
});

test("a conflicted apply refreshes and warns with the conflict count", async () => {
  const api = createFakeApi({
    gets: controlPlaneBodiesWithTwoLanes(),
    snapshots: { ok: true, value: [reviewedSnapshot()] },
  });
  const { run, transport, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
    applyResult: { resultCode: "conflicted", conflictedPaths: ["secret/path", "other"] },
  });
  await flush();
  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.applySnapshot, incomingCommandRow);
  assert.equal(transport.applyInputs().length, 1);
  assert.equal(callsOf("setIncomingChanges").length, 1);
  assert.equal(callsOf("showWarning").at(-1)?.message, "Snapshot applied with 2 conflict(s).");
  assert.doesNotMatch(callsOf("showWarning").at(-1)?.message ?? "", /secret\/path/);
  controller.dispose();
});

test("a bridge refusal skips the API apply record", async () => {
  const api = createFakeApi({ gets: controlPlaneBodiesWithTwoLanes() });
  const { run, transport, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
    applyFailure: true,
  });
  await flush();
  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.applySnapshot, incomingCommandRow);
  assert.equal(transport.applyInputs().length, 1);
  assert.equal(api.sent.applyRecords.length, 0);
  assert.equal(
    callsOf("showWarning").at(-1)?.message,
    "The local bridge refused to apply the snapshot.",
  );
  controller.dispose();
});

test("applying without a bridge refuses before the API or merge", async () => {
  const api = createFakeApi({ gets: controlPlaneBodiesWithTwoLanes() });
  const { run, transport, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
  });
  await flush();
  await run(COMMAND_IDS.applySnapshot, incomingCommandRow);
  assert.equal(transport.applyInputs().length, 0);
  assert.equal(api.sent.applyRecords.length, 0);
  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /Connect the local bridge/);
  controller.dispose();
});

test("an API refusal is reported after the local merge", async () => {
  const operationOrder: string[] = [];
  const api = createFakeApi({
    gets: controlPlaneBodiesWithTwoLanes(),
    applyRecord: { ok: false, failure: { kind: "unauthorized", message: "private server body" } },
    operationOrder,
  });
  const { run, transport, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
    operationOrder,
  });
  await flush();
  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.applySnapshot, incomingCommandRow);
  assert.deepEqual(operationOrder, ["bridge", "record"]);
  assert.equal(transport.applyInputs().length, 1);
  assert.equal(
    callsOf("showWarning").at(-1)?.message,
    "The snapshot was merged locally, but the server refused to record it.",
  );
  assert.doesNotMatch(callsOf("showWarning").at(-1)?.message ?? "", /private server body/);
  controller.dispose();
});

test("a refused snapshot read is the client's sentence, and paints no rows", async () => {
  const { run, callsOf, api, transport, controller } = incomingSetup({
    snapshots: {
      ok: false,
      failure: { kind: "unauthorized", message: "the server refused the list" },
    },
  });
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  assert.equal(api.calls.includes(`snapshots:${OTHER_INCOMING_LANE}`), true);
  assert.match(callsOf("showWarning").at(-1)?.message ?? "", /the server refused the list/);
  // Nothing was painted. A row set of zero would say "no other lane published",
  // which is a claim the refusal makes impossible, and the last paint would
  // outlive the credential that earned it.
  assert.equal(callsOf("setIncomingChanges").length, 0);
  assert.equal(transport.diffCalls(), 0);

  controller.dispose();
});

test("an account transition while the read is in flight drops its paint", async () => {
  const gate = defer();
  const { run, callsOf, api, controller } = incomingSetup({
    snapshotsWait: () => gate.promise,
  });
  await flush();

  const opening = run(COMMAND_IDS.openIncomingChanges);
  await waitFor(() => snapshotReads(api.calls).length > 0, "the snapshot read to be in flight");

  await run(COMMAND_IDS.signOut);
  gate.resolve();
  await opening;

  // The read finished, and it belonged to the credential that started it. A
  // signed-out editor showing rows is a surface reading someone else's session.
  assert.equal(callsOf("setIncomingChanges").length, 0);

  controller.dispose();
});

test("signing out repaints a painted incoming list with a signed-out surface", async () => {
  const { run, callsOf, lastIncomingChanges, controller } = incomingSetup();
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);
  assert.equal(callsOf("setIncomingChanges").length, 1);
  // Rows on screen before the sign-out: lane labels, a snapshot id, a timestamp.
  assert.equal(lastIncomingChanges().rows.length, 1);

  await run(COMMAND_IDS.signOut);

  // The same standard the stale read is held to: a signed-out editor showing
  // rows is a surface reading someone else's session. Dropping the in-flight
  // paint is not enough when a completed one is already on screen — the sign-out
  // must replace it with a defined presentation that says nothing was read.
  assert.equal(callsOf("setIncomingChanges").length, 2);
  const presentation = lastIncomingChanges();
  assert.deepEqual([...presentation.rows], []);
  // The shape the surface already understands: `empty` is set exactly when
  // there are no rows, and here it says the read did not happen rather than
  // claiming no lane published.
  assert.notEqual(presentation.empty, "");
  assert.match(presentation.empty, /signed out/);
  assert.doesNotMatch(presentation.empty, /no other lane has published/);
  assert.match(presentation.nextAction, /sign in/i);

  controller.dispose();
});

test("a sign-out that never painted incoming changes paints nothing over the placeholder", async () => {
  const { run, callsOf, api, controller } = incomingSetup();
  await flush();

  await run(COMMAND_IDS.signOut);

  // Before the first read the view's own placeholder is already "nothing was
  // read", and activation must not paint over it: the read belongs to the
  // command. So the sign-out has nothing to erase, and says nothing.
  assert.equal(callsOf("setIncomingChanges").length, 0);
  assert.deepEqual(snapshotReads(api.calls), []);

  controller.dispose();
});

test("opening incoming changes in a build with no server says so, and reads nothing", async () => {
  const { run, callsOf, controller } = setup();

  await run(COMMAND_IDS.openIncomingChanges);

  // The view is revealed — a person asked for it — and the surface says why
  // nothing can be listed, rather than leaving a blank tree to explain itself.
  assert.equal(callsOf("revealIncomingChanges").length, 1);
  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /not connected to a server/);
  assert.equal(callsOf("setIncomingChanges").length, 0);

  controller.dispose();
});

test("opening incoming changes with no credential asks for a sign-in, and reads nothing", async () => {
  const api = createFakeApi({ gets: controlPlaneBodiesWithTwoLanes() });
  const { run, callsOf, controller } = setup({ api });
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  assert.match(
    callsOf("showInformation").at(-1)?.message ?? "",
    /Sign in to see what other lanes published/,
  );
  assert.deepEqual(snapshotReads(api.calls), []);
  assert.equal(callsOf("setIncomingChanges").length, 0);

  controller.dispose();
});

test("opening incoming changes for an account in no workspace asks for an invite, not a sign-in", async () => {
  const api = createFakeApi({ gets: controlPlaneBodiesWithTwoLanes() });
  const { run, callsOf, controller } = setup({ stored: DEVICE_SESSION, api });
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  assert.match(
    callsOf("showInformation").at(-1)?.message ?? "",
    /This account is in no workspace yet/,
  );
  assert.deepEqual(snapshotReads(api.calls), []);

  controller.dispose();
});

test("a session with no lane has no seat to read incoming changes for", async () => {
  const api = createFakeApi({ gets: controlPlaneBodies() });
  const { run, callsOf, controller } = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
  });
  await flush();

  await run(COMMAND_IDS.openIncomingChanges);

  assert.match(
    callsOf("showInformation").at(-1)?.message ?? "",
    /no lane yet, so there is no lane to receive changes/,
  );
  assert.deepEqual(snapshotReads(api.calls), []);
  assert.equal(callsOf("setIncomingChanges").length, 0);

  controller.dispose();
});

test("publishing a snapshot without an owned lane refuses before the bridge is asked", async () => {
  const { run, callsOf, transport, controller } = signedIn();
  await flush();
  await run(COMMAND_IDS.connectBridge);
  await run(COMMAND_IDS.publishSnapshot);
  assert.equal(transport.workspaceListCalls(), 0);
  assert.match(callsOf("showInformation").at(-1)?.message ?? "", /no snapshot was created/);
  controller.dispose();
});

const localSnapshot = (): SnapshotMetadata => ({
  snapshotId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as SnapshotMetadata["snapshotId"],
  workspaceId: BRIDGE_WORKSPACE,
  sessionId: CONTROL_PLANE_SESSION as SnapshotMetadata["sessionId"],
  laneId: PREVIEW_LANE as LaneId,
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  commit: "123456789abcdef0123456789abcdef012345678",
  tree: "223456789abcdef0123456789abcdef012345678",
  ref: "refs/cosession/session/lane/snapshot",
  authorId: DEVICE_SESSION.userId as SnapshotMetadata["authorId"],
  deviceId: DEVICE_SESSION.deviceId as SnapshotMetadata["deviceId"],
  idempotencyKey: "snapshot:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  createdAt: "2026-10-24T12:30:00.000Z",
  state: "local",
  reviewedBy: null,
  appliedLaneId: null,
  appliedResult: null,
  resolvedAt: null,
});

const snapshotPublishSetup = (publishRefused = false, pushRefused = false) => {
  const order: string[] = [];
  const api = createFakeApi({ gets: controlPlaneBodiesWithLane() });
  const fake = setup({
    stored: { ...DEVICE_SESSION, workspaceId: WORKSPACE, role: "editor" },
    api,
  });
  const metadata = localSnapshot();
  Object.assign(fake.transport.client, {
    createSnapshot: async (input: SnapshotCreatePayload): Promise<SnapshotCreateResult> => {
      order.push("create");
      return {
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.laneId,
        metadata: {
          ...metadata,
          snapshotId: input.snapshotId,
          sessionId: input.sessionId,
          laneId: input.laneId,
          baseCommit: input.baseCommit,
          authorId: input.authorId,
          deviceId: input.deviceId,
          idempotencyKey: input.idempotencyKey,
        },
        resultCode: "ok",
      };
    },
    pushSnapshot: async (input: SnapshotPushPayload): Promise<SnapshotPushResult> => {
      order.push("push");
      if (pushRefused) throw new Error("untrusted bridge detail");
      return { ...input, ref: metadata.ref, resultCode: "ok" };
    },
  });
  Object.assign(api.client, {
    publishSnapshot: async (
      _token: string,
      _workspace: string,
      _session: string,
      _lane: string,
      _payload: SnapshotPublishPayload,
    ) => {
      order.push("publish");
      return publishRefused
        ? {
            ok: false as const,
            failure: { kind: "unavailable" as const, message: "untrusted API detail" },
          }
        : { ok: true as const, value: metadata };
    },
  });
  return { ...fake, api, order };
};

test("publishing creates, pushes and then publishes snapshot metadata", async () => {
  const fake = snapshotPublishSetup();
  await flush();
  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.publishSnapshot);
  assert.deepEqual(fake.order, ["create", "push", "publish"]);
  assert.match(fake.callsOf("showInformation").at(-1)?.message ?? "", /12345678 to origin/);
  fake.controller.dispose();
});

test("a refused push never publishes snapshot metadata", async () => {
  const fake = snapshotPublishSetup(false, true);
  await flush();
  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.publishSnapshot);
  assert.deepEqual(fake.order, ["create", "push"]);
  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /created locally, but could not be pushed/,
  );
  fake.controller.dispose();
});

test("a refused metadata publish keeps and names the pushed local snapshot", async () => {
  const fake = snapshotPublishSetup(true);
  await flush();
  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.publishSnapshot);
  assert.deepEqual(fake.order, ["create", "push", "publish"]);
  assert.match(
    fake.callsOf("showInformation").at(-1)?.message ?? "",
    /created and pushed, but its metadata could not be published/,
  );
  assert.doesNotMatch(fake.callsOf("showInformation").at(-1)?.message ?? "", /untrusted/);
  fake.controller.dispose();
});

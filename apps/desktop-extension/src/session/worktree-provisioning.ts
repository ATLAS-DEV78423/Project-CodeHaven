import type {
  LaneWorktreeMetadata,
  WorkspaceId,
  WorktreeCreatePayload,
  WorktreeCreateResult,
  WorktreeListResult,
} from "@codehaven/contracts";
import type { ApiClient } from "./api-client.ts";

/** The bridge facts needed by the provisioning seam. */
export type WorktreeProvisionBridge = {
  readonly createWorktree: (input: WorktreeCreatePayload) => Promise<WorktreeCreateResult>;
  readonly listWorktrees: (workspaceId: WorkspaceId) => Promise<WorktreeListResult>;
};

/** A route-independent success/failure result accepted from an API adapter. */
export type MetadataAttachmentResult = { readonly ok: true } | { readonly ok: false };

/** The context received from the session/lane control plane. */
export type ProvisionLaneWorktreeInput = WorktreeCreatePayload & {
  readonly bridge: WorktreeProvisionBridge;
  /** Persists only the safe lane metadata; it never receives the local path. */
  readonly attachMetadata: (
    metadata: LaneWorktreeMetadata,
  ) => Promise<void> | Promise<MetadataAttachmentResult>;
};

/** A created worktree retained for an explicit cleanup or recovery action. */
export type RetainedWorktree = {
  readonly workspaceId: WorktreeCreateResult["workspaceId"];
  readonly sessionId: WorktreeCreateResult["sessionId"];
  readonly laneId: WorktreeCreateResult["laneId"];
  readonly metadata: WorktreeCreateResult["metadata"];
  readonly path: WorktreeCreateResult["path"];
};

export type WorktreeProvisionFailurePhase = "create" | "verification" | "attachment";

export type WorktreeProvisionResult =
  | {
      readonly ok: true;
      readonly readiness: "ready";
      readonly metadata: LaneWorktreeMetadata;
      /** This is bridge-local and must not be passed to `attachMetadata`. */
      readonly path: WorktreeCreateResult["path"];
    }
  | {
      readonly ok: false;
      readonly phase: "verification" | "attachment";
      readonly message: string;
      readonly retainedWorktree: RetainedWorktree;
    }
  | {
      readonly ok: false;
      readonly phase: "create";
      readonly message: string;
    };

export type WorktreeProvisionFailure = Extract<WorktreeProvisionResult, { readonly ok: false }>;

/** The explicit handoff a future adapter uses as its launch cwd. */
export type LaneStartHandoff = {
  /**
   * The tenant's workspace id, for the control plane. A UUID the server minted,
   * and the only workspace value that may enter an API request.
   */
  readonly apiWorkspaceId: string;
  /**
   * The bridge's own id for the root this lane was created in, for every later
   * bridge call this run makes. The two ids are different namespaces: the bridge
   * mints a UUID per approved `--workspace` root and refuses one it did not mint.
   */
  readonly bridgeWorkspaceId: WorkspaceId;
  readonly sessionId: WorktreeCreateResult["sessionId"];
  readonly laneId: WorktreeCreateResult["laneId"];
  readonly metadata: LaneWorktreeMetadata;
  /** Bridge-local absolute path; this value must never enter API metadata. */
  readonly cwd: WorktreeCreateResult["path"];
};

export type PrepareLaneStartResult =
  | { readonly ok: true; readonly readiness: "ready"; readonly handoff: LaneStartHandoff }
  | { readonly ok: false; readonly provision: WorktreeProvisionFailure };

/**
 * Inputs for the route-independent lane-start preparation handoff.
 *
 * The worktree payload arrives split rather than whole: the bridge is addressed
 * by the id it minted for this root, and the attachment by the tenant's id. A
 * single `workspaceId` here is what made the first bridge call of every lane
 * start fail, so this type cannot express one.
 */
export type PrepareLaneStartInput = Omit<WorktreeCreatePayload, "workspaceId"> & {
  /** The tenant's workspace id: the attachment route's address. */
  readonly apiWorkspaceId: string;
  /** The bridge's id for the root holding this folder: every bridge call's address. */
  readonly bridgeWorkspaceId: WorkspaceId;
  readonly bridge: WorktreeProvisionBridge;
  readonly client: Pick<ApiClient, "attachLaneWorktree">;
  readonly accessToken: string;
};

const CREATION_FAILED = "the local worktree could not be created";
const VERIFICATION_FAILED = "the local worktree could not be verified";
const ATTACHMENT_FAILED = "the lane worktree metadata could not be attached";

const retained = (created: WorktreeCreateResult): RetainedWorktree => ({
  workspaceId: created.workspaceId,
  sessionId: created.sessionId,
  laneId: created.laneId,
  metadata: created.metadata,
  path: created.path,
});

const isAbsoluteLocalPath = (value: string): boolean =>
  value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\");

/**
 * Compare the bridge's create response with a second bridge-local listing.
 *
 * The listing is deliberately the authority for verification: the API callback
 * is not involved until the bridge has confirmed the branch, base and exact
 * local path. The path never crosses this callback boundary.
 *
 * The label is not a verification input. The bridge derives it (Ruling 17), so
 * it is an answer rather than a fact the caller could check the answer against;
 * comparing it would re-introduce the coupling that orphaned a worktree every
 * time the two ends of one lane spelled it differently. What is checked is the
 * part of a worktree that is not derived from a name: the path, the branch, the
 * base commit and the state.
 */
const verified = (
  input: ProvisionLaneWorktreeInput,
  created: WorktreeCreateResult,
  listed: WorktreeListResult,
): boolean => {
  if (
    created.workspaceId !== input.workspaceId ||
    created.sessionId !== input.sessionId ||
    created.laneId !== input.laneId ||
    created.resultCode !== "ok" ||
    !isAbsoluteLocalPath(created.path) ||
    created.metadata.baseCommit !== input.baseCommit ||
    created.metadata.state !== "ready"
  ) {
    return false;
  }

  if (listed.workspaceId !== input.workspaceId) {
    return false;
  }

  const matches = listed.worktrees.filter(
    (worktree) => worktree.sessionId === input.sessionId && worktree.laneId === input.laneId,
  );
  const local = matches[0];
  return (
    matches.length === 1 &&
    local !== undefined &&
    local.path === created.path &&
    local.metadata.branch === created.metadata.branch &&
    local.metadata.baseCommit === input.baseCommit &&
    local.metadata.state === "ready"
  );
};

/**
 * Create and bind one managed worktree for one lane.
 *
 * This function has no shared-checkout input or fallback path. A created local
 * worktree is intentionally left in place when verification or metadata
 * attachment fails; recovery is an explicit later operation.
 */
export const provisionLaneWorktree = async (
  input: ProvisionLaneWorktreeInput,
): Promise<WorktreeProvisionResult> => {
  let created: WorktreeCreateResult;
  try {
    created = await input.bridge.createWorktree({
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      laneId: input.laneId,
      baseCommit: input.baseCommit,
    });
  } catch {
    return { ok: false, phase: "create", message: CREATION_FAILED };
  }

  let listed: WorktreeListResult;
  try {
    listed = await input.bridge.listWorktrees(input.workspaceId);
  } catch {
    return {
      ok: false,
      phase: "verification",
      message: VERIFICATION_FAILED,
      retainedWorktree: retained(created),
    };
  }

  if (!verified(input, created, listed)) {
    return {
      ok: false,
      phase: "verification",
      message: VERIFICATION_FAILED,
      retainedWorktree: retained(created),
    };
  }

  // Keep this object intentionally closed: no path, session id, lane id or
  // other bridge fact is allowed to become API metadata.
  const apiMetadata: LaneWorktreeMetadata = {
    label: created.metadata.label,
    branch: created.metadata.branch,
    baseCommit: created.metadata.baseCommit,
    state: created.metadata.state,
  };
  try {
    const attached = await input.attachMetadata(apiMetadata);
    if (attached !== undefined && attached.ok === false) {
      return {
        ok: false,
        phase: "attachment",
        message: ATTACHMENT_FAILED,
        retainedWorktree: retained(created),
      };
    }
  } catch {
    return {
      ok: false,
      phase: "attachment",
      message: ATTACHMENT_FAILED,
      retainedWorktree: retained(created),
    };
  }

  return {
    ok: true,
    readiness: "ready",
    metadata: apiMetadata,
    path: created.path,
  };
};

/**
 * Prepare a lane for a future agent adapter.
 *
 * The product has no lane-start UI or provider composition root yet, so this is
 * the narrow route-independent handoff: the caller receives a bridge-local cwd
 * only after create, bridge-local verification, and authenticated metadata
 * attachment all succeed. A caller cannot obtain a launchable checkout from a
 * failed result and there is deliberately no shared-checkout fallback.
 */
export const prepareLaneStart = async (
  input: PrepareLaneStartInput,
): Promise<PrepareLaneStartResult> => {
  const provision = await provisionLaneWorktree({
    workspaceId: input.bridgeWorkspaceId,
    sessionId: input.sessionId,
    laneId: input.laneId,
    baseCommit: input.baseCommit,
    bridge: input.bridge,
    attachMetadata: async (metadata) => {
      const attached = await input.client.attachLaneWorktree(
        input.accessToken,
        input.apiWorkspaceId,
        input.sessionId,
        input.laneId,
        metadata,
      );
      return attached.ok ? { ok: true } : { ok: false };
    },
  });

  if (!provision.ok) {
    return { ok: false, provision };
  }
  return {
    ok: true,
    readiness: "ready",
    handoff: {
      apiWorkspaceId: input.apiWorkspaceId,
      bridgeWorkspaceId: input.bridgeWorkspaceId,
      sessionId: input.sessionId,
      laneId: input.laneId,
      metadata: provision.metadata,
      cwd: provision.path,
    },
  };
};

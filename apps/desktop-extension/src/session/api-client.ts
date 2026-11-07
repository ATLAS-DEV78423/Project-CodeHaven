import { type AgentStartMemoryPackage, MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import {
  type AgentCapabilities,
  canonicalRemoteUrlSchema,
  contextManifestSchema,
  excludedContextEntrySchema,
  type LaneCapabilityResult,
  type LaneEventEnvelope,
  type LaneEventReplay,
  type LaneId,
  type LaneWorktreeMetadata,
  laneCapabilityResultSchema,
  laneEventRecordSchema,
  laneEventReplaySchema,
  laneWorktreeMetadataSchema,
  memoryManifestEntrySchema,
  providerIdSchema,
  repositoryBranchSchema,
  type SessionId,
  type SnapshotMetadata,
  type SnapshotPublishPayload,
  snapshotListResultSchema,
  snapshotResultSchema,
  type WorkspaceRole,
} from "@codehaven/contracts";

/**
 * The API client the editor uses.
 *
 * WHY THIS IS NOT IN THE BRIDGE
 *
 * The bridge is local IPC for Git and process launch; it never leaves the machine.
 * This client talks to a server over the network with a credential, which is a
 * different channel with a different threat model. Putting the two in one place
 * would mean one place that has to get both right.
 *
 * THREE RULES, EACH WITH A TEST
 *
 * **The token travels in one place: the `Authorization` header.** Not in a query
 * string (proxy logs, browser history, `Referer`), not in a path (server logs), not
 * in an error message (bug reports), not in a thrown exception (crash reporters).
 * A failure carries a fixed sentence and a kind, never the request.
 *
 * **A path cannot leave the configured origin.** `get` takes a path and resolves it
 * against the base URL, then refuses anything whose origin differs — `//evil.example`
 * and `https://evil.example/x` both resolve elsewhere, and a client that would send a
 * bearer token to whatever a caller typed is a token exfiltration primitive.
 *
 * **A failure is typed, and the caller decides what to say.** "The server refused the
 * credential" and "the server could not be reached" lead to different next actions,
 * and a client that collapses them into one `Error` string forces every caller to
 * parse prose.
 *
 * WHAT IT DOES NOT DO
 *
 * No retry, no queue, no caching. A retry policy belongs to whatever owns the
 * credential's lifetime (`credential.ts` refreshes once, then signs out), and a
 * client that retried on its own would multiply a server's rate limiter by the number
 * of call sites.
 */

/** A device session, as the API issues it. */
export type ApiSession = {
  readonly deviceId: string;
  readonly userId: string;
  /**
   * `null` until the device is bound to a workspace.
   *
   * One shape before and after `select`, deliberately: a client that had to parse
   * two bodies would have two places to get wrong.
   */
  readonly workspaceId: string | null;
  readonly role: WorkspaceRole | null;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessExpiresAt: string;
  readonly refreshExpiresAt: string;
};

/** One workspace the caller belongs to, as `GET /v1/me` reports it. */
export type ApiWorkspace = {
  readonly workspaceId: string;
  readonly name: string;
  readonly role: WorkspaceRole;
};

/** What `GET /v1/me` reports about the caller. */
export type ApiMe = {
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly workspaces: readonly ApiWorkspace[];
};

/**
 * What the client tells the server before an agent starts.
 *
 * `freshness` is opaque here on purpose: only the machine with the checkout can
 * check an anchor, so the client computes it and the client is the only party
 * that could be wrong about it. This type says "an array of whatever the
 * freshness check produced", not "an array this client can interpret".
 *
 * `removedMemoryIds` is what the person struck out of the preview. It travels
 * with the request so the server renders the prompt without those memories —
 * otherwise the preview and the prompt would be derived from different lists.
 */
export type AgentStartRequest = {
  readonly sessionId: string;
  readonly laneId: string;
  readonly userPrompt: string;
  readonly sessionGoal?: string;
  readonly freshness: readonly unknown[];
  readonly removedMemoryIds?: readonly string[];
};

export type ApiFailureKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "invalid"
  | "unavailable"
  | "malformed"
  | "unsupported";

/** A failure the caller can act on, and a sentence it may show. */
export type ApiFailure = {
  readonly kind: ApiFailureKind;
  readonly message: string;
};

export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: ApiFailure };

/** The safe part of a lane response after worktree metadata is attached. */
export type ApiLaneWorktree = {
  readonly laneId: string;
  readonly sessionId: string;
  readonly worktree: LaneWorktreeMetadata;
};

/**
 * The safe part of a lane response after a join.
 *
 * The route answers a larger lane DTO; the desktop client keeps the identity and
 * the two states it draws, and drops everything else. `capabilities` is an
 * echoed request field, and `joinedAt` is the server's clock, so neither is
 * retained here.
 */
export type ApiLane = {
  readonly laneId: LaneId;
  readonly sessionId: SessionId;
  readonly providerId: string;
  readonly agentStatus: string;
  readonly coordinationState: string;
};

/**
 * The repository a workspace is linked to, as the route answers it.
 *
 * `remoteUrl` is canonical by schema: the bridge canonicalizes before a
 * remote ever leaves the machine, and the wire schema refuses anything that
 * is not its own canonical form. That is what lets the lane start compare
 * this value to the checkout's identity with plain equality and no second
 * normalizer (AGENTS.md §5.1). The confirmation provenance — `confirmedAt`,
 * `confirmedBy`, `confirmedHead` — is dropped: nothing this build draws
 * reads the server's clock or a user id, and the comparison that refuses a
 * lane needs only the identity.
 */
export type ApiWorkspaceRepository = {
  readonly remoteUrl: string;
  readonly defaultBranch: string;
};

/**
 * What a join sends: the lane's identity and a capability set.
 *
 * A capability set is a closed boolean shape, so a prompt, a transcript or a
 * path cannot be expressed here; the route accepts nothing else.
 */
export type JoinLaneRequest = {
  readonly laneId: LaneId;
  readonly providerId: string;
  readonly capabilities: AgentCapabilities;
};

/**
 * What the server stamped on a stored lane event.
 *
 * The envelope echo is dropped: the caller already holds it, and the only two
 * facts it does not are the lane cursor and the server's clock.
 */
export type ApiLaneEventAck = {
  readonly laneSequence: number;
  readonly recordedAt: string;
};

/**
 * The short-lived credential the realtime stream connects with.
 *
 * A ticket is a separate, workspace-scoped, two-minute credential, not the
 * device token: it is minted immediately before a connection and never cached.
 * `expiresAt` is the server's clock, kept only so a caller can see the lifetime
 * it was given.
 */
export type ApiRealtimeTicket = {
  readonly ticket: string;
  readonly expiresAt: string;
};

/**
 * The lane-scoped capability the message routes are reached with.
 *
 * Derived from the contract's own result type rather than re-declared: the
 * contract's index exports the result that carries the capability, and a
 * second copy of the shape is a second thing to keep in step with it.
 */
export type LaneCapability = LaneCapabilityResult["capability"];

export type ApiClient = {
  /**
   * The server root this client is bound to.
   *
   * The MCP server an agent pulls its messages through has to reach the same
   * server this client reaches, so the address is a fact the run needs and
   * this client already holds. It is published without credentials: a URL with
   * a password in it is a secret, and this value is written into a file
   * another program reads.
   */
  readonly baseUrl: string;
  readonly signIn: (credentials: {
    readonly email: string;
    readonly password: string;
  }) => Promise<ApiResult<ApiSession>>;
  readonly me: (accessToken: string) => Promise<ApiResult<ApiMe>>;
  /** Binds the device to a workspace. The same access token then carries it. */
  readonly selectWorkspace: (
    accessToken: string,
    workspaceId: string,
  ) => Promise<ApiResult<{ readonly workspaceId: string; readonly role: WorkspaceRole }>>;
  readonly refresh: (refreshToken: string) => Promise<ApiResult<ApiSession>>;
  readonly signOut: (accessToken: string) => Promise<ApiResult<{ readonly signedOut: true }>>;
  /** An authenticated GET. `path` is resolved against the base URL and cannot escape it. */
  readonly get: (accessToken: string, path: string) => Promise<ApiResult<unknown>>;
  /**
   * The agent-start package: the prompt a fresh agent is given, the manifest of
   * what it was offered, and the memories the server withheld.
   */
  readonly agentStart: (
    accessToken: string,
    workspaceId: string,
    body: AgentStartRequest,
  ) => Promise<ApiResult<AgentStartMemoryPackage>>;
  /**
   * Reads the repository this workspace is linked to, or `null` when nothing
   * is linked.
   *
   * The lane start asks before it joins: this answer and the bridge's
   * `git.identity` are the two halves of "the checkout a lane runs in is the
   * repository the workspace means". A `null` is a complete answer the person
   * can act on — link the repository — not a missing value to guess at.
   */
  readonly readWorkspaceRepository: (
    accessToken: string,
    workspaceId: string,
  ) => Promise<ApiResult<{ readonly repository: ApiWorkspaceRepository | null }>>;
  /** Attaches bridge-verified metadata; the response never carries a local path. */
  readonly attachLaneWorktree: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    metadata: LaneWorktreeMetadata,
  ) => Promise<ApiResult<ApiLaneWorktree>>;
  /**
   * Joins a lane, and reports the lane's safe identity and states.
   *
   * The body is the three fields the route accepts; the device token travels in
   * the `Authorization` header and nowhere else.
   */
  readonly joinLane: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    lane: JoinLaneRequest,
  ) => Promise<ApiResult<ApiLane>>;
  /**
   * Appends one durable lane event, and reports where it landed.
   *
   * The envelope is the body and carries its own idempotency key: the route is
   * idempotent by `eventId`, so a retry is the same stored event and answers
   * `201` again with the same `laneSequence` rather than an error.
   */
  readonly appendLaneEvent: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    envelope: LaneEventEnvelope,
  ) => Promise<ApiResult<ApiLaneEventAck>>;
  /**
   * Reads one lane's durable events after a cursor.
   *
   * One request and one answer: no polling loop, no cache, no subscription. A
   * refresh is the caller's business. `after` is exclusive, and the page is
   * parsed by the contract's replay schema, so a body this build cannot read is
   * `malformed` rather than a half-page the surface would paint.
   */
  readonly readLaneEvents: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    after: number,
  ) => Promise<ApiResult<LaneEventReplay>>;
  /**
   * Reads one lane's snapshots, newest first.
   *
   * `limit` is a request, not a clamp: the route's own `SNAPSHOT_PAGE_LIMIT`
   * stays the ceiling, so a caller that asks for more than the server allows
   * gets the server's page rather than a second number agreed here. Omitted, the
   * route's default applies. The page is parsed by the contract's list schema, so
   * a row this build cannot read — including one missing its review and apply
   * evidence — is `malformed` rather than a row the surface would paint as "no
   * reviewer".
   */
  readonly readSnapshots: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    limit?: number,
  ) => Promise<ApiResult<readonly SnapshotMetadata[]>>;
  readonly publishSnapshot: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    snapshot: SnapshotPublishPayload,
  ) => Promise<ApiResult<SnapshotMetadata>>;
  /**
   * Records that this device reviewed a snapshot.
   *
   * No body: the reviewer is the authenticated device, and the route accepts
   * nothing else — a body that could name a reviewer could approve a snapshot on
   * someone else's behalf.
   */
  readonly reviewSnapshot: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    snapshotId: string,
  ) => Promise<ApiResult<SnapshotMetadata>>;
  /**
   * Records that the target lane applied a snapshot locally.
   *
   * The body is the outcome the target lane observed: the lane it landed in,
   * what the merge did, and which paths conflicted. The commits and the base are
   * not repeated — the server already stores them from the publish, and a body
   * that could restate them is a body that could disagree with the row.
   */
  readonly recordSnapshotApply: (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    sourceLaneId: string,
    snapshotId: string,
    body: {
      readonly targetLaneId: string;
      readonly resultCode: "ok" | "conflicted";
      readonly conflictedPaths: readonly string[];
    },
  ) => Promise<ApiResult<SnapshotMetadata>>;
  /**
   * Mints the credential the realtime stream connects with.
   *
   * The ordinary device token authenticates the mint and travels in the
   * `Authorization` header; no body is sent, because everything the ticket
   * asserts comes from the authenticated device. A deployment with no signing
   * key answers `501`, which is `unsupported` — the server declining to mint a
   * forgeable ticket, not an error to report.
   */
  readonly mintRealtimeTicket: (accessToken: string) => Promise<ApiResult<ApiRealtimeTicket>>;
  /**
   * Mints the credential the lane's own MCP server calls the message routes
   * with.
   *
   * The same shape as the realtime ticket: the device token authenticates the
   * mint and travels in the `Authorization` header, and no body is sent —
   * everything the capability asserts comes from the authenticated device and
   * the lane it is asked about. The answer is the contract's own
   * `laneCapabilityResultSchema`, so a body this build cannot read is
   * `malformed` rather than a capability half-populated.
   */
  readonly mintLaneCapability: (
    accessToken: string,
    apiWorkspaceId: string,
    laneId: string,
  ) => Promise<ApiResult<{ readonly capability: LaneCapability }>>;
  /**
   * Opens the workspace event stream and hands back the live response.
   *
   * The response is deliberately not read here: it is meant to stay open, and
   * every helper that parses a body would wait for the end of a stream that
   * ends only when the connection does. The ticket travels in the
   * `Authorization` header — never in the URL, which lands in a proxy log.
   */
  readonly openEventStream: (input: {
    readonly ticket: string;
    readonly workspaceId: string;
    /** The activity cursor a reconnect resumes from. */
    readonly lastEventId?: string;
    readonly signal: AbortSignal;
  }) => Promise<ApiResult<Response>>;
};

/** The sentence a caller may show for each kind. Fixed, so nothing leaks through. */
const MESSAGE: Readonly<Record<ApiFailureKind, string>> = {
  unauthorized: "the server refused the credential",
  forbidden: "this account does not have access to that",
  not_found: "the server does not have that",
  rate_limited: "too many attempts; try again shortly",
  invalid: "the server rejected the request",
  unavailable: "the server could not be reached",
  malformed: "the server answered with something this build cannot read",
  unsupported: "this server does not support that feature",
};

const failure = (kind: ApiFailureKind): { readonly ok: false; readonly failure: ApiFailure } => ({
  ok: false,
  failure: { kind, message: MESSAGE[kind] },
});

const ROLES: readonly WorkspaceRole[] = ["owner", "editor", "commenter", "viewer"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/**
 * The session body, validated field by field.
 *
 * Nothing is spread: a body that is not the shape this build knows is `malformed`,
 * not a half-populated credential. `workspaceId` and `role` are the two fields that
 * are legitimately `null` before a workspace is selected, and they are accepted as
 * `null` explicitly rather than by omission — a missing key is a different answer.
 */
const parseSession = (value: unknown): ApiSession | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const deviceId = asString(value.deviceId);
  const userId = asString(value.userId);
  const accessToken = asString(value.accessToken);
  const refreshToken = asString(value.refreshToken);
  const accessExpiresAt = asString(value.accessExpiresAt);
  const refreshExpiresAt = asString(value.refreshExpiresAt);

  if (
    deviceId === undefined ||
    userId === undefined ||
    accessToken === undefined ||
    refreshToken === undefined ||
    accessExpiresAt === undefined ||
    refreshExpiresAt === undefined
  ) {
    return undefined;
  }

  const workspaceId = value.workspaceId === null ? null : asString(value.workspaceId);
  const role =
    value.role === null
      ? null
      : ROLES.includes(value.role as WorkspaceRole)
        ? (value.role as WorkspaceRole)
        : undefined;

  if (workspaceId === undefined || role === undefined) {
    return undefined;
  }

  return {
    deviceId,
    userId,
    workspaceId,
    role,
    accessToken,
    refreshToken,
    accessExpiresAt,
    refreshExpiresAt,
  };
};

const parseMe = (value: unknown): ApiMe | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const userId = asString(value.userId);
  if (userId === undefined) {
    return undefined;
  }
  const workspaceId = value.workspaceId === null ? null : asString(value.workspaceId);
  if (workspaceId === undefined || !Array.isArray(value.workspaces)) {
    return undefined;
  }

  const workspaces: ApiWorkspace[] = [];
  for (const row of value.workspaces) {
    if (!isObject(row)) {
      return undefined;
    }
    const id = asString(row.workspaceId);
    const name = asString(row.name);
    const role = ROLES.includes(row.role as WorkspaceRole)
      ? (row.role as WorkspaceRole)
      : undefined;
    if (id === undefined || name === undefined || role === undefined) {
      return undefined;
    }
    workspaces.push({ workspaceId: id, name, role });
  }

  return { userId, workspaceId, workspaces };
};

/**
 * The agent-start package, checked by the contract's own schemas.
 *
 * Each half is validated by the schema that defines it rather than by hand: the
 * manifest, the memory entries and the excluded list are three separate claims,
 * and a package whose prompt is readable while its excluded list is not would
 * reach the preview saying "nothing was withheld" when the truth is "this build
 * could not read what was withheld". That is the one error this surface cannot
 * afford, so the whole package is `malformed` if any part of it is.
 *
 * `promptVersion` is compared, not merely read. It is the version of the prose
 * the package carries, and this build knows one: a package from a version it
 * does not know would be rendered as if it were the one it does.
 */
const parseAgentStart = (value: unknown): AgentStartMemoryPackage | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const promptVersion = asString(value.promptVersion);
  const renderedInstructions = asString(value.renderedInstructions);
  const promptHash = asString(value.promptHash);
  if (
    promptVersion !== MEMORY_PROMPT_VERSION ||
    renderedInstructions === undefined ||
    promptHash === undefined
  ) {
    return undefined;
  }

  const approvedMemory = memoryManifestEntrySchema.array().safeParse(value.approvedMemory);
  const contextManifest = contextManifestSchema.safeParse(value.contextManifest);
  const excluded = excludedContextEntrySchema.array().safeParse(value.excluded);
  if (!approvedMemory.success || !contextManifest.success || !excluded.success) {
    return undefined;
  }

  return {
    promptVersion,
    renderedInstructions,
    approvedMemory: approvedMemory.data,
    contextManifest: contextManifest.data,
    promptHash,
    excluded: excluded.data,
  };
};

/**
 * Read the linked-repository answer: `{ repository: <link> | null }`.
 *
 * Each half is checked by the contract's own schemas — the canonical-remote
 * refine and the branch shape — so a raw remote that skipped the bridge's
 * canonicalization is `malformed` here rather than a string about to be
 * compared, unequal-by-spelling, against a canonical one. `null` is the
 * present key with a null value: "nothing is linked" is an answer, and a body
 * without the key is not one this build can read.
 */
const parseRepositoryAnswer = (
  value: unknown,
): { repository: ApiWorkspaceRepository | null } | undefined => {
  if (!isObject(value) || !("repository" in value)) {
    return undefined;
  }
  if (value.repository === null) {
    return { repository: null };
  }
  const link = value.repository;
  if (!isObject(link)) {
    return undefined;
  }
  const remoteUrl = canonicalRemoteUrlSchema.safeParse(link.remoteUrl);
  const defaultBranch = repositoryBranchSchema.safeParse(link.defaultBranch);
  if (!remoteUrl.success || !defaultBranch.success) {
    return undefined;
  }
  return { repository: { remoteUrl: remoteUrl.data, defaultBranch: defaultBranch.data } };
};

/**
 * Read only the lane identity and metadata needed by the provisioning handoff.
 *
 * The route returns a larger lane DTO, but the desktop client deliberately does
 * not retain or expose unrelated fields here. The strict metadata schema also
 * rejects an absolute `path` if a server ever tried to put one on this route.
 */
const parseLaneWorktree = (
  value: unknown,
  expectedSessionId: string,
  expectedLaneId: string,
): ApiLaneWorktree | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const sessionId = asString(value.sessionId);
  const laneId = asString(value.laneId);
  const worktree = laneWorktreeMetadataSchema.safeParse(value.worktree);
  if (
    sessionId === undefined ||
    laneId === undefined ||
    sessionId !== expectedSessionId ||
    laneId !== expectedLaneId ||
    !worktree.success
  ) {
    return undefined;
  }
  return { sessionId, laneId, worktree: worktree.data };
};

/**
 * Read only the lane identity and states this build draws after a join.
 *
 * The lane must be the one that was asked for: a response naming another
 * session or lane is `malformed`, not a lane this editor silently joined. The
 * provider is checked against the known set, so an unknown provider is refused
 * here rather than painted on the lane surface.
 */
const parseJoinedLane = (
  value: unknown,
  expectedSessionId: string,
  expectedLaneId: string,
): ApiLane | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const laneId = asString(value.laneId);
  const sessionId = asString(value.sessionId);
  const provider = providerIdSchema.safeParse(value.providerId);
  const agentStatus = asString(value.agentStatus);
  const coordinationState = asString(value.coordinationState);
  if (
    laneId === undefined ||
    sessionId === undefined ||
    !provider.success ||
    agentStatus === undefined ||
    coordinationState === undefined ||
    laneId !== expectedLaneId ||
    sessionId !== expectedSessionId
  ) {
    return undefined;
  }
  return {
    laneId: laneId as LaneId,
    sessionId: sessionId as SessionId,
    providerId: provider.data,
    agentStatus,
    coordinationState,
  };
};

/**
 * Read the two facts the server added, and refuse an answer about another event.
 *
 * A first delivery and a retry are answered identically — `201` and the stored
 * row — so nothing here distinguishes them, and nothing should: `laneSequence`
 * is the server's cursor, and a retry reporting the one the first store
 * allocated is what makes a duplicate harmless. The echoed envelope is checked
 * by the contract's own schema rather than by hand, and its id is compared with
 * the one sent: an answer about a different event is not this delivery's result.
 */
const parseLaneEventAck = (
  value: unknown,
  expectedEventId: string,
): ApiLaneEventAck | undefined => {
  const record = laneEventRecordSchema.safeParse(value);
  if (!record.success || record.data.eventId !== expectedEventId) {
    return undefined;
  }
  return { laneSequence: record.data.laneSequence, recordedAt: record.data.recordedAt };
};

/**
 * Read the two strings a minted ticket carries, and nothing else.
 *
 * The ticket's interior is deliberately not inspected: it is a credential this
 * client cannot verify, and a client that parsed it would be asserting a
 * structure only the signer can honour. `expiresAt` is checked to be a date,
 * because a lifetime that is not an instant is a body this build cannot read.
 */
const parseMintedTicket = (value: unknown): ApiRealtimeTicket | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const ticket = asString(value.ticket);
  const expiresAt = asString(value.expiresAt);
  if (ticket === undefined || expiresAt === undefined || Number.isNaN(Date.parse(expiresAt))) {
    return undefined;
  }
  return { ticket, expiresAt };
};

/** The status code's meaning, as a kind. */
const kindOfStatus = (status: number): ApiFailureKind | undefined => {
  if (status === 400) return "invalid";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  // `501` is a refusal, not a fault: the server declines a feature it was not
  // configured for (no realtime signing key, no credential store). Collapsed
  // into `unavailable` it would read as "try again"; collapsed into `malformed`
  // it would read as "the server answered nonsense". Both are wrong, and the
  // caller's next step — keep polling, do not surface a failure — depends on
  // telling them apart.
  if (status === 501) return "unsupported";
  if (status >= 500) return "unavailable";
  return undefined;
};

export type ApiClientOptions = {
  /** The server root, e.g. `http://127.0.0.1:8787`. */
  readonly baseUrl: string;
  /** Injected so a test can observe the request, and so a caller can reuse one. */
  readonly fetch?: typeof globalThis.fetch;
  /** A hung request blocks a command, and the editor has no cancel. */
  readonly timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Create a client bound to one server.
 *
 * The base URL is parsed once: a caller that passes something that is not an
 * absolute `http(s)` URL gets a thrown error at construction, because every request
 * this client makes would otherwise be a bug found later.
 */
export const createApiClient = (options: ApiClientOptions): ApiClient => {
  const base = new URL(options.baseUrl);
  if (base.protocol !== "http:" && base.protocol !== "https:") {
    throw new Error("the API base URL must be http or https");
  }
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  /**
   * The base, published without credentials.
   *
   * A URL may carry a password, and this value is written into the file an
   * agent's messaging server reads: the credential belongs in the header, not
   * in an address on disk.
   */
  const publicBase = ((): string => {
    const copy = new URL(base.href);
    copy.username = "";
    copy.password = "";
    return copy.href.replace(/\/+$/, "");
  })();

  /**
   * One request, and the failure it produced.
   *
   * `path` is resolved against the base and checked: a path that escapes the origin
   * is refused before any header is attached.
   */
  const request = async (input: {
    readonly method: "GET" | "POST";
    readonly path: string;
    readonly accessToken?: string;
    readonly body?: unknown;
  }): Promise<
    { readonly status: number; readonly body: unknown } | { readonly failure: ApiFailure }
  > => {
    let url: URL;
    try {
      url = new URL(input.path, base);
    } catch {
      return { failure: { kind: "invalid", message: MESSAGE.invalid } };
    }
    if (url.origin !== base.origin) {
      // A token that follows a caller-supplied URL is a token sent to whoever the
      // caller names. The refusal happens here, before the header exists.
      return { failure: { kind: "invalid", message: MESSAGE.invalid } };
    }

    const headers: Record<string, string> = { accept: "application/json" };
    if (input.accessToken !== undefined) {
      headers.authorization = `Bearer ${input.accessToken}`;
    }
    if (input.body !== undefined) {
      headers["content-type"] = "application/json";
    }

    let response: Response;
    try {
      response = await doFetch(url, {
        method: input.method,
        headers,
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      // A refused connection, a DNS failure and a timeout are one answer to the
      // caller: nothing was learned about the server's state.
      return { failure: { kind: "unavailable", message: MESSAGE.unavailable } };
    }

    const kind = kindOfStatus(response.status);
    if (kind !== undefined) {
      // The body is not read. A server's error body can echo the request, and the
      // request contains the token; the status is the whole answer the caller needs.
      void response.body?.cancel();
      return { failure: { kind, message: MESSAGE[kind] } };
    }
    if (!response.ok) {
      void response.body?.cancel();
      return { failure: { kind: "malformed", message: MESSAGE.malformed } };
    }

    try {
      return { status: response.status, body: await response.json() };
    } catch {
      return { failure: { kind: "malformed", message: MESSAGE.malformed } };
    }
  };

  /** One request whose body is parsed by `parse`, or `malformed`. */
  const requestParsed = async <T>(
    input: Parameters<typeof request>[0],
    parse: (value: unknown) => T | undefined,
  ): Promise<ApiResult<T>> => {
    const answer = await request(input);
    if ("failure" in answer) {
      return { ok: false, failure: answer.failure };
    }
    const parsed = parse(answer.body);
    return parsed === undefined ? failure("malformed") : { ok: true, value: parsed };
  };

  /** A snapshot verb: both answer `{ snapshot }` and both refuse with a reason. */
  const snapshotVerb = (
    accessToken: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResult<SnapshotMetadata>> =>
    requestParsed({ method: "POST", path, accessToken, body }, (value) => {
      const parsed = snapshotResultSchema.safeParse(value);
      return parsed.success ? parsed.data.snapshot : undefined;
    });

  return {
    baseUrl: publicBase,

    signIn: (credentials) =>
      requestParsed({ method: "POST", path: "/v1/auth/sign-in", body: credentials }, parseSession),

    me: (accessToken) => requestParsed({ method: "GET", path: "/v1/me", accessToken }, parseMe),

    selectWorkspace: (accessToken, workspaceId) =>
      requestParsed(
        {
          method: "POST",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/select`,
          accessToken,
        },
        (value) => {
          if (!isObject(value)) {
            return undefined;
          }
          const selected = asString(value.workspaceId);
          const role = ROLES.includes(value.role as WorkspaceRole)
            ? (value.role as WorkspaceRole)
            : undefined;
          return selected === undefined || role === undefined
            ? undefined
            : { workspaceId: selected, role };
        },
      ),

    refresh: (refreshToken) =>
      requestParsed(
        { method: "POST", path: "/v1/auth/refresh", body: { refreshToken } },
        parseSession,
      ),

    signOut: (accessToken) =>
      requestParsed({ method: "POST", path: "/v1/auth/sign-out", accessToken }, (value) =>
        isObject(value) && value.signedOut === true ? { signedOut: true as const } : undefined,
      ),

    get: async (accessToken, path) => {
      const answer = await request({ method: "GET", path, accessToken });
      return "failure" in answer
        ? { ok: false, failure: answer.failure }
        : { ok: true, value: answer.body };
    },

    agentStart: (accessToken, workspaceId, body) =>
      requestParsed(
        {
          method: "POST",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/memory/agent-start`,
          accessToken,
          body,
        },
        parseAgentStart,
      ),

    readWorkspaceRepository: (accessToken, workspaceId) =>
      requestParsed(
        {
          method: "GET",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/repository`,
          accessToken,
        },
        parseRepositoryAnswer,
      ),

    attachLaneWorktree: (accessToken, workspaceId, sessionId, laneId, metadata) =>
      requestParsed(
        {
          method: "POST",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/worktree`,
          accessToken,
          // Keep this object closed: the local path is bridge-local and must
          // never cross the API boundary.
          body: {
            label: metadata.label,
            branch: metadata.branch,
            baseCommit: metadata.baseCommit,
            state: metadata.state,
          },
        },
        (value) => parseLaneWorktree(value, sessionId, laneId),
      ),

    joinLane: (accessToken, workspaceId, sessionId, lane) =>
      requestParsed(
        {
          method: "POST",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes`,
          accessToken,
          // The route accepts exactly these three fields: no prompt, no path,
          // no local state. The capability set is the closed shape the contract
          // defines, so nothing private can be expressed here.
          body: {
            laneId: lane.laneId,
            providerId: lane.providerId,
            capabilities: lane.capabilities,
          },
        },
        (value) => parseJoinedLane(value, sessionId, lane.laneId),
      ),

    appendLaneEvent: (accessToken, workspaceId, sessionId, laneId, envelope) =>
      requestParsed(
        {
          method: "POST",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/events`,
          accessToken,
          // The envelope is the body, unchanged: it is already the closed wire
          // shape, and its `eventId` is the idempotency key the route stores by.
          body: envelope,
        },
        (value) => parseLaneEventAck(value, envelope.eventId),
      ),

    readLaneEvents: (accessToken, workspaceId, sessionId, laneId, after) =>
      requestParsed(
        {
          method: "GET",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/events?after=${after}`,
          accessToken,
        },
        // The contract's replay schema is the whole page: the records, the
        // cursor, the lane's highest sequence and the server's "am I done".
        (value) => {
          const page = laneEventReplaySchema.safeParse(value);
          return page.success ? page.data : undefined;
        },
      ),

    readSnapshots: (accessToken, workspaceId, sessionId, laneId, limit) =>
      requestParsed(
        {
          method: "GET",
          path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots${limit === undefined ? "" : `?limit=${limit}`}`,
          accessToken,
        },
        (value) => {
          const page = snapshotListResultSchema.safeParse(value);
          return page.success ? page.data.snapshots : undefined;
        },
      ),

    publishSnapshot: (accessToken, workspaceId, sessionId, laneId, snapshot) =>
      snapshotVerb(
        accessToken,
        `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots`,
        snapshot,
      ),

    reviewSnapshot: (accessToken, workspaceId, sessionId, laneId, snapshotId) =>
      snapshotVerb(
        accessToken,
        `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots/${encodeURIComponent(snapshotId)}/review`,
      ),

    // The source lane, not the target: the snapshot lives under the lane that
    // published it, and the lane it landed in travels in the body.
    recordSnapshotApply: (accessToken, workspaceId, sessionId, sourceLaneId, snapshotId, body) =>
      snapshotVerb(
        accessToken,
        `/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(sourceLaneId)}/snapshots/${encodeURIComponent(snapshotId)}/apply`,
        body,
      ),

    // No body: the workspace comes from the token's binding, and a body would be
    // ignored by the route anyway.
    mintRealtimeTicket: (accessToken) =>
      requestParsed(
        { method: "POST", path: "/v1/realtime/ticket", accessToken },
        parseMintedTicket,
      ),

    // No body: the lane is named in the path, the workspace in the path, and
    // everything the capability asserts comes from the authenticated device.
    // The answer is the contract's own schema, so a body this build cannot
    // read is `malformed` rather than a capability half-populated.
    mintLaneCapability: (accessToken, apiWorkspaceId, laneId) =>
      requestParsed(
        {
          method: "POST",
          path: `/v1/workspaces/${encodeURIComponent(apiWorkspaceId)}/lanes/${encodeURIComponent(laneId)}/capability`,
          accessToken,
        },
        (value) => {
          const capability = laneCapabilityResultSchema.safeParse(value);
          return capability.success ? capability.data : undefined;
        },
      ),

    openEventStream: async (input) => {
      let url: URL;
      try {
        url = new URL(`/v1/workspaces/${encodeURIComponent(input.workspaceId)}/events`, base);
      } catch {
        return failure("invalid");
      }
      if (url.origin !== base.origin) {
        // Same rule as every other path: the credential is attached only after
        // the destination is known to be the configured server.
        return failure("invalid");
      }

      const headers: Record<string, string> = {
        accept: "text/event-stream",
        authorization: `Bearer ${input.ticket}`,
      };
      if (input.lastEventId !== undefined) {
        headers["last-event-id"] = input.lastEventId;
      }

      let response: Response;
      try {
        // No `AbortSignal.timeout`: a stream is meant to stay open, and the
        // caller's signal is what ends it. `request()` cannot be reused here for
        // exactly that reason, and because it asks for JSON.
        response = await doFetch(url, { headers, signal: input.signal });
      } catch {
        return failure("unavailable");
      }

      const kind = kindOfStatus(response.status);
      if (kind !== undefined) {
        // The body is not read: an error body can echo the request, and the
        // status is the whole answer a caller needs.
        void response.body?.cancel();
        return failure(kind);
      }
      if (!response.ok || response.body === null) {
        void response.body?.cancel();
        return failure("unavailable");
      }
      return { ok: true, value: response };
    },
  };
};

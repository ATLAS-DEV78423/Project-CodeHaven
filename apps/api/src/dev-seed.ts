// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so process resolves.
/// <reference types="node" />
import { randomUUID } from "node:crypto";
import type { LaneId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import { createAuditRecorder } from "./audit.ts";
import { createCollaborationSessionService } from "./collaboration-sessions.ts";
import { createAccountService } from "./credentials/accounts.ts";
import { normalizeEmail, type RecordingEmailPort } from "./credentials/email.ts";
import { OTP_LENGTH } from "./credentials/otp.ts";
import { createArgon2Hasher } from "./credentials/password.ts";
import type {
  AccountPort,
  AuditPort,
  ChallengePort,
  CredentialPort,
  LanePort,
  MembershipPort,
  MembershipWritePort,
  RepositoryLinkPort,
  SessionPort,
  WorkspacePort,
} from "./ports.ts";

/**
 * The development seed: one account, one workspace, one open session, one lane.
 *
 * WHY THIS EXISTS, AND WHAT IT IS NOT
 *
 * A person cannot sign in to watch a run today for two reasons that are both
 * deliberate product decisions, not defects: `credentials/email.ts` is a
 * recorder with no provider behind it, so no account can be verified outside a
 * test, and nothing in the client posts to `…/sessions`, so no session exists to
 * watch. The first watched run needs both, and inventing an email provider or a
 * session-creation UI inside this slice would delay the loop for features the
 * loop does not test.
 *
 * So this is a development path, not a bypass. It writes through the same
 * services the API serves from — `createAccountService` for the account,
 * `createCollaborationSessionService` for the session — and it refuses outright
 * when `NODE_ENV` is `production`. It adds no table, no route and no rule.
 *
 * THE CODE IS NEVER TYPED, PRINTED OR PASSED IN
 *
 * The verification code is read back out of the recording delivery port the
 * seed is given, in this process, from the message the account service just
 * sent. It is not a log line, an argument, or a return value: nothing outside
 * this function ever sees it, and the assertions in `test/dev-seed.test.ts`
 * compare against the recorder rather than a literal, so a failure cannot print
 * a live code either.
 */

/** The address the seed owns. Fixed, so a runbook can name it without a log line. */
export const DEVELOPMENT_SEED_EMAIL = "dev@codehaven.local";

/** The workspace the seed creates. */
const SEED_WORKSPACE_NAME = "Codehaven development";

/**
 * The repository identity the seeded workspace is linked to.
 *
 * Canonical form, as `contracts/repository.ts` defines it: `host/path`, no
 * scheme and no userinfo. Nothing reads it back except a member's own checkout,
 * which will disagree and re-confirm — that is the ordinary repository-link
 * flow, exercised rather than bypassed.
 */
const SEED_REPOSITORY = {
  remoteUrl: "github.com/codehaven/development",
  defaultBranch: "main",
} as const;

/**
 * The base commit every lane in the seeded session starts from.
 *
 * A placeholder, and knowingly so: the seed cannot know which commit a person's
 * checkout is at, and a session needs a base before it can be opened. It is a
 * 40-hex object id because the domain requires one; a lane started from it will
 * fail to find that commit, which is the honest outcome of a session nobody
 * grounded in a real repository.
 */
const SEED_BASE_COMMIT = "0".repeat(40);

/** The session's bounded shared goal. */
const SEED_GOAL = "the first watched run";

/**
 * Refused when the seed is asked for in production.
 *
 * The message names the mode and nothing else. An error message is not a place
 * to keep a credential: the address, the password and the one-time code are all
 * in scope at the point this is thrown, and none of them appears here.
 */
export class DevelopmentSeedRefused extends Error {
  constructor() {
    super("the development seed refuses to run when NODE_ENV is production");
    this.name = "DevelopmentSeedRefused";
  }
}

/**
 * The ports the seed writes through.
 *
 * The same stores the server is composed with, and no others: an account's three
 * stores, the workspace and membership pair, the repository link, and the
 * session's three. There is no `email` here — the delivery port is a separate
 * argument, because the seed must both send into it and read back out of it.
 */
export type DevelopmentSeedPorts = {
  readonly accounts: AccountPort;
  readonly credentials: CredentialPort;
  readonly challenges: ChallengePort;
  readonly workspaces: WorkspacePort;
  readonly membershipWrites: MembershipWritePort;
  readonly memberships: MembershipPort;
  readonly repositoryLinks: RepositoryLinkPort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly audit: AuditPort;
};

export type DevelopmentSeedInput = {
  readonly ports: DevelopmentSeedPorts;
  readonly email: RecordingEmailPort;
  readonly password: string;
  /**
   * Accepted for the call shape the plan names, and deliberately unused.
   *
   * The code is read from the delivery port inside this function. A caller that
   * could supply it would be a caller that re-implemented the challenge round
   * trip, and the seed would then be verifying a value nobody sent.
   */
  readonly otp?: string;
  /** Defaults to `process.env`. The only variable read is `NODE_ENV`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * The commit the seeded session starts from.
   *
   * A person's checkout HEAD, supplied by whoever runs the seed: the server has
   * no checkout and cannot guess one. Absent means the placeholder below, which
   * the bridge's preflight will refuse — the honest outcome of a session nobody
   * grounded in a real repository.
   */
  readonly baseCommit?: string;
};

/** What the seed produced: enough to sign in, and the ids to watch. */
export type SeededDevelopment = {
  readonly email: string;
  readonly password: string;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  /** The lane the preview and the start will name. */
  readonly laneId: LaneId;
};

/** The subject the account service sends, and the body it wraps the code in. */
const OTP_IN_MAIL = new RegExp(`code is (\\d{${OTP_LENGTH}})`);

/**
 * The verification code the delivery port carried, newest first.
 *
 * Reading the recorder is the whole of "no email provider": the port is an array
 * by design (`credentials/email.ts`), and the message it holds is the message a
 * person would have received. `undefined` means nothing was delivered, which is
 * a refusal at the call site rather than a guessed code here.
 */
const verificationCodeFrom = (delivered: RecordingEmailPort, to: string): string | undefined => {
  for (let index = delivered.sent.length - 1; index >= 0; index -= 1) {
    const message = delivered.sent[index];
    if (message === undefined || message.to !== to) {
      continue;
    }
    const match = OTP_IN_MAIL.exec(message.body);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return undefined;
};

/**
 * Create the account, the workspace and the open session, or reuse them, or refuse.
 *
 * The order is the contract. Production is refused before the first read, so a
 * refusal leaves no account, no mail and no session behind; then the account is
 * registered and verified through the real service; then the workspace its owner
 * membership hangs off; then the session, opened by the same service the session
 * routes call.
 *
 * THE SECOND RUN (Task 3b)
 *
 * The seed is idempotent. When the address is already registered it reuses the
 * account, its seeded workspace, its open seed session and that session's live
 * lane — returning the FIRST run's ids, so the lines `main.ts` prints are the
 * lines `dev.mjs` parses, unchanged. Reuse never mints a second set, and it
 * never rotates the password: the caller supplies the password that already
 * opens the account, and the seed proves that claim by signing in with it.
 * An account that exists without its seeded workspace is a broken half-state,
 * reported as one — not papered over with a second workspace beside it.
 *
 * THE BASE COMMIT MOVES (Task 3c)
 *
 * The session is reused only when its stored base commit is the one this call
 * was given. A session opened at a commit the checkout has moved past cannot
 * start a lane — the bridge's preflight refuses it with `stale_base` — so the
 * seed opens a new session and lane at the current base and leaves the old
 * session where it is. Sessions are append-only, and the port has no update
 * precisely because inventing one for a dev fixture would be the wrong layer.
 *
 * The refusal messages name states, never values: no address, no password, no
 * code appears in any of them (AGENTS.md §5.3).
 */
export const seedDevelopment = async (input: DevelopmentSeedInput): Promise<SeededDevelopment> => {
  const env = input.env ?? process.env;
  if (env.NODE_ENV === "production") {
    throw new DevelopmentSeedRefused();
  }

  const { ports, email } = input;
  const now = (): Date => new Date();
  const audit = createAuditRecorder({ port: ports.audit, now });

  const accounts = createAccountService({
    accounts: ports.accounts,
    credentials: ports.credentials,
    challenges: ports.challenges,
    // The one hasher the server uses: registration and verification both write
    // through it, so the seeded credential is the credential a route writes.
    passwords: createArgon2Hasher(),
    email,
    now,
    // A per-run key, and it never leaves this function: the seed issues the
    // challenge and consumes it here, so the key does not have to agree with the
    // running server's. It is a secret either way, so it is not logged.
    hmacKey: randomUUID(),
  });

  const address = normalizeEmail(DEVELOPMENT_SEED_EMAIL);
  const registered = await accounts.register({ email: address, password: input.password });
  const isNewAccount = registered.status === "ok";
  let userId: UserId;
  if (isNewAccount) {
    userId = registered.account.userId;

    const code = verificationCodeFrom(email, address);
    if (code === undefined) {
      throw new Error(
        "the development seed could not read a verification code from the delivered mail",
      );
    }
    const verified = await accounts.verifyEmail({ email: address, code });
    if (verified.status === "rejected") {
      throw new Error("the development seed could not verify the account it just registered");
    }
  } else if (registered.code === "email-taken") {
    // Reuse. The account exists — read it back through the one lookup the
    // service itself used — and the password on this call must be the one that
    // opens it. It is not rotated: `dev.mjs` keeps the password of the run
    // that created the account, and a mismatch is a refusal, not a repair.
    const existing = await ports.accounts.findByNormalizedEmail(address);
    if (existing === undefined) {
      throw new Error(
        "the development seed found the account already registered but could not read it back",
      );
    }
    userId = existing.userId;
    const signedIn = await accounts.signIn({ email: address, password: input.password });
    if (signedIn.status === "rejected") {
      throw new Error(
        "the development seed found the account already registered and the supplied password does not open it: seed-credential-mismatch",
      );
    }
  } else {
    // The remaining codes are `invalid-email` and `weak-password` — the
    // service's closed vocabulary, which names no value.
    throw new Error(`the development seed could not register the account: ${registered.code}`);
  }

  const knownWorkspaces = await ports.workspaces.listWorkspacesForUser(userId);
  const existingWorkspace = knownWorkspaces.find(
    (workspace) => workspace.name === SEED_WORKSPACE_NAME,
  );
  let workspaceId: WorkspaceId;
  if (existingWorkspace !== undefined) {
    workspaceId = existingWorkspace.workspaceId;
  } else if (!isNewAccount) {
    // The half-state the brief forbids fabricating past: the account is there
    // and its seeded workspace is not. Creating one here would put a second
    // workspace next to whatever this account really has.
    throw new Error(
      "the development seed found the account already registered without its seeded workspace: seed-workspace-missing",
    );
  } else {
    workspaceId = randomUUID() as WorkspaceId;
    await ports.workspaces.createWorkspace({
      workspaceId,
      name: SEED_WORKSPACE_NAME,
      ownerUserId: userId,
    });
    await ports.membershipWrites.addMembership({ userId, workspaceId, role: "owner" });
    // The same two audit rows the workspace route writes, for the same reason: a
    // seeded workspace that left no trail would read as one nobody created.
    await audit.record({
      workspaceId,
      actorUserId: userId,
      action: "workspace.create",
      targetType: "workspace",
      targetId: workspaceId,
      metadata: { name: SEED_WORKSPACE_NAME },
    });

    await ports.repositoryLinks.saveRepositoryLink({
      workspaceId,
      remoteUrl: SEED_REPOSITORY.remoteUrl,
      defaultBranch: SEED_REPOSITORY.defaultBranch,
      confirmedBy: userId,
      confirmedAt: now().toISOString(),
      confirmedHead: null,
    });
    await audit.record({
      workspaceId,
      actorUserId: userId,
      action: "repository.link",
      targetType: "repository",
      metadata: {
        remoteUrl: SEED_REPOSITORY.remoteUrl,
        defaultBranch: SEED_REPOSITORY.defaultBranch,
        replaced: false,
      },
    });
  }

  // The session service, not a direct `sessions.createSession`: it reads the
  // owner membership, validates the goal and the base commit through the domain,
  // writes the creator as the first participant, and audits. A second writer
  // here would be a second definition of "a session is valid".
  const sessions = createCollaborationSessionService({
    sessions: ports.sessions,
    lanes: ports.lanes,
    memberships: ports.memberships,
    audit,
    now,
  });

  const knownSessions = await ports.sessions.listSessions(workspaceId);
  // The base this run is asking for, resolved and checked before the reuse
  // decision — a stored session is compared against it, not overwritten by it.
  const baseCommit = input.baseCommit ?? SEED_BASE_COMMIT;
  // A 40-hex object id, checked here because the domain would refuse it later
  // and the refusal would name a value nobody can act on. Never echoed.
  if (!/^[0-9a-f]{40}$/.test(baseCommit)) {
    throw new Error("the development seed needs a 40-hex base commit");
  }
  // THE BASE COMMIT IS PART OF THE IDENTITY (Task 3c).
  //
  // `SessionPort` has no update, and sessions are append-only: the stored
  // session keeps the commit it was opened at. That is not a cosmetic detail —
  // the lane start sends the session's stored base
  // (`apps/desktop-extension/src/shell/activate.ts:1325`) and the bridge's
  // worktree preflight refuses any base that is not the checkout's HEAD
  // (`apps/local-agent-bridge/src/commands/worktree.ts:373`, `stale_base`). So a
  // session whose base has moved is a session this run cannot start a lane in,
  // and handing it back would make the second `pnpm dev` come up looking fine
  // and then refuse at the first Run. It stays as the history a session is, and
  // this run opens a new one at the base it was given.
  const existingSession = knownSessions.find(
    (session) =>
      session.goal === SEED_GOAL && session.state === "open" && session.baseCommit === baseCommit,
  );
  let sessionId: SessionId;
  if (existingSession !== undefined) {
    sessionId = existingSession.sessionId;
  } else {
    sessionId = randomUUID() as SessionId;
    const created = await sessions.createSession({
      actorUserId: userId,
      workspaceId,
      sessionId,
      goal: SEED_GOAL,
      baseCommit,
    });
    if (!created.ok) {
      throw new Error(`the development seed could not open a session: ${created.reason}`);
    }
  }

  // One lane, joined through the service the route calls, so the preview and the
  // start have something to name. Nothing in the product creates a first lane
  // today: `startLane` joins the lane the preview showed, and a session with none
  // can neither be previewed nor started, so a seeded session without a lane is a
  // session nobody can use.
  //
  // The claim is the one this build's client sends (`UNWIRED_LANE_PROVIDER`): the
  // generic provider with every capability false. Declaring an agent's capabilities
  // here would claim an observation nobody made.
  const knownLanes = await ports.lanes.listLanes(workspaceId, sessionId);
  const existingLane = knownLanes.find((lane) => lane.leftAt === undefined);
  let laneId: LaneId;
  if (existingLane !== undefined) {
    laneId = existingLane.laneId;
  } else {
    laneId = randomUUID() as LaneId;
    const joined = await sessions.joinLane({
      actorUserId: userId,
      workspaceId,
      sessionId,
      laneId,
      providerId: "generic",
      capabilities: {
        structuredEvents: false,
        approvals: false,
        cancellation: false,
        resume: false,
        hooks: false,
        modelSelection: false,
        transcriptExport: false,
        localOnly: true,
        memoryContext: false,
        structuredMemoryProposals: false,
      },
    });
    if (!joined.ok) {
      throw new Error(`the development seed could not join a lane: ${joined.reason}`);
    }
  }

  return { email: address, password: input.password, workspaceId, sessionId, laneId };
};

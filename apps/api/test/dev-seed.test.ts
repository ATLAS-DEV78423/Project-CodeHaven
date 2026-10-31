import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryMembershipPort } from "../src/adapters/memory.ts";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../src/adapters/memory-credentials.ts";
import {
  createMemoryAuditPort,
  createMemoryMembershipWritePort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createMemoryWorkspacePort } from "../src/adapters/memory-workspaces.ts";
import { createAccountService } from "../src/credentials/accounts.ts";
import { createRecordingEmailPort, type RecordingEmailPort } from "../src/credentials/email.ts";
import { OTP_LENGTH } from "../src/credentials/otp.ts";
import { createArgon2Hasher } from "../src/credentials/password.ts";
import {
  DEVELOPMENT_SEED_EMAIL,
  DevelopmentSeedRefused,
  seedDevelopment,
} from "../src/dev-seed.ts";

/**
 * The development seed's gate.
 *
 * The seed exists because a person cannot otherwise obtain an account (there is
 * no email delivery) or a session (no client creates one). So this suite proves
 * the two things a seed must be: enough to sign in and watch, and nothing at all
 * in production.
 *
 * The verification code is never written down here. It is read back out of the
 * recorder the seed itself was given — `codeFromMail` — and compared against what
 * a person would receive, so a failure message can never print a live code.
 */

const PASSWORD = "correct horse battery";
const HMAC_KEY = "dev-seed-test-otp-hmac-key";
const OTP_IN_MAIL = new RegExp(`code is (\\d{${OTP_LENGTH}})`);

/** The code the delivery port carried, read the way a person reads their mail. */
const codeFromMail = (mail: RecordingEmailPort, to: string): string | undefined => {
  for (let index = mail.sent.length - 1; index >= 0; index -= 1) {
    const message = mail.sent[index];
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
 * The same store wiring `createApiServer` gets, built from the memory adapters.
 *
 * `accounts` is an `AccountService` — the service the sign-in route builds — so
 * the assertion is "the seeded account signs in", not "the row exists".
 */
const setup = () => {
  const memberships = createMemoryMembershipPort();
  const membershipWrites = createMemoryMembershipWritePort(memberships.memberships);
  const audit = createMemoryAuditPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();
  const workspaces = createMemoryWorkspacePort({ memberships: memberships.memberships });
  const accountsPort = createMemoryAccountPort();
  const credentials = createMemoryCredentialPort();
  const challenges = createMemoryChallengePort();
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const mail = createRecordingEmailPort();

  const ports = {
    accounts: accountsPort,
    credentials,
    challenges,
    workspaces,
    membershipWrites,
    memberships,
    repositoryLinks,
    sessions,
    lanes,
    audit,
  };

  const signIn = createAccountService({
    accounts: accountsPort,
    credentials,
    challenges,
    passwords: createArgon2Hasher(),
    email: mail,
    now: () => new Date(),
    hmacKey: HMAC_KEY,
  });

  return {
    ports,
    mail,
    signIn,
    stores: {
      accounts: accountsPort.accounts,
      credentials: credentials.credentials,
      memberships: memberships.memberships,
      workspaces: workspaces.workspaces,
      repositoryLinks: repositoryLinks.links,
      sessions: sessions.sessions,
      audit: audit.events,
    },
  };
};

test("the seed produces an account that can sign in and a session that can be joined", async () => {
  const fixture = setup();

  const seeded = await seedDevelopment({
    ports: fixture.ports,
    email: fixture.mail,
    password: PASSWORD,
    // Supplied and ignored: the seed reads the code from the delivery port, and
    // a caller that could hand it one would be verifying a value nobody sent.
    // Landing on this value would take one chance in 10^6, so a pass here is
    // the recorder's code, not this one.
    otp: "000000",
  });

  // Sign-in through the service the route builds: a verified account and the
  // password that was asked for.
  const signedIn = await fixture.signIn.signIn({ email: seeded.email, password: PASSWORD });
  assert.equal(signedIn.status, "ok");
  assert.ok(signedIn.status === "ok");

  // One open session, and the person who owns it is its first participant.
  const session = await fixture.ports.sessions.findSession(seeded.workspaceId, seeded.sessionId);
  assert.equal(session?.state, "open");
  const participant = await fixture.ports.sessions.findParticipant(
    seeded.workspaceId,
    seeded.sessionId,
    signedIn.account.userId,
  );
  assert.equal(participant?.removedAt, undefined);

  // One lane, owned by that same person, idle and active. The preview and the
  // start both name a lane, and a session with none can be neither previewed nor
  // started — so a seeded session without a lane is a session nobody can use.
  const lanes = await fixture.ports.lanes.listLanes(seeded.workspaceId, seeded.sessionId);
  assert.equal(lanes.length, 1);
  assert.equal(lanes[0]?.laneId, seeded.laneId);
  assert.equal(lanes[0]?.actorId, signedIn.account.userId);
  assert.equal(lanes[0]?.agentStatus, "idle");
  assert.equal(lanes[0]?.coordinationState, "active");

  // One workspace, one owner membership, one repository link.
  assert.equal(fixture.stores.workspaces.size, 1);
  assert.equal(fixture.stores.memberships.size, 1);
  const membership = [...fixture.stores.memberships.values()][0];
  assert.equal(membership?.workspaceId, seeded.workspaceId);
  assert.equal(membership?.role, "owner");
  assert.equal(fixture.stores.repositoryLinks.get(seeded.workspaceId)?.defaultBranch, "main");

  // The one verification mail carries the code the seed consumed, and the
  // returned record does not.
  assert.equal(fixture.mail.sent.length, 1);
  assert.equal(fixture.mail.sent[0]?.to, seeded.email);
  const code = codeFromMail(fixture.mail, seeded.email);
  assert.ok(code !== undefined);
  for (const value of Object.values(seeded)) {
    assert.notEqual(value, code);
  }
  // The address the runbook will name is the normalized one the account stores.
  assert.equal(seeded.email, DEVELOPMENT_SEED_EMAIL);
});

test("the seed refuses to run in production, before it writes anything", async () => {
  const fixture = setup();
  const password = "a production probe passphrase";

  await assert.rejects(
    seedDevelopment({
      ports: fixture.ports,
      email: fixture.mail,
      password,
      env: { NODE_ENV: "production" },
    }),
    (error: unknown) => {
      assert.ok(error instanceof DevelopmentSeedRefused);
      // The refusal names the mode and nothing else: no address, no password,
      // no code — an error message is not a place to keep a credential.
      assert.equal(error.message.includes(DEVELOPMENT_SEED_EMAIL), false);
      assert.equal(error.message.includes(password), false);
      assert.equal(OTP_IN_MAIL.test(error.message) || /\d{6}/.test(error.message), false);
      return true;
    },
  );

  // Refused first, wrote nothing: no account, no mail, no session.
  assert.equal(fixture.stores.accounts.size, 0);
  assert.equal(fixture.mail.sent.length, 0);
  assert.equal(fixture.stores.workspaces.size, 0);
  assert.equal(fixture.stores.sessions.size, 0);
  assert.equal(fixture.stores.audit.length, 0);
});

test("the base commit the operator names is the one the session carries", async () => {
  const fixture = setup();
  const head = "a".repeat(40);

  const seeded = await seedDevelopment({
    ports: fixture.ports,
    email: fixture.mail,
    password: PASSWORD,
    baseCommit: head,
  });

  const session = await fixture.ports.sessions.findSession(seeded.workspaceId, seeded.sessionId);
  // The bridge's worktree preflight resolves this commit, so a session seeded
  // with it can actually provision a lane; the placeholder cannot.
  assert.equal(session?.baseCommit, head);
});

test("a base commit that is not an object id is refused without echoing it", async () => {
  const fixture = setup();
  const notACommit = "not-a-commit";

  await assert.rejects(
    seedDevelopment({
      ports: fixture.ports,
      email: fixture.mail,
      password: PASSWORD,
      baseCommit: notACommit,
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes(notACommit), false);
      return true;
    },
  );
});

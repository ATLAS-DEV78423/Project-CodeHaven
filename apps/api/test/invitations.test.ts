import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { authorize } from "@codehaven/collaboration-domain";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { createMemoryMembershipPort } from "../src/adapters/memory.ts";
import {
  createMemoryInvitationPort,
  createMemoryMembershipWritePort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createInvitationService } from "../src/invitations.ts";
import type { InvitationId } from "../src/ports.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const USER_B = "99999999-9999-4999-8999-999999999999" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const OTHER_WORKSPACE = "77777777-7777-4777-8777-777777777777" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";
const HOUR = 60 * 60 * 1000;

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

const iso = (offsetMs: number): string => new Date(Date.parse(START) + offsetMs).toISOString();

const setup = () => {
  let clock = new Date(START);
  const invitations = createMemoryInvitationPort();
  const memberships = createMemoryMembershipPort();
  const membershipWrites = createMemoryMembershipWritePort(memberships.memberships);
  const repositoryLinks = createMemoryRepositoryLinkPort();
  let counter = 0;
  const service = createInvitationService({
    invitations,
    memberships: membershipWrites,
    repositoryLinks,
    now: () => clock,
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
  });
  return {
    service,
    invitations,
    memberships: memberships.memberships,
    repositoryLinks,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
  };
};

type Fixture = ReturnType<typeof setup>;

const mint = async (
  fixture: Fixture,
  overrides?: {
    readonly role?: WorkspaceRole;
    readonly maxUses?: number;
    readonly expiresAt?: string;
  },
) => {
  const result = await fixture.service.create({
    workspaceId: WORKSPACE,
    createdBy: OWNER,
    role: overrides?.role ?? "editor",
    expiresAt: overrides?.expiresAt ?? iso(HOUR),
    maxUses: overrides?.maxUses ?? 1,
  });
  assert.ok(result.ok);
  return result.invitation;
};

const storedOf = (fixture: Fixture, invitationId: string) => {
  const stored = fixture.invitations.invitations.get(invitationId);
  assert.ok(stored);
  return stored;
};

test("create returns the raw token once and stores only its hash", async () => {
  const fixture = setup();

  const created = await mint(fixture);

  assert.match(created.token, /^[A-Za-z0-9_-]{43}$/);
  const stored = storedOf(fixture, created.invitationId);
  assert.equal(stored.tokenHash, sha256(created.token));
  assert.equal(stored.useCount, 0);
  assert.equal(stored.revokedAt, undefined);
  assert.equal(JSON.stringify(stored).includes(created.token), false);

  // A second mint never repeats the first token, and each raw token is
  // returned exactly once — from its own mint.
  const second = await mint(fixture);
  assert.notEqual(second.token, created.token);
});

test("create refuses a past expiry and a non-positive use count", async () => {
  const fixture = setup();

  const past = await fixture.service.create({
    workspaceId: WORKSPACE,
    createdBy: OWNER,
    role: "viewer",
    expiresAt: iso(-1),
    maxUses: 1,
  });
  assert.deepEqual(past, { ok: false, reason: "invalid_expiry" });

  const unparseable = await fixture.service.create({
    workspaceId: WORKSPACE,
    createdBy: OWNER,
    role: "viewer",
    expiresAt: "not-a-date",
    maxUses: 1,
  });
  assert.deepEqual(unparseable, { ok: false, reason: "invalid_expiry" });

  for (const maxUses of [0, -3, 1.5]) {
    const bad = await fixture.service.create({
      workspaceId: WORKSPACE,
      createdBy: OWNER,
      role: "viewer",
      expiresAt: iso(HOUR),
      maxUses,
    });
    assert.deepEqual(bad, { ok: false, reason: "invalid_max_uses" });
  }
});

test("accept grants the invited role and consumes one use", async () => {
  const fixture = setup();
  const created = await mint(fixture, { role: "commenter" });

  const accepted = await fixture.service.accept(created.token, USER_B);

  assert.ok(accepted.ok);
  assert.equal(accepted.invitation.workspaceId, WORKSPACE);
  assert.equal(accepted.invitation.role, "commenter");
  assert.deepEqual(fixture.memberships.get(`${USER_B}:${WORKSPACE}`), {
    userId: USER_B,
    workspaceId: WORKSPACE,
    role: "commenter",
  });
  const stored = storedOf(fixture, created.invitationId);
  assert.equal(stored.useCount, 1);
  assert.equal(stored.acceptedAt, new Date(START).toISOString());
});

test("a double-submitted single-use token burns exactly one use", async () => {
  const fixture = setup();
  const created = await mint(fixture, { maxUses: 1 });

  // Concurrent: the atomic accept must let exactly one through.
  const results = await Promise.all([
    fixture.service.accept(created.token, USER_B),
    fixture.service.accept(created.token, USER_B),
  ]);
  assert.equal(results.filter((result) => result.ok).length, 1);

  // Sequential: the loser's retry changes nothing.
  const retry = await fixture.service.accept(created.token, USER_B);
  assert.deepEqual(retry, { ok: false });

  const stored = storedOf(fixture, created.invitationId);
  assert.equal(stored.useCount, 1);
});

test("maxUses 3 allows three accepts and refuses the fourth", async () => {
  const fixture = setup();
  const created = await mint(fixture, { maxUses: 3 });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const accepted = await fixture.service.accept(
      created.token,
      `99999999-9999-4999-8999-99999999999${attempt}` as UserId,
    );
    assert.ok(accepted.ok);
  }
  assert.deepEqual(await fixture.service.accept(created.token, USER_B), { ok: false });

  const stored = storedOf(fixture, created.invitationId);
  assert.equal(stored.useCount, 3);
});

test("an expired invite is refused, and expired and exhausted are indistinguishable", async () => {
  const fixture = setup();
  const exhausted = await mint(fixture, { maxUses: 1 });
  assert.ok((await fixture.service.accept(exhausted.token, USER_B)).ok);

  const expiring = await mint(fixture, { maxUses: 1 });
  fixture.advance(2 * HOUR);
  const afterExpiry = await fixture.service.accept(expiring.token, USER_B);

  assert.deepEqual(afterExpiry, { ok: false });
  assert.deepEqual(afterExpiry, await fixture.service.accept(exhausted.token, USER_B));
});

test("a revoked invite is refused, and an unknown token is refused like every other failure", async () => {
  const fixture = setup();
  const revoked = await mint(fixture);
  assert.equal(await fixture.service.revoke(WORKSPACE, revoked.invitationId), true);
  assert.deepEqual(await fixture.service.accept(revoked.token, USER_B), { ok: false });

  const unknown = await fixture.service.accept("not-a-real-token", USER_B);
  assert.deepEqual(unknown, await fixture.service.accept(revoked.token, USER_B));
  assert.deepEqual(unknown, { ok: false });
});

test("revoke refuses an invitation from another workspace", async () => {
  const fixture = setup();
  const created = await mint(fixture);

  assert.equal(await fixture.service.revoke(OTHER_WORKSPACE, created.invitationId), false);
  // The invitation itself is untouched: the cross-workspace revoke was a
  // no-op, and the token still works.
  assert.ok((await fixture.service.accept(created.token, USER_B)).ok);
});

test("preview shows workspace, inviter, role, expiry and repository identity", async () => {
  const fixture = setup();
  fixture.repositoryLinks.links.set(WORKSPACE, {
    workspaceId: WORKSPACE,
    remoteUrl: "https://example.invalid/team/repo.git",
    defaultBranch: "main",
  });
  const created = await mint(fixture, { role: "viewer" });

  const preview = await fixture.service.preview(created.token);

  assert.deepEqual(preview, {
    workspaceId: WORKSPACE,
    createdBy: OWNER,
    role: "viewer",
    expiresAt: iso(HOUR),
    repository: { remoteUrl: "https://example.invalid/team/repo.git", defaultBranch: "main" },
  });
});

test("preview omits the repository when the workspace has no link", async () => {
  const fixture = setup();
  const created = await mint(fixture);

  const preview = await fixture.service.preview(created.token);

  assert.deepEqual(preview, {
    workspaceId: WORKSPACE,
    createdBy: OWNER,
    role: "editor",
    expiresAt: iso(HOUR),
  });
});

test("an invalid token previews exactly like a revoked one", async () => {
  const fixture = setup();
  const created = await mint(fixture);
  assert.equal(await fixture.service.revoke(WORKSPACE, created.invitationId), true);

  const revoked = await fixture.service.preview(created.token);
  const unknown = await fixture.service.preview("not-a-real-token");

  assert.equal(revoked, undefined);
  assert.equal(unknown, undefined);
  assert.deepEqual(revoked, unknown);
});

test("regenerate mints a new token and the old one stops working", async () => {
  const fixture = setup();
  const created = await mint(fixture);

  const regenerated = await fixture.service.regenerate({
    workspaceId: WORKSPACE,
    invitationId: created.invitationId,
    actor: OWNER,
  });

  assert.ok(regenerated.ok);
  assert.notEqual(regenerated.invitation.token, created.token);
  assert.equal(regenerated.invitation.role, created.role);
  assert.equal(regenerated.invitation.maxUses, created.maxUses);
  assert.deepEqual(await fixture.service.accept(created.token, USER_B), { ok: false });
  assert.ok((await fixture.service.accept(regenerated.invitation.token, USER_B)).ok);

  const missing = await fixture.service.regenerate({
    workspaceId: WORKSPACE,
    invitationId: "00000000-0000-4000-8000-0000000000ff" as InvitationId,
    actor: OWNER,
  });
  assert.deepEqual(missing, { ok: false, reason: "not_found" });
});

test("authorize denies a non-owner and a removed member on invite actions", () => {
  const resource = { kind: "invite", workspaceId: WORKSPACE } as const;

  const owner = authorize(
    { userId: OWNER, workspaceId: WORKSPACE, role: "owner" },
    "invite.create",
    resource,
  );
  assert.deepEqual(owner, { allowed: true });

  const editor = authorize(
    { userId: USER_B, workspaceId: WORKSPACE, role: "editor" },
    "invite.create",
    resource,
  );
  assert.deepEqual(editor, { allowed: false, code: "insufficient_role" });

  const viewerRevoke = authorize(
    { userId: USER_B, workspaceId: WORKSPACE, role: "viewer" },
    "invite.revoke",
    resource,
  );
  assert.deepEqual(viewerRevoke, { allowed: false, code: "insufficient_role" });

  // The removed-member refusal: removal beats role, workspace and action.
  const removed = authorize(
    { userId: OWNER, workspaceId: WORKSPACE, role: "owner", removedAt: START },
    "invite.create",
    resource,
  );
  assert.deepEqual(removed, { allowed: false, code: "removed" });

  const memberResource = { kind: "member", workspaceId: WORKSPACE } as const;
  const editorRemove = authorize(
    { userId: USER_B, workspaceId: WORKSPACE, role: "editor" },
    "member.remove",
    memberResource,
  );
  assert.deepEqual(editorRemove, { allowed: false, code: "insufficient_role" });
});

/**
 * The static guard: no source file may write raw invite material into a
 * logger call or an audit metadata object.
 *
 * The scan is deliberately blunt — any line naming `accessToken`,
 * `refreshToken` or `rawToken` must not also name a sink. The one-time
 * response fields (`accessToken: issued.accessToken` in the sign-in body)
 * survive because a response is not a sink; a future edit that logs or
 * audits one of the three does not.
 */
test("no source file can log raw token material", () => {
  const srcRoot = fileURLToPath(new URL("../src/", import.meta.url));
  const sink = /logger|console\.|recordAuditEvent|metadata|redactValue|audit/i;
  const secret = /\b(accessToken|refreshToken|rawToken)\b/;

  const walk = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        return walk(full);
      }
      return entry.name.endsWith(".ts") ? [full] : [];
    });

  const files = walk(srcRoot);
  assert.ok(files.length > 0);
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (secret.test(line)) {
        assert.equal(
          sink.test(line),
          false,
          `${file}:${index + 1} writes raw token material toward a sink: ${line.trim()}`,
        );
      }
    });
  }

  // The audit recorder itself never names the three at all.
  const auditSource = readFileSync(join(srcRoot, "audit.ts"), "utf8");
  assert.equal(secret.test(auditSource), false);
});

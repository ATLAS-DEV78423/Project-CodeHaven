import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalizeRemoteUrl,
  canonicalRemoteUrlSchema,
  proposeRepositoryIdentity,
  repositoryIdentitySchema,
} from "../src/repository.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";

// ---------------------------------------------------------------------------
// Canonicalization — the one notion of "the same repository"
// ---------------------------------------------------------------------------

test("the three ways to clone one repository canonicalize to one identity", () => {
  // This is the reason the normalizer exists: two people who cloned the same
  // repository over different transports must be able to link one workspace.
  const expected = "github.com/codehaven/haven";
  assert.equal(canonicalizeRemoteUrl("git@github.com:codehaven/haven.git"), expected);
  assert.equal(canonicalizeRemoteUrl("https://github.com/codehaven/haven.git"), expected);
  assert.equal(canonicalizeRemoteUrl("ssh://git@github.com:22/codehaven/haven"), expected);
  assert.equal(canonicalizeRemoteUrl("git://github.com/codehaven/haven.git"), expected);
});

test("a credential in a remote URL cannot survive canonicalization", () => {
  // An HTTPS remote can carry a personal access token. The canonical form has
  // nowhere to put it, which is why every producer canonicalizes before the
  // value leaves the machine.
  const canonical = canonicalizeRemoteUrl("https://alex:ghp_secretvalue@github.com/org/repo.git");
  assert.equal(canonical, "github.com/org/repo");
  assert.ok(!String(canonical).includes("ghp_"));
  assert.ok(!String(canonical).includes("alex"));
});

test("the canonical form is idempotent", () => {
  // The wire schema accepts a value only when canonicalizing it changes
  // nothing, so this property is load-bearing rather than decorative.
  for (const raw of [
    "git@github.com:codehaven/haven.git",
    "https://github.com/codehaven/haven",
    "ssh://git@example.test:2222/team/repo",
    "/srv/git/haven.git",
    "file:///srv/git/haven.git",
  ]) {
    const once = canonicalizeRemoteUrl(raw);
    assert.ok(once, `${raw} must canonicalize`);
    assert.equal(canonicalizeRemoteUrl(once), once, `${raw} must be stable`);
  }
});

test("cosmetic differences collapse and real ones do not", () => {
  const same = [
    "https://GitHub.com/Org/Repo.git",
    "https://github.com:443/Org/Repo",
    "https://github.com/Org/Repo/",
    "git@github.com:Org/Repo.git",
  ];
  for (const raw of same) {
    assert.equal(canonicalizeRemoteUrl(raw), "github.com/Org/Repo", raw);
  }

  // The path is case-sensitive on the host, and a non-default port is a
  // different server — neither may be folded away. The port form keeps its
  // scheme, because `host:port/path` is the shape scp already uses for
  // `host:path`; keeping the scheme makes the two unambiguous.
  assert.equal(canonicalizeRemoteUrl("https://github.com/org/repo"), "github.com/org/repo");
  assert.equal(
    canonicalizeRemoteUrl("ssh://git@example.test:2222/team/repo"),
    "ssh://example.test:2222/team/repo",
  );
});

test("a local absolute path is an identity, a relative one is not", () => {
  // A bare repository on a mounted volume is legitimate. A relative path means
  // something different from every working directory, so it identifies nothing.
  assert.equal(canonicalizeRemoteUrl("/srv/git/haven.git"), "file:/srv/git/haven");
  assert.equal(canonicalizeRemoteUrl("C:\\src\\haven.git"), "file:C:/src/haven");
  assert.equal(canonicalizeRemoteUrl("../haven.git"), undefined);
  assert.equal(canonicalizeRemoteUrl("haven.git"), undefined);
});

test("a remote that cannot be read is refused rather than guessed at", () => {
  for (const raw of ["", "   ", "ftp://example.test/repo.git", "not a url", "/"]) {
    assert.equal(canonicalizeRemoteUrl(raw), undefined, JSON.stringify(raw));
  }
});

test("the wire schema accepts only the canonical form", () => {
  assert.equal(canonicalRemoteUrlSchema.safeParse("github.com/org/repo").success, true);
  // A raw remote — and therefore a credential-bearing one — is refused.
  const raw = canonicalRemoteUrlSchema.safeParse("https://alex:token@github.com/org/repo.git");
  assert.equal(raw.success, false);
});

// ---------------------------------------------------------------------------
// The proposal — what the person is shown, and what they must fix
// ---------------------------------------------------------------------------

const proposal = (input: {
  isRepository?: boolean;
  remotes: readonly { name: string; url: string }[];
  branch?: string | null;
  head?: string | null;
}) =>
  proposeRepositoryIdentity({
    isRepository: input.isRepository ?? true,
    remotes: input.remotes,
    branch: input.branch === undefined ? "main" : input.branch,
    head: input.head === undefined ? SHA : input.head,
  });

test("a checkout with one remote is ready to confirm", () => {
  const identity = proposal({
    remotes: [{ name: "origin", url: "git@github.com:codehaven/haven.git" }],
  });
  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.equal(identity.remoteUrl, "github.com/codehaven/haven");
  assert.equal(identity.defaultBranch, "main");
  assert.equal(identity.headCommit, SHA);
  assert.deepEqual(identity.remotes, [
    { name: "origin", url: "github.com/codehaven/haven" },
  ]);
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("a directory that is not a repository says so", () => {
  const identity = proposal({ isRepository: false, remotes: [] });
  assert.deepEqual(identity, { state: "no_repository" });
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("a repository with no remote says so", () => {
  const identity = proposal({ remotes: [] });
  assert.deepEqual(identity, { state: "no_remote" });
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("several remotes resolve to origin, and all of them are offered", () => {
  const identity = proposal({
    remotes: [
      { name: "upstream", url: "git@github.com:upstream/haven.git" },
      { name: "origin", url: "https://github.com/codehaven/haven.git" },
    ],
  });
  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  // `origin` is the convention git itself uses, so it is proposed — but the
  // person can confirm a different one from the list.
  assert.equal(identity.remoteUrl, "github.com/codehaven/haven");
  assert.deepEqual(
    identity.remotes.map((remote) => remote.name),
    ["origin", "upstream"],
  );
});

test("several remotes and no origin ask the person instead of guessing", () => {
  const identity = proposal({
    remotes: [
      { name: "alpha", url: "git@github.com:alpha/haven.git" },
      { name: "beta", url: "git@github.com:beta/haven.git" },
    ],
  });
  assert.equal(identity.state, "multiple_remotes");
  assert.ok(identity.state === "multiple_remotes");
  assert.equal(identity.remotes.length, 2);
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("two names for one repository are one identity, and origin keeps its name", () => {
  const identity = proposal({
    remotes: [
      { name: "backup", url: "git@github.com:codehaven/haven.git" },
      { name: "origin", url: "https://github.com/codehaven/haven.git" },
    ],
  });
  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.deepEqual(identity.remotes, [{ name: "origin", url: "github.com/codehaven/haven" }]);
});

test("a detached HEAD is its own state, because the branch is part of the identity", () => {
  const identity = proposal({
    remotes: [{ name: "origin", url: "git@github.com:codehaven/haven.git" }],
    branch: null,
  });
  assert.equal(identity.state, "detached_head");
  assert.ok(identity.state === "detached_head");
  assert.equal(identity.headCommit, SHA);
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("a remote that cannot be read is named, never forwarded", () => {
  // The offending URL is exactly the value that must not travel, so the
  // proposal carries the name and nothing else.
  const identity = proposal({
    remotes: [
      { name: "origin", url: "https://alex:ghp_secret@github.com/codehaven/haven.git" },
      { name: "weird", url: "ftp://example.test/haven.git" },
    ],
  });
  assert.deepEqual(identity, { state: "unsupported_remote", remoteNames: ["weird"] });
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
  assert.ok(!JSON.stringify(identity).includes("ghp_"));
});

test("no remote outranks a detached HEAD, because adding one comes first", () => {
  const identity = proposal({ remotes: [], branch: null });
  assert.deepEqual(identity, { state: "no_remote" });
});

test("a branch with no commits yet is still confirmable", () => {
  const identity = proposal({
    remotes: [{ name: "origin", url: "git@github.com:codehaven/haven.git" }],
    head: null,
  });
  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.equal(identity.headCommit, null);
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("every proposal state is a valid wire shape", () => {
  const states = [
    proposal({ remotes: [{ name: "origin", url: "https://github.com/o/r.git" }] }),
    proposal({ remotes: [], branch: null }),
    proposal({ isRepository: false, remotes: [] }),
    proposal({ remotes: [] }),
    proposal({ remotes: [{ name: "a", url: "ftp://x/y" }] }),
    proposal({
      remotes: [
        { name: "a", url: "https://github.com/a/r.git" },
        { name: "b", url: "https://github.com/b/r.git" },
      ],
    }),
  ];
  for (const identity of states) {
    assert.equal(
      repositoryIdentitySchema.safeParse(identity).success,
      true,
      `${identity.state} must be a valid wire shape`,
    );
  }
});

test("the schema rejects a raw remote URL in a proposal", () => {
  const parsed = repositoryIdentitySchema.safeParse({
    state: "ready",
    remoteUrl: "git@github.com:codehaven/haven.git",
    defaultBranch: "main",
    headCommit: SHA,
    remotes: [{ name: "origin", url: "github.com/codehaven/haven" }],
  });
  assert.equal(parsed.success, false);
});

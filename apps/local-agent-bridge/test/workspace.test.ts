import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { BRIDGE_MAX_WORKSPACE_ROOT_LENGTH, workspaceIdSchema } from "@codehaven/contracts";
import { tokensMatch } from "../src/auth.ts";
import { createWorkspaceRegistry } from "../src/workspace.ts";

const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

const workspaceRoot = (t: TestContext): string => {
  const root = path.join(tempDir(t), "workspace");
  mkdirSync(root);
  return root;
};

test("a registry turns one existing directory into one approved workspace", (t) => {
  const root = workspaceRoot(t);

  const registry = createWorkspaceRegistry([root]);

  assert.equal(registry.workspaces.length, 1);
  assert.equal(registry.workspaces[0]?.root, path.resolve(root));
  assert.equal(workspaceIdSchema.safeParse(registry.workspaces[0]?.workspaceId).success, true);
});

test("a registry needs at least one existing directory root", () => {
  assert.throws(() => createWorkspaceRegistry([]));
  assert.throws(() => createWorkspaceRegistry(["/definitely/not/here"]));
});

test("a registry refuses more workspaces than one frame can carry", (t) => {
  const base = tempDir(t);
  const roots = Array.from({ length: 17 }, (_value, index) => {
    const root = path.join(base, `workspace-${index}`);
    mkdirSync(root);
    return root;
  });

  assert.throws(() => createWorkspaceRegistry(roots));
  assert.equal(createWorkspaceRegistry(roots.slice(0, 16)).workspaces.length, 16);
});

test("a registry refuses a root that is longer than one frame can carry", (t) => {
  const base = tempDir(t);
  const long = path.join(base, "r".repeat(BRIDGE_MAX_WORKSPACE_ROOT_LENGTH));

  assert.throws(
    () => createWorkspaceRegistry([long]),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(String(BRIDGE_MAX_WORKSPACE_ROOT_LENGTH)));
      // The rejected value is never echoed.
      assert.equal(error.message.includes(long), false);
      return true;
    },
  );
});

test("a rejected root never echoes its path", (t) => {
  const base = tempDir(t);
  const file = path.join(base, "a-file");
  writeFileSync(file, "not a directory");
  const missing = path.join(base, "missing");

  assert.throws(
    () => createWorkspaceRegistry([file]),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "workspace root is not a directory");
      assert.equal(error.message.includes(path.resolve(file)), false);
      return true;
    },
  );

  assert.throws(
    () => createWorkspaceRegistry([missing]),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "workspace root does not exist");
      assert.equal(error.message.includes(path.resolve(missing)), false);
      return true;
    },
  );
});

test("resolveCwd accepts a path inside the root", (t) => {
  const root = workspaceRoot(t);
  const registry = createWorkspaceRegistry([root]);
  const workspaceId = registry.workspaces[0]?.workspaceId ?? "";

  assert.equal(
    registry.resolveCwd(workspaceId, path.join(root, "sub")),
    path.join(path.resolve(root), "sub"),
  );
});

test("resolveCwd resolves a relative path against the root", (t) => {
  const root = workspaceRoot(t);
  const registry = createWorkspaceRegistry([root]);
  const workspaceId = registry.workspaces[0]?.workspaceId ?? "";

  assert.equal(registry.resolveCwd(workspaceId, "sub"), path.join(path.resolve(root), "sub"));
  assert.equal(registry.resolveCwd(workspaceId, "."), path.resolve(root));
});

test("resolveCwd refuses a relative path that leaves the root", (t) => {
  const root = workspaceRoot(t);
  const registry = createWorkspaceRegistry([root]);
  const workspaceId = registry.workspaces[0]?.workspaceId ?? "";

  assert.equal(registry.resolveCwd(workspaceId, "../outside"), null);
  assert.equal(registry.resolveCwd(workspaceId, "sub/../../outside"), null);
});

test("resolveCwd rejects a path that leaves the root", (t) => {
  const root = workspaceRoot(t);
  const registry = createWorkspaceRegistry([root]);
  const workspaceId = registry.workspaces[0]?.workspaceId ?? "";

  assert.equal(registry.resolveCwd(workspaceId, path.join(root, "..", "escape")), null);
  assert.equal(registry.resolveCwd(workspaceId, "/etc"), null);
});

test("resolveCwd rejects an unknown workspace id", (t) => {
  const root = workspaceRoot(t);
  const registry = createWorkspaceRegistry([root]);

  assert.equal(registry.resolveCwd("not-a-known-id", root), null);
  assert.equal(registry.has("not-a-known-id"), false);
  assert.equal(registry.has(registry.workspaces[0]?.workspaceId ?? ""), true);
});

test("tokensMatch compares equal tokens and refuses a length mismatch", () => {
  assert.equal(tokensMatch("a".repeat(32), "a".repeat(32)), true);
  assert.equal(tokensMatch("a".repeat(32), "b".repeat(32)), false);
  assert.doesNotThrow(() => tokensMatch("short", "a".repeat(32)));
  assert.equal(tokensMatch("short", "a".repeat(32)), false);
});

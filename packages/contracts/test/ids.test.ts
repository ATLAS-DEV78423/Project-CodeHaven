import assert from "node:assert/strict";
import test from "node:test";
import { repoRelativePathSchema, userIdSchema, workspaceIdentitySchema } from "../src/ids.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

test("userIdSchema accepts a lowercase canonical UUID", () => {
  assert.equal(userIdSchema.parse(UUID), UUID);
});

test("userIdSchema rejects non-canonical UUIDs", () => {
  assert.equal(userIdSchema.safeParse("3F1C1A52-6B3D-4C1E-9A70-0F2F9B8C1D55").success, false);
  assert.equal(userIdSchema.safeParse(`{${UUID}}`).success, false);
  assert.equal(userIdSchema.safeParse("3f1c1a526b3d4c1e9a700f2f9b8c1d55").success, false);
});

test("repoRelativePathSchema accepts a repo-relative path", () => {
  assert.equal(repoRelativePathSchema.parse("src/index.ts"), "src/index.ts");
});

test("repoRelativePathSchema rejects unsafe paths", () => {
  const rejected = [
    "../../etc/passwd",
    "/etc/passwd",
    "C:\\Windows\\system32",
    "src/../../secret",
    "src//index.ts",
    "src/",
    "src/\u0000index.ts",
    "a".repeat(1025),
  ];
  for (const path of rejected) {
    assert.equal(repoRelativePathSchema.safeParse(path).success, false, path);
  }
});

test("workspaceIdentitySchema requires an absolute repository root", () => {
  assert.equal(
    workspaceIdentitySchema.parse({ workspaceId: UUID, repositoryRoot: "/home/u/repo" })
      .repositoryRoot,
    "/home/u/repo",
  );
  assert.equal(
    workspaceIdentitySchema.safeParse({ workspaceId: UUID, repositoryRoot: "relative/path" })
      .success,
    false,
  );
});

/// <reference types="node" />
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { scanRepository } from "../src/scan.ts";

/**
 * The scan against a real filesystem.
 *
 * The fixture is a temporary directory per test, so nothing here depends on this
 * repository's own contents — a test that indexes the checkout it lives in breaks
 * the first time somebody adds a file.
 */

const withFixture = async (
  t: { after: (fn: () => Promise<void>) => void },
  build: (root: string) => Promise<void>,
): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), "codehaven-index-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await build(root);
  return root;
};

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

test("a scan hashes what it may read and reports what it refused", async (t) => {
  const root = await withFixture(t, async (dir) => {
    await mkdir(path.join(dir, "src"), { recursive: true });
    await mkdir(path.join(dir, "node_modules", "left-pad"), { recursive: true });
    await mkdir(path.join(dir, ".git"), { recursive: true });
    await writeFile(path.join(dir, "src", "index.ts"), "export const a = 1;\n");
    await writeFile(path.join(dir, "README.md"), "# readme\n");
    await writeFile(path.join(dir, "node_modules", "left-pad", "index.js"), "module.exports = 1;");
    await writeFile(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main");
    await writeFile(path.join(dir, ".env"), "TOKEN=secret");
    await writeFile(path.join(dir, "logo.png"), "not really a png");
  });

  const result = await scanRepository({ root });

  assert.deepEqual(
    result.files.map((file) => file.path),
    ["README.md", "src/index.ts"],
  );
  assert.equal(result.files[0]?.contentHash, sha256("# readme\n"));
  assert.equal(result.files[1]?.size, "export const a = 1;\n".length);
  assert.equal(result.truncated, false);

  const reasons = new Map(result.skipped.map((entry) => [entry.path, entry.reason]));
  assert.equal(reasons.get("node_modules"), "dependency_directory");
  assert.equal(reasons.get(".git"), "vcs_directory");
  assert.equal(reasons.get(".env"), "secret_file");
  assert.equal(reasons.get("logo.png"), "binary_file");
});

test("the walk stops at the file cap and says it was truncated", async (t) => {
  const root = await withFixture(t, async (dir) => {
    for (const name of ["a.ts", "b.ts", "c.ts"]) {
      await writeFile(path.join(dir, name), `${name}\n`);
    }
  });

  const result = await scanRepository({ root, maxFiles: 2 });
  assert.equal(result.truncated, true);
  assert.equal(result.files.length, 2);
});

test("a symbolic link is never followed, so the boundary cannot be walked around", async (t) => {
  const outside = await mkdtemp(path.join(tmpdir(), "codehaven-outside-"));
  t.after(async () => {
    await rm(outside, { recursive: true, force: true });
  });
  await writeFile(path.join(outside, "secret.txt"), "not the index's business");

  const root = await withFixture(t, async (dir) => {
    await writeFile(path.join(dir, "real.ts"), "export const real = 1;\n");
  });

  try {
    await symlink(outside, path.join(root, "link"), "junction");
  } catch {
    // Creating a link needs a privilege this machine may not grant. The rule is
    // still asserted by `not_a_regular_file` below when the link exists.
    t.skip("this platform refused to create a symbolic link");
    return;
  }

  const result = await scanRepository({ root });
  assert.deepEqual(
    result.files.map((file) => file.path),
    ["real.ts"],
  );
  assert.equal(result.skipped.find((entry) => entry.path === "link")?.reason, "not_a_regular_file");
});

test("two scans of an unchanged tree agree, in the same order", async (t) => {
  const root = await withFixture(t, async (dir) => {
    await mkdir(path.join(dir, "b"), { recursive: true });
    await mkdir(path.join(dir, "a"), { recursive: true });
    await writeFile(path.join(dir, "b", "two.ts"), "two\n");
    await writeFile(path.join(dir, "a", "one.ts"), "one\n");
    await writeFile(path.join(dir, "zero.ts"), "zero\n");
  });

  const first = await scanRepository({ root });
  const second = await scanRepository({ root });
  assert.deepEqual(first, second);
  assert.deepEqual(
    first.files.map((file) => file.path),
    ["a/one.ts", "b/two.ts", "zero.ts"],
  );
});

test("an empty directory is an empty index, not an error", async (t) => {
  const root = await withFixture(t, async () => undefined);
  const result = await scanRepository({ root });
  assert.deepEqual(result, { files: [], skipped: [], truncated: false });
});

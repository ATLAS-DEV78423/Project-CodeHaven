import assert from "node:assert/strict";
import test from "node:test";
import { ignoredDirectory, ignoredFile, MAX_INDEXED_FILE_BYTES } from "../src/ignore.ts";

const file = (path: string, size = 10): ReturnType<typeof ignoredFile> =>
  ignoredFile({ path, name: path.split("/").at(-1) ?? path, size });

test("version control and dependency directories are not entered", () => {
  assert.equal(ignoredDirectory(".git"), "vcs_directory");
  assert.equal(ignoredDirectory("node_modules"), "dependency_directory");
  assert.equal(ignoredDirectory(".codehaven"), "codehaven_state");
  assert.equal(ignoredDirectory("dist"), "build_output");
  assert.equal(ignoredDirectory("src"), undefined);
  assert.equal(ignoredDirectory("lib"), undefined);
});

test("secret files are refused by name, by extension and by directory", () => {
  assert.equal(file(".env"), "secret_file");
  assert.equal(file(".env.local"), "secret_file");
  assert.equal(file("deploy/server.pem"), "secret_file");
  assert.equal(file("keys/id_rsa"), "secret_file");
  assert.equal(file(".ssh/config"), "secret_file");
  assert.equal(file("src/config.ts"), undefined);
});

test("binaries and media are refused by extension", () => {
  assert.equal(file("assets/logo.png"), "binary_file");
  assert.equal(file("vendor/lib.dll"), "binary_file");
  assert.equal(file("data/index.sqlite"), "binary_file");
  assert.equal(file("README.md"), undefined);
});

test("a file over the cap is refused, and the cap is the default one", () => {
  assert.equal(file("src/huge.ts", MAX_INDEXED_FILE_BYTES + 1), "too_large");
  assert.equal(file("src/big.ts", MAX_INDEXED_FILE_BYTES), undefined);
  // A caller may lower the cap, which is how a test avoids writing a 512 KiB file.
  assert.equal(
    ignoredFile({ path: "src/big.ts", name: "big.ts", size: 2048, maxFileBytes: 1024 }),
    "too_large",
  );
});

test("an extensionless file with no secret name is indexed", () => {
  assert.equal(file("Makefile"), undefined);
  assert.equal(file("docs/LICENSE"), undefined);
});

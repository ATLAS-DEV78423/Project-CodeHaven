import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { type BuildOptions, build } from "esbuild";
import { options } from "../esbuild.config.mjs";

/** The package directory the shipped bundle is built from. */
const packageDirectory = path.resolve(import.meta.dirname, "..");

/** Bundle the extension with the shipped options and hand back the JavaScript. */
const bundle = async (): Promise<string> => {
  const result = await build({
    ...options,
    // The build script runs in the package directory, the test runs in the
    // repository root: the entry point must resolve the same way in both.
    absWorkingDir: packageDirectory,
    outfile: path.join(tmpdir(), "codehaven-extension-bundle.js"),
    write: false,
    logLevel: "silent",
  } as BuildOptions);

  const output = result.outputFiles?.find((file) => file.path.endsWith(".js"));
  assert.ok(output !== undefined, "the bundle produced no JavaScript");
  return output.text;
};

test("the bundle keeps vscode external", async () => {
  const output = await bundle();

  assert.ok(output.length > 0);
  assert.match(output, /require\("vscode"\)/);
});

test("the bundle carries the workspace package instead of resolving it", async () => {
  const output = await bundle();

  assert.equal(output.includes("@codehaven/contracts"), false);
});

test("the bundle leaves no dependency to resolve at runtime", async () => {
  const output = await bundle();

  // esbuild annotates every bundled file with its path, and pnpm keeps its
  // packages under a "node_modules" directory. The annotation is not a
  // resolution: the bundle's own code must name no package, and it must
  // require nothing but the Node builtins and the editor's own module.
  const code = output.replace(/^\/\/ .*$/gm, "");
  const required = [...code.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1] ?? "");

  assert.deepEqual(
    required.filter((id) => !id.startsWith("node:") && id !== "vscode"),
    [],
  );
  assert.equal(code.includes("node_modules"), false);
});

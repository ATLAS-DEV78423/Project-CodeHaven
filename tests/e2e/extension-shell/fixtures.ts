import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** A disposable single-folder workspace with one file in it. */
export const createSingleFolderWorkspace = (): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "codehaven-e2e-single-"));
  writeFileSync(path.join(folder, "README.md"), "# fixture\n", "utf8");
  return folder;
};

/** A disposable two-folder workspace described by a .code-workspace file. */
export const createMultiRootWorkspace = (): string => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-e2e-multi-"));
  const first = path.join(root, "first");
  const second = path.join(root, "second");
  mkdirSync(first);
  mkdirSync(second);
  writeFileSync(path.join(first, "a.md"), "# a\n", "utf8");
  writeFileSync(path.join(second, "b.md"), "# b\n", "utf8");

  const workspaceFile = path.join(root, "session.code-workspace");
  writeFileSync(
    workspaceFile,
    JSON.stringify({ folders: [{ path: first }, { path: second }] }, null, 2),
    "utf8",
  );
  return workspaceFile;
};

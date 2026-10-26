/// <reference types="node" />
import { existsSync } from "node:fs";
import type { AgentDetection } from "@codehaven/agent-core";

/**
 * What a detection may be told, so it can be tested without a real machine.
 *
 * Every field is injectable and every default is the real thing: a test that
 * says "this platform, this environment, these files exist" is checking the
 * same code the product runs, not a parallel copy of it.
 */
export type DetectOptions = {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly exists?: (candidate: string) => boolean;
};

/**
 * Every place OpenCode may be, in probe order, filtered to what is actually there.
 *
 * An explicit `OPENCODE_BIN` is exclusive: when it is set to a non-empty value
 * it is the only candidate, and a missing override reports "not available"
 * rather than falling through to an install location. A launch names its exact
 * executable (AGENTS.md §5.3), so substituting a different binary than the one
 * the operator pinned would be a silent change of what runs.
 *
 * On Windows the candidate is the npm-installed binary, not the `.cmd` shim
 * beside it: Windows cannot spawn a `.cmd` without a shell, and a shell string
 * is what the bridge's launch contract forbids. `docs/compatibility/opencode-acp.md`
 * records the probe — the shim answered `ENOENT`, the `.exe` it forwards to
 * answered. Any candidate ending `.cmd` is dropped for the same reason.
 */
export function openCodeCandidates(options: DetectOptions = {}): readonly string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;

  const override = env.OPENCODE_BIN;
  const candidates: string[] = [];

  if (override !== undefined && override.length > 0) {
    candidates.push(override);
  } else if (platform === "win32") {
    const appData = env.APPDATA;
    if (appData !== undefined && appData.length > 0) {
      candidates.push(`${appData}/npm/node_modules/@opencode/cli/bin/opencode.exe`);
    }
  } else {
    candidates.push("/usr/local/bin/opencode", "/usr/bin/opencode");
    const home = env.HOME;
    if (home !== undefined && home.length > 0) {
      candidates.push(`${home}/.local/bin/opencode`);
    }
  }

  return candidates.filter(
    (candidate) => !candidate.toLowerCase().endsWith(".cmd") && exists(candidate),
  );
}

/**
 * Whether OpenCode can be run on this machine.
 *
 * No version: the version is what the ACP handshake reports, and claiming one
 * here would mean either spawning a process during detection or guessing.
 */
export function detectOpenCode(options: DetectOptions = {}): AgentDetection {
  const [found] = openCodeCandidates(options);
  return found === undefined ? { available: false } : { available: true };
}

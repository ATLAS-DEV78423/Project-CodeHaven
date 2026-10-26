/// <reference types="node" />

import { type AgentEvent, repoRelativePathSchema } from "@codehaven/contracts";

/**
 * ACP's `session/update` notifications, reduced to the normalized events the
 * rest of the product understands.
 *
 * This module is the only place provider output becomes an `AgentEvent`, and it
 * is therefore the only place a transcript could leak into the product. The
 * mapping is an allowlist: a kind this file does not name produces no event at
 * all, so a future ACP kind — or a chunk of the model's reasoning — arrives as
 * nothing rather than as a status line. `agent_thought_chunk` is the one that
 * matters: it carries the model's thinking verbatim.
 */

/** The contract's limit on `detail`, repeated here so a clamp cannot drift. */
export const MAX_DETAIL_LENGTH = 500;

/** The contract's limit on `changedPaths`, repeated here for the same reason. */
export const MAX_CHANGED_PATHS = 200;

/** What a tool call says when the provider gives it no title. */
const TOOL_SUMMARY = "a tool is running";

/** What a stop says when it gives no reason at all. */
const NO_REASON = "the provider stopped without a reason";

const BACKSLASH = /\\/g;

const clamp = (value: string): string => value.slice(0, MAX_DETAIL_LENGTH);

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/**
 * One reported location, as a repository-relative path — or nothing.
 *
 * An agent reports absolute paths, and it does not know where the repository
 * begins. A root the caller supplies is the only way to make one relative, so
 * without one an absolute path is dropped rather than guessed at: a path that
 * is not proved to be inside the workspace must not be shown as a change in it.
 *
 * The result is checked by `repoRelativePathSchema`, which is the one definition
 * of what a repository-relative path is; this function only decides what to
 * offer it.
 */
const toRepoRelative = (value: unknown, root: string | undefined): string | undefined => {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }
  if (root !== undefined && root.length > 0) {
    const normalizedRoot = root.replace(BACKSLASH, "/").replace(/\/+$/, "");
    const normalizedValue = value.replace(BACKSLASH, "/");
    if (normalizedValue.startsWith(`${normalizedRoot}/`)) {
      const relative = normalizedValue.slice(normalizedRoot.length + 1);
      const parsed = repoRelativePathSchema.safeParse(relative);
      return parsed.success ? parsed.data : undefined;
    }
  }
  // A backslash with no root to prove it is part of an absolute path is a path
  // this product has no way to place inside the repository.
  if (value.includes("\\")) {
    return undefined;
  }
  const stripped = value.startsWith("./") ? value.slice(2) : value;
  const parsed = repoRelativePathSchema.safeParse(stripped);
  return parsed.success ? parsed.data : undefined;
};

/** Every location the update named, deduplicated in the order given, capped. */
const changedPathsFrom = (locations: unknown, root: string | undefined): string[] => {
  if (!Array.isArray(locations)) {
    return [];
  }
  const paths: string[] = [];
  for (const location of locations) {
    const path = toRepoRelative(asRecord(location)?.path, root);
    if (path === undefined || paths.includes(path)) {
      continue;
    }
    paths.push(path);
    if (paths.length === MAX_CHANGED_PATHS) {
      break;
    }
  }
  return paths;
};

/** Options for a mapping. The root is what makes an absolute path placeable. */
export interface MapSessionUpdateOptions {
  readonly root?: string;
}

/**
 * One `session/update`, as an `AgentEvent` — or nothing at all.
 *
 * `tool_call` reports that a tool is running, using its title and never its
 * input: `rawInput` is the command or the file's contents, and it must not
 * leave this process. `tool_call_update` reports paths only, and reports
 * nothing when it names none — a tool with no locations is one step, not two.
 */
export const mapSessionUpdate = (
  update: unknown,
  occurredAt: string,
  options: MapSessionUpdateOptions = {},
): AgentEvent | undefined => {
  const record = asRecord(update);
  if (record === undefined) {
    return undefined;
  }
  switch (record.sessionUpdate) {
    case "tool_call": {
      const title = record.title;
      const detail = typeof title === "string" && title.length > 0 ? clamp(title) : TOOL_SUMMARY;
      return { type: "progress_summary", agentState: "running", occurredAt, detail };
    }
    case "tool_call_update": {
      const changedPaths = changedPathsFrom(record.locations, options.root);
      if (changedPaths.length === 0) {
        return undefined;
      }
      return { type: "files_changed", agentState: "running", occurredAt, changedPaths };
    }
    default:
      // Everything else is housekeeping or transcript: not an event.
      return undefined;
  }
};

/**
 * The end of a turn, as reported by `session/prompt`'s `stopReason`.
 *
 * `end_turn` is a completion, `cancelled` is a run a person stopped, and
 * anything else — including no reason at all, and `max_tokens` — is a failure.
 * Collapsing cancellation into failure would report a stop nobody asked for.
 */
export const mapStopReason = (stopReason: unknown, occurredAt: string): AgentEvent => {
  if (stopReason === "end_turn") {
    return { type: "session_finished", agentState: "completed", occurredAt };
  }
  if (stopReason === "cancelled") {
    return { type: "session_finished", agentState: "cancelled", occurredAt };
  }
  const detail =
    typeof stopReason === "string" && stopReason.length > 0 ? clamp(stopReason) : NO_REASON;
  return { type: "session_finished", agentState: "failed", occurredAt, detail };
};

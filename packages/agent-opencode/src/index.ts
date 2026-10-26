/**
 * `@codehaven/agent-opencode` — the OpenCode adapter, CP5.5.
 *
 * Nothing here launches a process: launching is the bridge's job, and this
 * package only builds the argument array and reads the protocol.
 */
export { type DetectOptions, detectOpenCode, openCodeCandidates } from "./detect.ts";

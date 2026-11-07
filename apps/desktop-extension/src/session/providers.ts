import {
  type AgentAdapter,
  type AgentProcessPort,
  createClaudeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
} from "@codehaven/agent-core";
import type { ProviderId } from "@codehaven/contracts";

/**
 * The providers a lane can be started for.
 *
 * WHY A FACTORY AND NOT AN ADAPTER
 *
 * An adapter needs its process port at construction, and the port is the gated
 * one — the only place that can build an adapter is the place that built the
 * port. A factory keeps that order: whoever holds the port asks for the adapter
 * of the provider a person selected, and gets one that launches through it.
 *
 * WHY `generic` IS ABSENT
 *
 * `generic` is the id a lane declared before an adapter was wired in. Nothing
 * can run it, so mapping it would declare capabilities no process performs.
 */

export type AdapterFactory = (port: AgentProcessPort) => AgentAdapter;

/**
 * The provider a build launches when nobody selected one.
 *
 * The extension launched OpenCode for every lane before the setting existed, so
 * the default is the behaviour that was already there. It is a literal type on
 * purpose: the registry requires it, so "there is always a factory" is a fact
 * the compiler knows rather than a `??` the caller has to remember.
 */
export const DEFAULT_PROVIDER_ID = "opencode" satisfies ProviderId;

/**
 * The adapters this build can run, by provider id.
 *
 * `opencode` is required and the rest are optional: an id the registry does not
 * hold resolves to the default, so the caller never has to decide what an
 * unknown provider means and no second OpenCode factory exists to disagree.
 */
export type ProviderRegistry = Readonly<Record<"opencode", AdapterFactory>> &
  Readonly<Partial<Record<ProviderId, AdapterFactory>>>;

/**
 * Build the registry for this machine.
 *
 * The platform and the environment are read once, here: every adapter resolves
 * its executable from them at start time, so a machine without a provider says
 * so then rather than at activation. The environment is consulted for `PATH`
 * only — the launch itself declares the allowlisted names.
 */
export const createProviderRegistry = (options: {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
}): ProviderRegistry => ({
  opencode: (port) =>
    createOpenCodeAdapter({ process: port, platform: options.platform, env: options.env }),
  // Codex's `env` option is the child's whole environment rather than a lookup
  // hint, so the host environment is not handed to it: the port already
  // declares the allowlisted names, and the resolver falls back to this
  // process's `PATH`.
  codex: (port) => createCodexAdapter({ process: port, platform: options.platform }),
  "claude-code": (port) =>
    createClaudeAdapter({ process: port, platform: options.platform, env: options.env }),
});

/** The factory for one provider; an id this build cannot run gets the default. */
export const adapterFactoryFor = (
  registry: ProviderRegistry,
  providerId: ProviderId,
): AdapterFactory => registry[providerId] ?? registry.opencode;

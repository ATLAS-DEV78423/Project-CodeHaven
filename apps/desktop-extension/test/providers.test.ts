import assert from "node:assert/strict";
import test from "node:test";
import type { AgentProcessPort } from "@codehaven/agent-core";
import type { ProviderId } from "@codehaven/contracts";
import {
  adapterFactoryFor,
  createProviderRegistry,
  DEFAULT_PROVIDER_ID,
} from "../src/session/providers.ts";

/**
 * The provider registry: which adapter a lane's declaration comes from.
 *
 * What this proves: a provider a person selected resolves to the adapter that
 * will actually run the lane, and a provider this build cannot run resolves to
 * the default — so a lane is never joined under an id no adapter answers to.
 */

/** A port that refuses to launch: the registry is asked, not run. */
const port: AgentProcessPort = {
  launch: async () => {
    throw new Error("the registry resolves a factory, it does not launch one");
  },
};

const registry = createProviderRegistry({
  platform: "linux",
  env: { PATH: "/usr/bin", HOME: "/home/ada" },
});

test("the default provider is the one the extension launches by default", () => {
  assert.equal(DEFAULT_PROVIDER_ID, "opencode");
});

test("every wired provider id resolves to the adapter for that provider", async () => {
  const wired: readonly ProviderId[] = ["opencode", "codex", "claude-code"];

  for (const providerId of wired) {
    // The id the lane declares is the adapter's own, so a factory that built a
    // different provider would be caught here rather than on the lane surface.
    const adapter = adapterFactoryFor(registry, providerId)(port);
    assert.equal(adapter.providerId, providerId);
    assert.equal((await adapter.capabilities()).providerId, providerId);
  }
});

test("an id this build cannot run resolves to the default, never to a guess", () => {
  // Two ways an unrunnable id arrives: `generic` is what a lane declared before
  // an adapter was wired in, and the editor's settings store is a string store,
  // so a value this build never wrote can land there too. Both take the default
  // — a lane is never joined under an id no adapter answers to, and the surface
  // has no sentence for a provider that does not exist.
  for (const providerId of ["generic", "not-a-provider"]) {
    const adapter = adapterFactoryFor(registry, providerId as ProviderId)(port);
    assert.equal(adapter.providerId, DEFAULT_PROVIDER_ID);
  }
});

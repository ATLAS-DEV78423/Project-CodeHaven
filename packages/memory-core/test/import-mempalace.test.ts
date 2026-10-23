import assert from "node:assert/strict";
import test from "node:test";
import { type MemoryProposal, memoryProposalSchema } from "@codehaven/contracts";
import { importMemPalace, type MemPalaceImportResult } from "../src/import-mempalace.ts";

const NOW = "2026-10-22T10:00:00.000Z";
const now = (): string => NOW;

/**
 * Every returned proposal must be a legal proposal.
 *
 * The contracts schema is the acceptance bar for the import: it is what the
 * store will parse before it accepts anything this module produces.
 */
const parseAll = (result: MemPalaceImportResult): readonly MemoryProposal[] =>
  result.proposals.map((proposal) => memoryProposalSchema.parse(proposal));

test("a triple becomes a private proposal with preserved provenance", () => {
  const result = importMemPalace(
    {
      entities: [{ id: "entity-1", name: "codehaven", type: "workspace" }],
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "memory-fabric",
          confidence: 0.8,
          source: "drawer-007",
        },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 1);
  assert.equal(result.excluded.length, 0);

  const proposal = proposals[0];
  assert.equal(proposal?.scope, "agent_private");
  assert.equal(proposal?.kind, "fact");
  assert.equal(proposal?.statement, "codehaven works_on memory-fabric");
  assert.equal(proposal?.confidence, 0.8);
  assert.deepEqual(proposal?.sourceRefs, [
    { kind: "mempalace_import", refId: "drawer-007", capturedAt: NOW },
  ]);
  assert.deepEqual(proposal?.claims, [
    {
      subject: { kind: "workspace", name: "codehaven" },
      predicate: "works_on",
      object: "memory-fabric",
    },
  ]);
  assert.ok((proposal?.idempotencyKey.length ?? 0) > 0);
  assert.ok((proposal?.idempotencyKey.length ?? 0) <= 128);
});

test("drawer triples are imported before top-level triples", () => {
  const result = importMemPalace(
    {
      drawers: [
        {
          id: "drawer-a",
          triples: [{ subject: "drawer-subject", predicate: "mentions", object: "drawer-object" }],
        },
      ],
      triples: [
        {
          subject: "top-subject",
          predicate: "mentions",
          object: "top-object",
          source: "top-ref",
        },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 2);
  assert.equal(proposals[0]?.claims[0]?.subject.name, "drawer-subject");
  assert.equal(proposals[0]?.sourceRefs[0]?.refId, "drawer-a");
  assert.equal(proposals[1]?.claims[0]?.subject.name, "top-subject");
  assert.equal(proposals[1]?.sourceRefs[0]?.refId, "top-ref");
});

test("the default import scope is agent private", () => {
  const result = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "memory-fabric" },
        { subject: "codehaven", predicate: "depends_on", object: "biome" },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 2);
  for (const proposal of proposals) {
    assert.equal(proposal.scope, "agent_private");
    assert.equal(proposal.workspaceId, undefined);
    assert.equal(proposal.confidence, 0.5);
  }
});

test("an unsupported predicate is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "likes",
          object: "biome",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "unsupported_predicate" }]);
});

test("a non-code entity is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "Code Haven",
          predicate: "works_on",
          object: "biome",
          source: "triple-1",
        },
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "Biome Linter",
          source: "triple-2",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [
    { refId: "triple-1", reason: "non_code_entity" },
    { refId: "triple-2", reason: "non_code_entity" },
  ]);
});

test("an invalid temporal range is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "memory-fabric",
          validFrom: "2026-10-20T00:00:00.000Z",
          validTo: "2026-10-24T00:00:00.000Z",
        },
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          validFrom: "2026-10-20T00:00:00.000Z",
          validTo: "2026-10-19T00:00:00.000Z",
          source: "triple-2",
        },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0]?.claims[0]?.object, "memory-fabric");
  assert.equal(proposals[0]?.validFrom, "2026-10-20T00:00:00.000Z");
  assert.equal(proposals[0]?.validTo, "2026-10-24T00:00:00.000Z");
  assert.deepEqual(result.excluded, [{ refId: "triple-2", reason: "invalid_temporal_range" }]);
});

test("an invalid confidence is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          confidence: 1.4,
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "invalid_confidence" }]);
});

test("the import never approves anything", () => {
  const result = importMemPalace(
    { triples: [{ subject: "codehaven", predicate: "works_on", object: "biome" }] },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 1);
  assert.equal("status" in (proposals[0] as object), false);
  assert.equal(proposals[0]?.schemaVersion, 1);
});

test("the import never produces a workspace scope by default", () => {
  const defaults = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "biome", source: "triple-1" },
      ],
    },
    { now },
  );

  for (const proposal of parseAll(defaults)) {
    assert.equal(proposal.scope, "agent_private");
    assert.equal(proposal.workspaceId, undefined);
  }

  const shared = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "biome", source: "triple-1" },
      ],
    },
    { now, scope: "workspace_shared" },
  );

  assert.deepEqual(shared.proposals, []);
  assert.deepEqual(shared.excluded, [{ refId: "triple-1", reason: "workspace_id_required" }]);

  const portable = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "biome", source: "triple-1" },
      ],
    },
    { now, scope: "portable_user" },
  );

  assert.equal(portable.proposals.length, 1);
  for (const proposal of parseAll(portable)) assert.equal(proposal.scope, "portable_user");
});

test("a non-ISO timestamp is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          validFrom: "2026-10-20",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "invalid_temporal_range" }]);
});

test("an impossible calendar instant is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          validFrom: "2026-02-30T10:00:00.000Z",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "invalid_temporal_range" }]);
});

test("a credential-shaped entity name is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "sk-abcdefghijklmnopqrstuvwx",
          predicate: "works_on",
          object: "biome",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "credential_shaped" }]);
});

test("the import never returns a proposal its own contract rejects", () => {
  const result = importMemPalace(
    {
      entities: [{ id: "entity-1", name: "codehaven", type: "workspace" }],
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "memory-fabric",
          confidence: 0.7,
          validFrom: "2026-10-20T00:00:00.000Z",
          validTo: "2026-10-24T00:00:00.000Z",
          source: "triple-1",
        },
        { subject: "codehaven", predicate: "depends_on", object: "biome" },
        { subject: "sk-abcdefghijklmnopqrstuvwx", predicate: "works_on", object: "biome" },
      ],
    },
    { now },
  );

  assert.ok(result.proposals.length > 0);
  for (const proposal of result.proposals) {
    assert.equal(memoryProposalSchema.safeParse(proposal).success, true);
  }
});

import {
  isoTimestampSchema,
  MEMORY_SECRET_PATTERN,
  type MemoryEntityKind,
  type MemoryProposal,
  type MemoryScope,
  memoryCodeSchema,
  memoryEntityKindSchema,
  memoryProposalSchema,
  memoryRelationSchema,
} from "@codehaven/contracts";
import { deriveDeterministicId } from "./ids.ts";

export interface MemPalaceEntity {
  id: string;
  name: string;
  type?: string;
}

export interface MemPalaceTriple {
  subject: string;
  predicate: string;
  object: string;
  confidence?: number;
  validFrom?: string;
  validTo?: string;
  source?: string;
}

export interface MemPalaceDrawer {
  id: string;
  triples: readonly MemPalaceTriple[];
}

export type MemPalaceImportExclusionReason =
  | "unsupported_predicate"
  | "non_code_entity"
  | "credential_shaped"
  | "invalid_temporal_range"
  | "invalid_confidence"
  | "workspace_id_required"
  | "invalid_proposal";

export interface MemPalaceImportExclusion {
  refId: string;
  reason: MemPalaceImportExclusionReason;
}

export interface MemPalaceImportResult {
  proposals: readonly MemoryProposal[];
  excluded: readonly MemPalaceImportExclusion[];
}

export interface MemPalaceImportOptions {
  scope?: MemoryScope;
  now?: () => string;
}

const DEFAULT_CONFIDENCE = 0.5;

/**
 * A MemPalace entity type is used as a memory entity kind only when it already
 * is one; anything else stays a generic memory entity rather than being guessed.
 */
const entityKind = (type: string | undefined): MemoryEntityKind => {
  const parsed = memoryEntityKindSchema.safeParse(type);
  return parsed.success ? parsed.data : "memory";
};

/** A reference id is a bounded pointer, never a carrier for free text. */
const isBoundedRefId = (value: string): boolean =>
  value.length > 0 && value.length <= 128 && !MEMORY_SECRET_PATTERN.test(value);

const isValidTemporalRange = (triple: MemPalaceTriple): boolean => {
  const from =
    triple.validFrom === undefined ? undefined : isoTimestampSchema.safeParse(triple.validFrom);
  const to =
    triple.validTo === undefined ? undefined : isoTimestampSchema.safeParse(triple.validTo);
  if (from !== undefined && !from.success) return false;
  if (to !== undefined && !to.success) return false;
  return from === undefined || to === undefined || Date.parse(to.data) > Date.parse(from.data);
};

/** A triple with no source id is identified by its content, so reordering cannot change it. */
const contentRefId = (triple: MemPalaceTriple): string =>
  `mempalace:${deriveDeterministicId(
    `ref|${[triple.subject, triple.predicate, triple.object].join("|")}`,
  )}`;

const collectTriples = (input: {
  drawers?: readonly MemPalaceDrawer[];
  triples: readonly MemPalaceTriple[];
}): { refId: string; triple: MemPalaceTriple }[] => {
  const entries: { refId: string; triple: MemPalaceTriple }[] = [];
  for (const drawer of input.drawers ?? []) {
    for (const triple of drawer.triples) entries.push({ refId: drawer.id, triple });
  }
  for (const triple of input.triples) {
    entries.push({ refId: triple.source ?? contentRefId(triple), triple });
  }
  return entries;
};

export const importMemPalace = (
  input: {
    entities?: readonly MemPalaceEntity[];
    triples: readonly MemPalaceTriple[];
    drawers?: readonly MemPalaceDrawer[];
  },
  options?: MemPalaceImportOptions,
): MemPalaceImportResult => {
  const capturedAt = (options?.now ?? (() => new Date().toISOString()))();
  const scope = options?.scope ?? "agent_private";
  const kindByEntityName = new Map(
    (input.entities ?? []).map((entity) => [entity.name, entityKind(entity.type)]),
  );

  const proposals: MemoryProposal[] = [];
  const excluded: MemPalaceImportExclusion[] = [];

  for (const entry of collectTriples(input)) {
    const refId = isBoundedRefId(entry.refId)
      ? entry.refId
      : `mempalace:${deriveDeterministicId(`ref|${entry.refId}`)}`;
    const { triple } = entry;
    const { subject, predicate, object } = triple;

    if (
      !memoryCodeSchema.safeParse(subject).success ||
      !memoryCodeSchema.safeParse(object).success
    ) {
      excluded.push({ refId, reason: "non_code_entity" });
      continue;
    }

    // A code can be credential-shaped: that is still a secret leaving the process.
    if (MEMORY_SECRET_PATTERN.test(subject) || MEMORY_SECRET_PATTERN.test(object)) {
      excluded.push({ refId, reason: "credential_shaped" });
      continue;
    }

    const relation = memoryRelationSchema.safeParse(predicate);
    if (!relation.success) {
      excluded.push({ refId, reason: "unsupported_predicate" });
      continue;
    }

    const confidence = triple.confidence ?? DEFAULT_CONFIDENCE;
    if (!(confidence >= 0 && confidence <= 1)) {
      excluded.push({ refId, reason: "invalid_confidence" });
      continue;
    }

    if (!isValidTemporalRange(triple)) {
      excluded.push({ refId, reason: "invalid_temporal_range" });
      continue;
    }

    // A shared scope needs a workspace the import does not have, so the caller
    // asking for one is told why nothing came back instead of guessing.
    if (scope === "workspace_shared" || scope === "session_shared") {
      excluded.push({ refId, reason: "workspace_id_required" });
      continue;
    }

    const proposal: MemoryProposal = {
      schemaVersion: 1,
      scope,
      kind: "fact",
      statement: `${subject} ${relation.data} ${object}`,
      claims: [
        {
          subject: { kind: kindByEntityName.get(subject) ?? "memory", name: subject },
          predicate: relation.data,
          object,
        },
      ],
      anchors: [],
      sourceRefs: [{ kind: "mempalace_import", refId, capturedAt }],
      ...(triple.validFrom === undefined ? {} : { validFrom: triple.validFrom }),
      ...(triple.validTo === undefined ? {} : { validTo: triple.validTo }),
      confidence,
      idempotencyKey: `mempalace:${deriveDeterministicId(
        `triple|${refId}|${subject}|${relation.data}|${object}`,
      )}`,
    };

    // Backstop: no record leaves this function that the contract would refuse.
    const parsed = memoryProposalSchema.safeParse(proposal);
    if (!parsed.success) {
      excluded.push({ refId, reason: "invalid_proposal" });
      continue;
    }
    proposals.push(parsed.data);
  }

  return { proposals, excluded };
};

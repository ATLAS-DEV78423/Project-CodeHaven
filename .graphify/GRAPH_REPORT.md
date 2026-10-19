# Graph Report - .  (2026-10-19)

## Corpus Check
- Corpus is ~41,138 words - fits in a single context window. You may not need a graph.

## Summary
- 173 nodes · 387 edges · 12 communities detected
- Extraction: 93% EXTRACTED · 7% INFERRED · 0% AMBIGUOUS · INFERRED: 28 edges (avg confidence: 0.79)
- Token cost: 0 input · 0 output
- Edge kinds: contains: 87 · re_exports: 56 · imports: 52 · MODIFIES: 38 · references: 35 · conceptually_related_to: 30 · imports_from: 25 · ON_BRANCH: 21 · PARENT_OF: 17 · implements: 9 · semantically_similar_to: 6 · calls: 4 · shares_data_with: 4 · cites: 2 · method: 1


## Input Scope
- Requested: auto
- Resolved: committed (source: default-auto)
- Included files: 37 · Candidates: 50
- Excluded: 19 untracked · 4926 ignored · 0 sensitive · 0 missing committed
- Recommendation: Use --scope all or graphify.yaml inputs.corpus for a knowledge-base folder.

## Graph Freshness
- Built from Git commit: `5ee428f`
- Compare this hash to `git rev-parse HEAD` before trusting freshness-sensitive graph output.
## God Nodes (most connected - your core abstractions)
1. `Co-Session Platform Monorepo` - 9 edges
2. `State Authority Model` - 9 edges
3. `Context Assembly Privacy Boundary` - 8 edges
4. `ContractValidationError` - 6 edges
5. `Backend Module Table` - 6 edges
6. `Immutable Snapshot Record` - 6 edges
7. `Anchored Memory Item` - 6 edges
8. `Durable Event Envelope` - 6 edges
9. `parseContract()` - 5 edges
10. `userIdSchema` - 5 edges

## Surprising Connections (you probably didn't know these)
- `Non-Negotiable Architecture Constraints` --conceptually_related_to--> `Context Assembly Privacy Boundary`  [INFERRED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Non-Negotiable Architecture Constraints` --implements--> `Contracts Package Runtime Validation`  [EXTRACTED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Reference Document Index` --references--> `Co-Session Platform Monorepo`  [INFERRED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Collaboration Backend Monolith` --semantically_similar_to--> `Backend Modular Monolith`  [INFERRED] [semantically similar]
  references and planning/backend-blueprint.md → references and planning/architecture-blueprint.md
- `Supabase Realtime Backend Choice` --semantically_similar_to--> `Realtime Transport And Authorization`  [INFERRED] [semantically similar]
  references and planning/backend-blueprint.md → references and planning/architecture-blueprint.md

## Hyperedges (group relationships)
- **Local Source And Privacy Boundary** — architecture_blueprint_state_authority, architecture_blueprint_context_assembly, architecture_blueprint_local_index, architecture_blueprint_snapshot, architecture_blueprint_provider_adapters, agents_architecture_constraints [INFERRED 0.85]
- **Checkpoint Release Sequence CP0-CP8** — development_roadmap_and_checkpoints_cp0, development_roadmap_and_checkpoints_cp1, development_roadmap_and_checkpoints_cp2, development_roadmap_and_checkpoints_cp3, development_roadmap_and_checkpoints_cp4, development_roadmap_and_checkpoints_cp5, development_roadmap_and_checkpoints_cp6, development_roadmap_and_checkpoints_cp7, development_roadmap_and_checkpoints_cp8 [EXTRACTED 1.00]
- **Backend Modular Monolith Components** — architecture_blueprint_modular_monolith, architecture_blueprint_backend_modules, architecture_blueprint_event_envelope, architecture_blueprint_realtime_transport, architecture_blueprint_invite_role_flow, backend_blueprint_modular_backend, backend_blueprint_data_model, backend_blueprint_supabase_realtime [INFERRED 0.80]

## Communities

### Community 0 - "Realtime Collaboration Control Plane"
Cohesion: 0.10
Nodes (30): feature/cp1-foundation, main, 00f5d5a docs: use zod v4 strictObject in plan schemas, 0e0b6bf fix(contracts): harden contract validation, redaction coverage, and CI hygiene, 1c6f163 fix(contracts): switch logging to an allow-list redaction policy, 3ffd9ef chore: establish platform toolchain and workspace skeleton, 5ee428f fix(contracts): stop the logger from throwing on BigInt and invalid dates, 67a8a62 fix(contracts): harden redaction patterns and logger metadata (+22 more)

### Community 1 - "Product Boundary And Repo Layout"
Cohesion: 0.14
Nodes (16): 0dd9c5c feat(contracts): add error envelope and typed validation error, 190ea6c chore: use Biome rule preset to drop the deprecation notice, 320ca42 feat(contracts): add durable event envelope and cursor schemas, ContractValidationError, ErrorCode, errorCodeSchema, ErrorEnvelope, errorEnvelopeSchema (+8 more)

### Community 2 - "Agent Bridge And Adapters"
Cohesion: 0.14
Nodes (18): 5202a77 feat(contracts): add agent capability manifest and normalized events, AgentCapabilities, agentCapabilitiesSchema, AgentCapabilityManifest, agentCapabilityManifestSchema, AgentEvent, agentEventSchema, AgentState (+10 more)

### Community 3 - "Local Index And Context Assembly"
Cohesion: 0.22
Nodes (13): DeviceId, EventId, eventIdSchema, LaneId, PlanStepId, planStepIdSchema, SessionId, SnapshotId (+5 more)

### Community 4 - "Git Snapshots And Merge"
Cohesion: 0.20
Nodes (15): Non-Negotiable Architecture Constraints, Context Assembly Privacy Boundary, Local Repository Index, Anchored Memory Item, Backend Modular Monolith, State Authority Model, Backend Core Data Model, Collaboration Backend Monolith (+7 more)

### Community 5 - "Backend Monolith And State Authority"
Cohesion: 0.17
Nodes (11): contextManifestSchema, indexHitSchema, isoTimestampSchema, sessionLifecycleSchema, snapshotMetadataSchema, workspaceRoleSchema, COMMIT, CONTENT_HASH (+3 more)

### Community 6 - "Beta Gate And Failure Classes"
Cohesion: 0.27
Nodes (11): Backend Module Table, Durable Event Envelope, Invite Role Trust Flow, Realtime Transport And Authorization, Supabase Realtime Backend Choice, Task And Session State Machines, CP2 Identity Workspace Invitations, CP3 Session Plan Lanes Realtime (+3 more)

### Community 7 - "Engineering Discipline And Constraints"
Cohesion: 0.20
Nodes (8): deviceIdSchema, laneIdSchema, sessionIdSchema, snapshotIdSchema, workspaceIdSchema, ContextManifest, IndexHit, WorkspaceRole

### Community 8 - "Engineering Discipline And Constraints"
Cohesion: 0.42
Nodes (9): CodeHaven Platform Monorepo Layout, Reference Document Index, Co-Session IDE Product Concept, Contracts Package Runtime Validation, Co-Session Editor Fork, Co-Session Platform Monorepo, CP0 Product Boundary Spikes, CP1 Platform Skeleton Extension Shell (+1 more)

### Community 9 - "Memorix Plugin Bridge"
Cohesion: 0.53
Nodes (6): AgentAdapter Contract, Capability Manifest, Provider Adapters Set, Desktop Connector, Normalized Agent Event Vocabulary, CP5 Local Agent Bridge Adapters

### Community 10 - "Git Snapshots And Merge"
Cohesion: 0.33
Nodes (5): 1628a7b feat(contracts): add identifier and repository path schemas, b73bd38 feat(contracts): add role, lifecycle, index, context, and snapshot schemas, repoRelativePathSchema, userIdSchema, workspaceIdentitySchema

### Community 11 - "Memorix Plugin Bridge"
Cohesion: 0.80
Nodes (5): Session Git Worktree Isolation, Immutable Snapshot Record, Base-Aware Three-Way Merge, CP6 Git Snapshot Apply Conflict UX, Incoming Snapshot Review UI

## Knowledge Gaps
- **26 isolated node(s):** `SECRET_VALUE_PATTERNS`, `GLOBAL_SECRET_VALUE_PATTERNS`, `ALLOWED_KEYS`, `ALLOWED_KEY_SUFFIXES`, `LogLevel` (+21 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `State Authority Model` connect `Git Snapshots And Merge` to `Memorix Plugin Bridge`, `Beta Gate And Failure Classes`?**
  _High betweenness centrality (0.016) - this node is a cross-community bridge._
- **Why does `Context Assembly Privacy Boundary` connect `Git Snapshots And Merge` to `Memorix Plugin Bridge`?**
  _High betweenness centrality (0.012) - this node is a cross-community bridge._
- **Why does `Co-Session Platform Monorepo` connect `Engineering Discipline And Constraints` to `Memorix Plugin Bridge`, `Git Snapshots And Merge`?**
  _High betweenness centrality (0.012) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `State Authority Model` (e.g. with `Anchored Memory Item` and `Backend Core Data Model`) actually correct?**
  _`State Authority Model` has 5 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `Context Assembly Privacy Boundary` (e.g. with `Non-Negotiable Architecture Constraints` and `Capability Manifest`) actually correct?**
  _`Context Assembly Privacy Boundary` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `SECRET_VALUE_PATTERNS`, `GLOBAL_SECRET_VALUE_PATTERNS`, `ALLOWED_KEYS` to the rest of the system?**
  _26 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Realtime Collaboration Control Plane` be split into smaller, more focused modules?**
  _Cohesion score 0.0990990990990991 - nodes in this community are weakly interconnected._
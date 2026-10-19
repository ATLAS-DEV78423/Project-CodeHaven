# Graph Report - .  (2026-10-19)

## Corpus Check
- Corpus is ~27,153 words - fits in a single context window. You may not need a graph.

## Summary
- 51 nodes · 90 edges · 9 communities detected
- Extraction: 69% EXTRACTED · 31% INFERRED · 0% AMBIGUOUS · INFERRED: 28 edges (avg confidence: 0.79)
- Token cost: 0 input · 0 output
- Edge kinds: references: 35 · conceptually_related_to: 30 · implements: 9 · semantically_similar_to: 6 · shares_data_with: 4 · cites: 2 · ON_BRANCH: 2 · contains: 1 · PARENT_OF: 1


## Input Scope
- Requested: auto
- Resolved: committed (source: default-auto)
- Included files: 14 · Candidates: 16
- Excluded: 53 untracked · 3659 ignored · 0 sensitive · 0 missing committed
- Recommendation: Use --scope all or graphify.yaml inputs.corpus for a knowledge-base folder.

## Graph Freshness
- Built from Git commit: `a8ccf73`
- Compare this hash to `git rev-parse HEAD` before trusting freshness-sensitive graph output.
## God Nodes (most connected - your core abstractions)
1. `Co-Session Platform Monorepo` - 9 edges
2. `State Authority Model` - 9 edges
3. `Context Assembly Privacy Boundary` - 8 edges
4. `Backend Module Table` - 6 edges
5. `Immutable Snapshot Record` - 6 edges
6. `Anchored Memory Item` - 6 edges
7. `Durable Event Envelope` - 6 edges
8. `Co-Session IDE Product Concept` - 5 edges
9. `Backend Modular Monolith` - 5 edges
10. `AgentAdapter Contract` - 5 edges

## Surprising Connections (you probably didn't know these)
- `Non-Negotiable Architecture Constraints` --conceptually_related_to--> `Context Assembly Privacy Boundary`  [INFERRED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Non-Negotiable Architecture Constraints` --implements--> `Contracts Package Runtime Validation`  [EXTRACTED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Non-Negotiable Architecture Constraints` --conceptually_related_to--> `State Authority Model`  [EXTRACTED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Reference Document Index` --references--> `Co-Session Platform Monorepo`  [INFERRED]
  AGENTS.md → references and planning/architecture-blueprint.md
- `Backend Core Data Model` --semantically_similar_to--> `Anchored Memory Item`  [INFERRED] [semantically similar]
  references and planning/backend-blueprint.md → references and planning/architecture-blueprint.md

## Hyperedges (group relationships)
- **Local Source And Privacy Boundary** — architecture_blueprint_state_authority, architecture_blueprint_context_assembly, architecture_blueprint_local_index, architecture_blueprint_snapshot, architecture_blueprint_provider_adapters, agents_architecture_constraints [INFERRED 0.85]
- **Checkpoint Release Sequence CP0-CP8** — development_roadmap_and_checkpoints_cp0, development_roadmap_and_checkpoints_cp1, development_roadmap_and_checkpoints_cp2, development_roadmap_and_checkpoints_cp3, development_roadmap_and_checkpoints_cp4, development_roadmap_and_checkpoints_cp5, development_roadmap_and_checkpoints_cp6, development_roadmap_and_checkpoints_cp7, development_roadmap_and_checkpoints_cp8 [EXTRACTED 1.00]
- **Backend Modular Monolith Components** — architecture_blueprint_modular_monolith, architecture_blueprint_backend_modules, architecture_blueprint_event_envelope, architecture_blueprint_realtime_transport, architecture_blueprint_invite_role_flow, backend_blueprint_modular_backend, backend_blueprint_data_model, backend_blueprint_supabase_realtime [INFERRED 0.80]

## Communities

### Community 6 - "Beta Gate And Failure Classes"
Cohesion: 1.00
Nodes (3): a8ccf73 chore: project setup — memorix integration, context7 MCP, planning docs, e00cf41 chore: init project repo, main

### Community 1 - "Product Boundary And Repo Layout"
Cohesion: 0.42
Nodes (9): CodeHaven Platform Monorepo Layout, Reference Document Index, Co-Session IDE Product Concept, Co-Session Editor Fork, Co-Session Platform Monorepo, Contracts Package Runtime Validation, CP0 Product Boundary Spikes, CP1 Platform Skeleton Extension Shell (+1 more)

### Community 8 - "Engineering Discipline And Constraints"
Cohesion: 1.00
Nodes (2): Non-Negotiable Architecture Constraints, Day To Day Coding Agent Workflow

### Community 5 - "Backend Monolith And State Authority"
Cohesion: 0.67
Nodes (4): Backend Modular Monolith, State Authority Model, Collaboration Backend Monolith, Backend Core Data Model

### Community 0 - "Realtime Collaboration Control Plane"
Cohesion: 0.27
Nodes (11): Backend Module Table, Durable Event Envelope, Realtime Transport And Authorization, Invite Role Trust Flow, Supabase Realtime Backend Choice, Task And Session State Machines, CP2 Identity Workspace Invitations, CP3 Session Plan Lanes Realtime (+3 more)

### Community 3 - "Local Index And Context Assembly"
Cohesion: 0.47
Nodes (6): Local Repository Index, Context Assembly Privacy Boundary, Anchored Memory Item, CP4 Local Index Context Assembly, CP7 Shared Memory Overlap Polish, Agent Context Preview

### Community 2 - "Agent Bridge And Adapters"
Cohesion: 0.53
Nodes (6): AgentAdapter Contract, Capability Manifest, Provider Adapters Set, Desktop Connector, Normalized Agent Event Vocabulary, CP5 Local Agent Bridge Adapters

### Community 4 - "Git Snapshots And Merge"
Cohesion: 0.80
Nodes (5): Session Git Worktree Isolation, Immutable Snapshot Record, Base-Aware Three-Way Merge, CP6 Git Snapshot Apply Conflict UX, Incoming Snapshot Review UI

### Community 7 - "Engineering Discipline And Constraints"
Cohesion: 0.67
Nodes (3): CP8 End To End Hardening Beta, Five Failure Classes Review Focus, First Usable MVP Definition

## Knowledge Gaps
- **3 isolated node(s):** `Supabase Realtime Backend Choice`, `Day To Day Coding Agent Workflow`, `First Usable MVP Definition`
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Engineering Discipline And Constraints`** (2 nodes): `Non-Negotiable Architecture Constraints`, `Day To Day Coding Agent Workflow`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `State Authority Model` connect `Backend Monolith And State Authority` to `Engineering Discipline And Constraints`, `Local Index And Context Assembly`, `Git Snapshots And Merge`, `Realtime Collaboration Control Plane`, `Engineering Discipline And Constraints`?**
  _High betweenness centrality (0.194) - this node is a cross-community bridge._
- **Why does `Context Assembly Privacy Boundary` connect `Local Index And Context Assembly` to `Engineering Discipline And Constraints`, `Agent Bridge And Adapters`, `Engineering Discipline And Constraints`?**
  _High betweenness centrality (0.143) - this node is a cross-community bridge._
- **Why does `Co-Session Platform Monorepo` connect `Product Boundary And Repo Layout` to `Agent Bridge And Adapters`, `Local Index And Context Assembly`, `Backend Monolith And State Authority`?**
  _High betweenness centrality (0.140) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `State Authority Model` (e.g. with `Anchored Memory Item` and `Backend Core Data Model`) actually correct?**
  _`State Authority Model` has 5 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `Context Assembly Privacy Boundary` (e.g. with `Non-Negotiable Architecture Constraints` and `Capability Manifest`) actually correct?**
  _`Context Assembly Privacy Boundary` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Supabase Realtime Backend Choice`, `Day To Day Coding Agent Workflow`, `First Usable MVP Definition` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._
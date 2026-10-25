# MVP exclusions: what the first release deliberately does not do

**Source:** `references and planning/development-roadmap-and-checkpoints.md` §1.4 (non-goals), §1.3
(success criteria), §2.4 (locked decisions). Each row is an exclusion plus the observation that would
prove it was violated; a row without a check is a wish, not a boundary.

**Gate:** CP0 requires this file; CP8's exit evidence must show that every check below still
observes nothing on the shipped build.

| Exclusion | What it rules out | Falsification check |
|---|---|---|
| **Server-hosted agents** | Any agent process launched, supervised, or resumed by the platform. Agents run on participant machines only. | `child_process`/PTY spawn inside `apps/api` or any `packages/*`; a container, job, or CI step in the backend that starts `opencode`, `codex`, or `claude`; a route handler that awaits an agent turn. |
| **Shared provider keys** | One provider credential serving a workspace, or any provider credential held server-side. | A provider key name (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `*_API_KEY`) in a server env schema, secret manifest, or deploy config; a DB column or request field storing a provider credential; a log line containing one. |
| **Cloud code filesystem** | A server-side working tree, mounted remote filesystem, or object store holding checked-out source. | A table, bucket, or volume whose rows/objects are source files; a backend code path that reads or writes a workspace file by path; a mount declared for a source directory. |
| **Automatic source upload** | Background or telemetry-driven upload of file contents without an explicit user action. | A network-instrumentation test showing a request whose payload contains file contents and whose trigger is not an explicit publish; an index/sync job in `apps/api` that posts blobs. |
| **Cloud-first indexing and cloud embeddings** | Server-side indexing, embedding, or search answering queries from a server index; generating embeddings for source or memory outside the participant's machine. | A `pgvector`/`tsvector` column over source text in a migration; an API route returning search hits computed server-side; an embedding-provider call or vector store; an index write outside the participant's local SQLite. |
| **Full transcript synchronization** | Streaming complete agent transcripts to the backend or to other participants. | A realtime event type whose payload carries transcript messages; a `transcripts` table; a contracts field named `transcript`/`messages` populated outside an explicit share action. |
| **Hidden transcript pooling** | Server-side aggregation of private transcripts into shared memory, context, or prompts. | A job or query that reads stored transcripts to build a prompt or memory item; a memory record whose provenance is a transcript its author never published. |
| **CRDT / co-editing** | Collaborative text convergence machinery between participants. | A `yjs`, `automerge`, `sharedb`, or OT dependency in any `package.json`; a document/update type in `packages/contracts`; a protocol message carrying document operations. |
| **Same-file keystroke mirroring** | Live cursor, keystroke, or text-delta mirroring of one participant's buffer onto another's. | A websocket frame carrying text deltas or keystroke events; a presence payload containing cursor offsets or buffer contents; a `typing`/`cursor` event with a content field. Presence stays minimal status metadata. |
| **Universal Git-host compatibility** | Shipping or claiming support for more than the one tested Git host. | A second host adapter package; a CI leg running the Git integration suite against a second host; documentation claiming GitLab, Bitbucket, or self-managed support. |
| **Universal language compatibility** | Parser or language support beyond the selected, documented set. | A Tree-sitter grammar dependency or language-registry entry outside the documented list; a doc or UI string claiming a language count. |
| **Universal agent compatibility** | Adapters beyond OpenCode, Codex, and Claude Code, or a capability reported without evidence. | An adapter package outside those three; a capability manifest returning `true` for a capability with no contract test; a provider-matrix row with no test behind it. |
| **Universal OS compatibility** | Distribution on operating systems outside the tested matrix. | A packaging or CI target absent from `docs/compatibility/editor-os-git-matrix.md`; install instructions naming an untested OS; an OS-specific branch with no matrix entry. |
| **Universal extension compatibility** | Guaranteeing that arbitrary third-party VS Code extensions work in the fork. | A supported-extension list or compatibility claim; a shim that loads upstream extension hosts; a test that installs a third-party extension and asserts it activates. |
| **Automatic cross-lane task decomposition** | The system splitting a task into lane assignments on its own. | A domain or backend function that creates claims or assignments without a human-authored intent event; a model call in the coordination path whose output becomes lane assignments. |
| **Autonomous merging** | Applying or merging changes without a human approval recorded against that apply. | A code path that applies a snapshot or merge with no approval record; `git merge`/apply executed server-side; an apply permitted onto a dirty default branch. |
| **Chat-first product chrome** | Chat as the primary surface or entry point of the product. | Default view or activation opening a chat panel; a message composer in the workbench root instead of comments attached to a resource; navigation whose primary verb is "send message". |
| **Global agent marketplace** | A public catalogue of agents or agent extensions with install, ratings, or ranking. | A listing endpoint or table of agents not scoped to a workspace; install-from-catalogue UI; a ranking or review field on an agent record. |
| **Animated agent avatars** | Animated or live-rendered representations of agents. | Sprite, Lottie, or video avatar assets; an animation dependency used for agent presence; avatar motion that ignores `prefers-reduced-motion`. |
| **Elaborate dashboards** | Aggregate analytics surfaces beyond the Mission Control views the workflow needs. | A charting dependency (`d3`, `recharts`, `chart.js`); a dashboard route whose metrics are not tied to a session action; a metrics table maintained for display rather than for the append-only event log. |
| **Billing** | Plans, prices, invoices, payment providers, or payment-enforced quotas. | A payment SDK dependency; `stripe`/`billing`/`invoice` tables or routes; a price or plan field in `packages/contracts`. |
| **Public project discovery** | Public browsing, search, or indexing of workspaces and projects. | An unauthenticated endpoint listing workspaces; a `visibility: "public"` value in a schema; project pages reachable without a session; a sitemap over project URLs. |
| **Custom Git hosting** | The platform acting as a Git remote. | `receive-pack`/`upload-pack` or smart-HTTP Git serving in the repo; a bare-repository volume; an API route serving Git objects beyond ref/commit/tree metadata. |
| **Full browser / remote IDE support** | Running the editor in a browser, or a remote-hosted workspace the client connects to. | A web build target for the editor; a browser workbench entry point; a server-side workspace container; a `vscode.dev`-style URL that opens a workspace. |

## How an exclusion gets removed

An exclusion is lifted only by an ADR in `docs/adr/` that names the exclusion, states the measured
requirement that justified it, and narrows the new behaviour to a bounded scope — the same rule
`AGENTS.md` applies to new runtime dependencies in `packages/contracts`. The ADR must also carry the
updated falsification check, because a removed exclusion is not a deleted check: the observation
moves from "this must never appear" to "this may appear only here, under these conditions", and the
test that previously failed on sight now asserts the boundary instead. Until that ADR is merged,
any row above is violated by the first observation its check describes, regardless of intent.

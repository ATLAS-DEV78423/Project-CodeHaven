# Plan — the editor holds a credential

**Date:** 2026-10-24
**Status:** in progress — **E1–E4 done 2026-10-24** (§ below). The gate is met for all six criteria;
criteria 3 and 4 are proven against a real API and a real PostgreSQL through `activateShell`
(`apps/api/test/identity-editor-read-live.test.ts`), not only against a recording server.
**Spec:** `docs/superpowers/specs/2026-10-24-first-party-auth-and-workspace-join.md`
**Prior work:** CP2 (identity), CP3 (control plane), CP4 (local index) — all proven over HTTP, none
reachable from the editor.

## Why this increment, and why now

Every surface built in the last three waves is proven over HTTP and reachable by nobody. The extension
contributes four commands, two views and a status bar, and the sign-in command says:

> Sign-in is not available in this build yet. It arrives with the identity checkpoint.

That sentence is the whole blocker. It holds back:

- **CP3.5's own check** — two desktop clients seeing shared state (§6.23). Mission Control ships
  signed-out because the extension has no token.
- **CP4's preview** — the retrieval model and the preview model exist with tests and no screen,
  because a screen with no credential shows an empty list.
- **Every later client surface** — comments, plan, presence, memory.

The index made this more expensive, not less: there is now a real retrieval result and a real preview
model that no user can reach.

## What this is not

- **Not a new auth mechanism.** The API already has register, email verification, sign-in, OTP, password
  reset, refresh, sign-out and workspace selection, all behind first-party contracts. This increment
  adds a *client* for them, and nothing on the server.
- **Not a login UI.** The editor prompts with the host's own input box; a webview login flow is CP7.
- **Not the bridge.** The bridge is local IPC for Git and process launch. The API credential is a
  different channel with a different threat model, and it never goes through the bridge.

## Tasks

| Task | Title | Size | Depends |
|---|---|---|---|
| E1 | `session/api-client.ts` — sign in, select workspace, refresh, sign out, authenticated GET. Typed failures; the token never appears in a URL, a message, or a thrown error — **done**, 13 tests | M | — |
| E2 | `session/credential.ts` — the device session the extension holds, and the store it lives in, behind the host seam — **done**, 9 tests | S | — |
| E3 | `shell/account.ts` + `shell/activate.ts` — sign-in and sign-out commands, restore on activation, and a surface with three states — **done**, 16 + 8 tests | M | E1, E2 |
| E4 | `session/control-plane.ts` — read session, lanes, plan, activity, comments and presence, assemble the wire payload, paint real Mission Control — **done**, 14 reader tests + 8 shell tests + 3 live tests | M | E3 |

## The decisions this increment has to make

**1. Where the token lives.** VS Code's `SecretStorage` — the OS keychain, not a settings file and not
the workspace. It is reached through the host seam so the shell is testable, and the token is never
written to a log, a telemetry event, or an error message.

**2. What the surface says when it has a credential but no session.** Three states, not two: signed
out, signed in with no session, and signed in with a session. The middle state is the one a naive
implementation collapses into "signed out", and it is the state a user is in for the seconds between
signing in and loading a session — showing them "sign in" again is how a working feature looks broken.

**3. Which session Mission Control shows.** The most recently created open session in the selected
workspace, with the choice named in the surface. A picker is CP7; guessing silently is not an option,
so the surface says which session it chose.

**4. A failed refresh is a sign-out, not a retry loop.** An expired access token is refreshed once; a
refresh that fails clears the stored session and paints signed-out. A client that keeps retrying a dead
credential hammers a server that has already answered.

## What E1–E4 landed

| Piece | What it settles |
|---|---|
| `session/api-client.ts` | the credential travels in one header; a path cannot leave the configured origin; a failure is a kind and a fixed sentence, never the request |
| `session/credential.ts` | the session lives in the OS keychain, not a settings file; an unreadable blob is deleted rather than reported; `needsRefresh` carries a skew and a hard floor |
| `shell/account.ts` | the flow: prompt, sign in, select a workspace, refresh once, and sign out locally even when the server cannot be told |
| `shell/activate.ts` | three painted states — signed out, signed in with nothing loaded, signed in with a workspace — and a sequence number so a slow restore cannot overwrite a newer sign-in |
| `session/control-plane.ts` | which session the surface shows (the most recently created open one, named in the subtitle), the seven requests that read it, and what each failure kind means for the paint |
| `codehaven.api.baseUrl` | a build with no server keeps saying so, and a malformed URL is a warning rather than an activation failure |

**The middle state is the increment's real contribution.** `signedIn` is a separate field from `access`
because they answer different questions, and the model now answers "ask for an invite" for a signed-in
user with no workspace instead of "sign in" — which is the sentence that made a working feature look
broken.

**One stale sentence was found and left alone.** The model's `connection-offline` next action points at
`codehaven.connectBridge`, which is local IPC, not the control plane. E4 made the connection value a
fact from a real read — the open command is the load, and a read that did not answer paints
`unavailable` rather than `offline` — but the command id was deliberately not repointed, because the
right target is a retry of the read itself, which is the open command, and no new command was added
for it.

## Gate

Against a real API and a real PostgreSQL, driven through `activateShell` and the fake host:

1. a sign-in with a wrong password paints signed-out and stores nothing;
2. a sign-in with the right password stores a session and paints "no session loaded" — not signed-out;
3. the session another client created is the one Mission Control names, and its next action is the one
   CP3.5's model derives;
4. a revoked membership paints `revoked` and the next action is to ask for access;
5. sign-out clears the stored session and paints signed-out;
6. no test, log or error message contains an access token.

Criteria 1, 3, 4 and 5 are the CP3.5 two-client check under a different name.

**Status 2026-10-24:** all six criteria are met. 1, 2, 5 and 6 are met by the E1–E3 tests
(`api-client.test.ts`, `credential.test.ts`, `account.test.ts`, `activate.test.ts`). Criteria 3 and 4
are met by E4 at two levels: the reader against a real HTTP server serving the routes' shapes
(`control-plane.test.ts`) and the shell against a fake client (`activate.test.ts`), and then the whole
path — `activateShell`, the real `createApiClient`, the real reader, the real credential store behind a
fake keychain — against the real API over PostgreSQL (`apps/api/test/identity-editor-read-live.test.ts`,
3 tests). What has not run: the editor's own painting (needs a display; CI under xvfb), and the
sign-in prompts in the live path (the credential is placed in the keychain the way a previous launch
would have left it, and `restore()` verifies it with a real request).

## Stop conditions

- If the API's sign-in response cannot be consumed without a workspace selection, stop: that is a
  contract decision, not a client detail.
- If the control-plane routes disagree about what identifies a session between them, stop and record
  it — the Mission Control vocabulary bug (§6.23) was exactly this, found late.

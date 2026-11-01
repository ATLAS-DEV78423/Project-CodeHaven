# The web front door — every page, and what each one needs

**Status:** Design proposal. Nothing here is implemented, and no page has been built or run. The
page inventory is complete; the routes it maps to are named per page.

**Base:** `ui/surface` at `0e705524` (an ancestor of `cp5.7-lane-manifest`).

---

## 1. The decision this records

Two sessions can work at once. The lane contract
(`docs/handoffs/2026-10-31-ui-lane.md` §6) says a web surface is a product decision, not a parallel
task, and must be stated before code is written. It has now been made:

**A web front door owns only what the editor cannot do. The working surface stays in VS Code.**

That is: identity, invitation acceptance, onboarding, workspace administration and account settings
move to the browser. Lanes, plans, comments, presence, memory and Mission Control stay in the
extension, where they already paint.

### Why this is not a whim

The product has no front door, and it is provable rather than argued:

- `apps/api` serves 60+ routes, including `auth/register`, `auth/email/verify`,
  `auth/password/reset/*`, `invitations/preview` and `invitations/accept`.
- `apps/desktop-extension/src/session/api-client.ts` calls sign-in, refresh, sign-out and workspace
  reads. Nothing else on that list.
- `grep` for `invitations/preview` and `invitations/accept` across the tree finds **only tests**.
- There is no `codehaven.acceptInvitation` command and no register command.

So a new person cannot create an account, and an invited person cannot join — the editor tells them
"Ask an owner for an invite" and then offers no way to use one. The CP2 spec
(`2026-10-24-first-party-auth-and-workspace-join.md`) named this in its rollout step 6, "Client flow:
sign-up/sign-in, code entry, workspace picker, invite acceptance, connected/reconnecting/
access-removed states", and that step was never built.

---

## 2. The shape: `apps/web` is a server-rendered BFF

Three constraints force this and none of them are negotiable without a lane change:

1. **The API cannot talk to a browser.** `grep` for `cors`, `Access-Control` and `Set-Cookie` in
   `apps/api/src/` returns nothing. Auth is an opaque bearer token in the `Authorization` header,
   with a separate refresh token, both hashed at rest.
2. **`apps/api/**` belongs to the backend lane.** The lane contract forbids the UI lane from
   touching it. Adding CORS or cookie issuance there is a cross-lane change, not a UI task.
3. **This repository has no runtime dependencies.** `devDependencies` is five entries. The API is
   `node:http` with a hand-rolled router; there is no bundler, framework or JSX anywhere.

The answer is a backend-for-frontend:

```
browser  ──httpOnly cookie──▶  apps/web (node:http, server-rendered HTML)  ──bearer token──▶  apps/api
```

- The browser only ever talks to `apps/web`, so **no CORS is needed** and `apps/api` is untouched.
- Tokens live in httpOnly, `SameSite=Lax` cookies, so **JavaScript never holds a session** and XSS
  cannot steal one. The CP2 spec already anticipated this: it requires "CSRF protection for
  cookie-based browser clients, and strict origin/CORS policy".
- Each page is a function returning HTML; each form is a `POST` that redirects. No client state, no
  bundle, no build step. Tests stay `node --test`, like every other suite here.

Costs, stated honestly: hand-written HTML, two processes to run, and this will not grow into a rich
SPA without being rewritten. That is acceptable because these pages are form-shaped.

---

## 3. Every page

Legend: **⚠️** means the page needs a backend route that does not exist yet. Everything else maps to
a route that is already in `apps/api/src/server.ts`.

### A. Front door — 12 routes

| # | Route | The page | Calls |
|---|---|---|---|
| 1 | `GET /` | Entry resolver: signed in with a workspace → workspace; signed in without one → `/no-workspace`; otherwise → `/sign-in` | `GET /v1/me` |
| 2 | `GET,POST /sign-up` | Create account: email, password, display name | `POST /v1/auth/register` |
| 3 | `GET,POST /verify-email` | Enter the emailed code; resend; expiry and "wrong code" share one message | `POST /v1/auth/email/verify` |
| 4 | `GET,POST /sign-in` | Email and password | `POST /v1/auth/sign-in` |
| 5 | `GET,POST /sign-in/code` | Request a passwordless sign-in code | `POST /v1/auth/otp/request` |
| 6 | `GET,POST /sign-in/code/verify` | Enter the sign-in code | `POST /v1/auth/otp/verify` |
| 7 | `GET,POST /forgot-password` | Request a reset link | `POST /v1/auth/password/reset/request` |
| 8 | `GET,POST /reset-password` | Set a new password; revokes all sessions | `POST /v1/auth/password/reset/complete` |
| 9 | `GET /invite/:token` | Invitation landing. Carries the token through sign-in or sign-up | *(none until authenticated — see §4)* |
| 10 | `POST /invite/:token/accept` | Accept, then redirect to the workspace or `/no-workspace` | `POST /v1/invitations/preview`, `POST /v1/invitations/accept` |
| 11 | `GET /signed-out` | Sign-out confirmation | `POST /v1/auth/sign-out` |
| 12 | `GET /no-workspace` | Signed in, no membership: "ask an owner for an invite" | `GET /v1/workspaces` |

### B. Onboarding — 4 routes

| # | Route | The page | Calls |
|---|---|---|---|
| 13 | `GET /workspaces` | Workspace picker and switcher | `GET /v1/workspaces` |
| 14 | `GET,POST /workspaces/new` | Create a workspace | `POST /v1/workspaces` |
| 15 | `GET,POST /workspaces/:id/repository` | Link a repository, then confirm its canonical identity | `GET`, `POST /v1/workspaces/:id/repository` |
| 16 | `POST /workspaces/:id/select` | Select a workspace, then redirect | `POST /v1/workspaces/:id/select` |

### C. Workspace settings — 6 routes

| # | Route | The page | Calls |
|---|---|---|---|
| 17 | `GET /workspaces/:id/settings` | Overview: name, role, repository, member count | `GET /v1/me`, `GET /v1/workspaces` |
| 18 | `GET,POST /workspaces/:id/members` | Members: list, add by email, remove | `POST /v1/workspaces/:id/members`, `POST /v1/members/:userId/remove` |
| 19 | `POST /workspaces/:id/members/:userId/role` | Change a member's role **⚠️** — the action `member.role.update` is authorized inside the add-member route, but no route performs a change | *none exists* |
| 20 | `GET,POST /workspaces/:id/invitations` | Invitations: list, create, revoke, regenerate, copy the link | `POST`, `GET /v1/invitations`, `POST /v1/invitations/:id/{revoke,regenerate}` |
| 21 | `GET,POST /workspaces/:id/settings/repository` | Repository settings: re-link, change remote | `GET`, `POST /v1/workspaces/:id/repository` |
| 22 | `GET /workspaces/:id/audit` | Audit log **⚠️** — `createAuditRecorder` writes, and no read route exists | *none exists* |

### D. Account settings — 5 routes

| # | Route | The page | Calls |
|---|---|---|---|
| 23 | `GET,POST /account` | Profile: display name, email **⚠️** — no `PATCH /v1/me` | `GET /v1/me` only |
| 24 | `POST /account/password` | Change password while signed in **⚠️** — only the reset-by-email flow exists | *none exists* |
| 25 | `GET /account/devices` | Devices and sessions, with revoke **⚠️** — the `devices` table exists, no list route | *none exists* |
| 26 | `GET,POST /account/notifications` | Notification preferences **⚠️** — CP7's notifications are open and unmodelled | *none exists* |
| 27 | `POST /account/sign-out-everywhere` | Revoke every device **⚠️** | *none exists* |

**Totals: 27 routes — 25 pages and 2 actions.** Seven need a backend route first.

### E. Editor surfaces still to build — 4

These are not web pages, but they are UI that does not exist yet and the inventory would be
incomplete without them:

| # | Surface | State |
|---|---|---|
| 28 | `codehaven.incomingChanges` view (CP6.9) | The `IncomingChangesPresentation` type and `setIncomingChanges` do not exist in any file |
| 29 | Memory review queue (CP7) | Open; no view, no route |
| 30 | Notifications (CP7) | Open; no model |
| 31 | CP7 surface pass on the three existing views: accessibility, theme tokens, narrow-panel tooltips, empty and error states | Not started; `package.json` has no `viewsWelcome` and no accessibility metadata |

---

## 4. What the pages must handle, beyond the happy path

Four states are not optional, because the API already produces them:

- **Generic failures.** `POST /v1/auth/register` answers `201 { registered: true }` for a taken
  email exactly as for a fresh one; sign-in collapses unknown email, wrong password, unverified and
  locked into one `401`. **The pages must not invent a more helpful message than the API allows** —
  a page that says "that email is already registered" would undo a deliberate privacy property.
- **Rate limiting.** `429` is returned without account state. Every auth form needs a state for it
  that does not say "your account is locked".
- **Invitation preview requires a session.** `POST /v1/invitations/preview` authenticates first, so a
  logged-out invitee **cannot be shown the workspace name**. The `/invite/:token` page must therefore
  say something honest without it ("You have been invited to join a workspace") and carry the token
  through sign-in. Naming the workspace before sign-in would need a new unauthenticated route.
- **Creating a workspace does not rebind the device.** The route deliberately does not re-issue
  tokens, so the new workspace is reached by selecting it afterwards. The page must not assume the
  creation response means "you are now acting as owner".

---

## 5. Sessions and cookies

- `apps/web` holds the access token and refresh token in httpOnly cookies. Nothing token-shaped is
  ever rendered into HTML or into a script.
- `SameSite=Lax` plus a per-form CSRF token; the token is compared with `node:crypto` and is not
  stored in the session.
- The access token expires in 15 minutes and refresh rotation is single-use with reuse detection. A
  failed refresh is a sign-out, which is the rule the editor already follows.
- Cookies are `Secure` when the base URL is HTTPS, and `__Host-` prefixed when it is.

## 6. Testing

- Every page: a `node --test` case that renders it and asserts the words a person needs — the label,
  the one-sentence reason it is empty, the next action.
- Every form: a case for the success redirect, for the generic failure, and for `429`.
- The auth loop: a case that walks sign-up → verify → sign-in → workspace, against the live adapter
  suite the repository already runs (`DATABASE_URL` on the embedded Postgres at `127.0.0.1:55432`).
- No page is reported done on a render test alone; the loop that closes this slice is a person
  completing it in a browser, which is the same standard as E.3.

## 7. Out of scope

Lanes, plans, comments, presence, memory, Mission Control and the snapshot review UI stay in the
editor. Building them in the browser would duplicate nine proven surfaces and make the extension a
second client rather than the client.

## 8. Open questions

1. **Does slice 1 stop at `/no-workspace`, or include workspace creation?** Recommended: stop at
   `/no-workspace`, because that state already exists in the editor's vocabulary and creation is a
   separate journey.
2. **Is passwordless OTP in slice 1?** The routes exist and CP2 leaves it as an open choice. It is
   two pages (5 and 6) and no backend work.
3. **Where does `apps/web` run?** Same host as the API behind one origin, or its own port with the
   browser pointed at it. Both work with the BFF; the first avoids a second cookie domain.
4. **Does `apps/web` get its own ADR?** It is the first browser client in a repository that has none,
   so it changes the deployment story. Recommended: yes, one short ADR.

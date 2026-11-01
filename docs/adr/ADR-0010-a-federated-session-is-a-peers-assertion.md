# ADR-0010 — A federated sign-in is a session minted on a peer's assertion

**Status:** accepted (2026-11-01) · **Supersedes:** nothing · **Relates to:** ADR-0002

## The problem

Identity lives in `apps/api`: registration writes a row, issues a six-digit challenge, and
mints a device only once the address is proved. Nothing outside it can create a session.

GitHub sign-in cannot work that way. The provider's client secret, the OAuth handshake and
the `user:email` scope live in Supabase's GoTrue, which is the only party here that speaks
GitHub's protocol. GoTrue finishes by handing **the BFF** a session whose email GitHub has
already confirmed.

That email is a fact about the *provider*. `apps/api` has no way to verify it, and no
business trusting a caller who simply asserts it. So the two halves do not meet: a verified
GitHub identity exists on one side of the boundary and the account store on the other.

## The decision

One route, `POST /v1/auth/federated`, that mints a user-scoped session for an email on the
assertion of a peer holding a shared key.

- **The key is `CODEHAVEN_FEDERATION_KEY`**, at least 32 characters, compared with
  `timingSafeEqual` after a length check. It lives only in `apps/bff`'s environment. Absent
  ⇒ the route answers `unsupported`, the same convention as `CODEHAVEN_AUTH_HMAC_KEY`: no
  half-feature, and no default key that everyone knows.
- **The body is `{ email, provider }`.** `provider` is checked against a closed set. It
  decides nothing today; it exists so the request says *why* a session is being minted, and
  so a second provider is a one-line change rather than a new route.
- **It answers with the same `sessionBody` every other sign-in route does.** The BFF cannot
  tell a federated session from a password one afterwards, which is the point.

The key travels as the **bearer** on this route. There is no user token to carry here — the
caller is asserting an identity rather than acting as one — and a route that read both would
have to guess which it was given. The provider name is not in the callback URL either: it
travels in the PKCE cookie beside the verifier (`github.<verifier>`), so the callback names a
provider this server chose, not one the caller did.

### The policy, and why it is three cases rather than one

| the account | what happens | why |
| --- | --- | --- |
| does not exist | create it, verified, with **no credential**, and mint a session | the provider proved the address; there is nothing else to prove |
| exists, no credential | mint a session | only this route creates such an account, so this is a returning person |
| exists, **has a credential** | refuse `conflict` | see below |

The third case is the one that matters. Without it, this route is an account takeover: an
attacker registers `victim@example.com` with a password of their choosing, the victim later
clicks "Continue with GitHub", and the session they receive is the attacker's account —
which the attacker still holds a password for. Refusing means a federated sign-in can never
land in an account someone else already controls, and the refusal is actionable: sign in
with your password.

What it costs is a real dead end for a person who signed up with a password and then tries
GitHub with the same address. That is the same dead end Google and GitHub present, and
"link these two" is a feature with its own verification problem — deliberately not built
here.

## Consequences

**Accepted: the BFF is trusted for identity.** A compromised BFF can mint a session for any
address. This is not a new capability: it already holds every session token, and its cookies
are the only thing standing between a page and a session. The key does not widen the blast
radius, it names it. A JWT-verifying design — `apps/api` checking GoTrue's signature itself —
would narrow it, and was rejected because it puts the project's signing secret in a second
service to save a trust boundary that already exists.

**Accepted: no provider data is stored.** No GitHub login, no avatar, no provider token.
`displayName` is not taken from the provider either: it would be unverified text from a
third party landing in a field a workspace shows to other people. A federated account has
the address and nothing else until the person fills the rest in.

**Accepted: the email is the only link.** Two GitHub accounts that share an address are one
account here. That is what "the address is the identity" means, and it is why case three
refuses rather than merging.

**Not done:** unlinking, provider refresh tokens, a second provider, and any notion of an
account that has both a password and a federation link.

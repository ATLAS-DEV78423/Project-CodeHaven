import type { WorkspaceRole } from "@codehaven/contracts";
import type { ApiClient, ApiFailure, ApiSession } from "../session/api-client.ts";
import { createControlPlaneReader } from "../session/control-plane.ts";
import { createCredentialStore, isExpired, needsRefresh } from "../session/credential.ts";
import { emptySnapshot, type MissionControlSnapshot } from "../session/mission-control.ts";
import type { ShellHost } from "./host.ts";

/**
 * Who this editor is signed in as, and the flow that gets it there.
 *
 * WHY THIS IS NOT IN `activate.ts`
 *
 * The shell's job is to paint a state machine; signing in is a sequence of prompts,
 * requests and storage writes with five ways to end. Keeping the sequence here means
 * the shell maps one value to one surface, and this file is testable without a
 * status bar.
 *
 * THREE ENDINGS, AND THE MIDDLE ONE IS THE POINT
 *
 * `signed-in` carries the session whether or not a workspace was selected. A user
 * whose account is in no workspace is *signed in* — the credential is valid, the
 * server answered — and the surface must say "ask for an invite", not "sign in".
 * Collapsing the two is how a working feature looks broken.
 *
 * A FAILED REFRESH IS A SIGN-OUT
 *
 * An access token is refreshed once, before it is used, when it is close to
 * expiring. A refresh that fails — revoked, expired, replayed — clears the stored
 * session and reports signed-out with a notice. A client that retried would hammer a
 * server that has already answered, and a client that kept a dead credential would
 * present a session that cannot work.
 *
 * `reachable` IS A FACT, NOT AN OPTIMISM
 *
 * A signed-in state says whether the server answered during this transition. The
 * shell paints `live` only when it did; a restored credential whose verification
 * could not be made is signed-in and `reachable: false`, which is a different
 * sentence from "the credential is bad" and a different one again from "sign in".
 *
 * THE READ IS A COMMAND, NOT A BACKGROUND POLL
 *
 * `load()` is what turns the credential into a surface: it refreshes the token
 * when it is close to expiring, then reads the control plane for the workspace
 * this editor is in. The shell calls it when a person opens Mission Control —
 * the same command is the retry for a read that did not answer — and never on
 * its own, so activation stays at the one request `restore()` already makes.
 */

export type AccountState =
  | { readonly status: "signed-out"; readonly notice?: string }
  | {
      readonly status: "signed-in";
      readonly session: ApiSession;
      /** `null` when the account belongs to no workspace, or none was chosen. */
      readonly workspaceId: string | null;
      readonly role: WorkspaceRole | null;
      /** Whether the server answered during this transition. */
      readonly reachable: boolean;
      readonly notice?: string;
    };

export type Account = {
  /** What the stored credential says, verified against the server. */
  readonly restore: () => Promise<AccountState>;
  /** Prompt, sign in, select a workspace. Cancelling any prompt is not an error. */
  readonly signIn: () => Promise<AccountState>;
  /** Forget the session locally even if the server cannot be told. */
  readonly signOut: () => Promise<AccountState>;
  /**
   * Read the control plane for the workspace this editor is in.
   *
   * `signed-out` means the credential is gone — the caller paints signed-out and
   * nothing else. `unreachable` means the credential is fine and the control
   * plane did not answer: the caller keeps what it last knew and says the
   * connection is not live, which is a different sentence from "the credential
   * is bad" and a different one again from "sign in".
   */
  readonly load: () => Promise<AccountLoad>;
  /**
   * The stored session, refreshed when it is close to expiring.
   *
   * For a caller that needs the token itself — the agent-start flow posts with
   * it — rather than a surface. The refresh discipline is the account's: a
   * credential that has expired, or whose refresh was refused, is cleared here
   * and the answer is `undefined`, which the caller paints as signed-out. There
   * is deliberately no `me` verification: this answers "is there a usable
   * session", not "what does the server say about it".
   */
  readonly currentSession: () => Promise<ApiSession | undefined>;
};

/**
 * What a read of the control plane produced.
 *
 * Three arms, because there are three different things to paint and a caller
 * that had to inspect a snapshot to tell them apart would be parsing data to
 * learn a transport fact.
 */
export type AccountLoad =
  | { readonly status: "signed-out"; readonly notice?: string }
  | { readonly status: "loaded"; readonly snapshot: MissionControlSnapshot }
  | { readonly status: "unreachable"; readonly notice?: string };

export type AccountOptions = {
  readonly host: ShellHost;
  readonly client: ApiClient;
  readonly now: () => Date;
};

const signedOut = (notice?: string): AccountState =>
  notice === undefined ? { status: "signed-out" } : { status: "signed-out", notice };

const signedIn = (
  session: ApiSession,
  reachable: boolean,
  notice?: string,
): AccountState => ({
  status: "signed-in",
  session,
  workspaceId: session.workspaceId,
  role: session.role,
  reachable,
  ...(notice === undefined ? {} : { notice }),
});

/** The sentence a failed call contributes to the state. */
const noticeOf = (failure: ApiFailure): string => failure.message;

export const createAccount = (options: AccountOptions): Account => {
  const store = createCredentialStore(options.host.secrets);
  const reader = createControlPlaneReader(options.client);

  /**
   * Refresh when the access token is close to expiring.
   *
   * Returns the session to use, or `undefined` when the credential is gone — in
   * which case it has already been cleared, so the caller only has to paint.
   */
  const fresh = async (session: ApiSession): Promise<ApiSession | undefined> => {
    if (isExpired(session, options.now())) {
      await store.clear();
      return undefined;
    }
    if (!needsRefresh(session, options.now())) {
      return session;
    }

    const refreshed = await options.client.refresh(session.refreshToken);
    if (!refreshed.ok) {
      await store.clear();
      return undefined;
    }
    // The refreshed session keeps the workspace binding the device already has, and
    // writing it means the next launch does not refresh again.
    await store.write(refreshed.value);
    return refreshed.value;
  };

  /**
   * Pick the workspace the session works in.
   *
   * One membership is not a choice, so it is selected without a prompt. Several are
   * a choice, and the picker is the host's — a client that picked the first would be
   * guessing which workspace a person meant.
   */
  const chooseWorkspace = async (session: ApiSession): Promise<AccountState> => {
    const me = await options.client.me(session.accessToken);
    if (!me.ok) {
      // The credential is valid — the sign-in succeeded — but the account's
      // memberships could not be read. Signed in, with no workspace, and a notice
      // that says which half failed.
      return signedIn(session, false, me.failure.message);
    }
    if (me.value.workspaces.length === 0) {
      return signedIn(session, true);
    }

    const only = me.value.workspaces.length === 1 ? me.value.workspaces[0] : undefined;
    const chosen =
      only ??
      (await (async () => {
        const id = await options.host.pick(
          me.value.workspaces.map((workspace) => ({
            id: workspace.workspaceId,
            label: workspace.name,
            description: workspace.role,
          })),
        );
        return id === undefined
          ? undefined
          : me.value.workspaces.find((workspace) => workspace.workspaceId === id);
      })());

    if (chosen === undefined) {
      // The user dismissed the picker. Signed in, no workspace chosen: the surface
      // offers the choice again rather than pretending the sign-in failed.
      return signedIn(session, true);
    }

    const selected = await options.client.selectWorkspace(
      session.accessToken,
      chosen.workspaceId,
    );
    if (!selected.ok) {
      return signedIn(session, true, selected.failure.message);
    }

    const bound: ApiSession = {
      ...session,
      workspaceId: selected.value.workspaceId,
      role: selected.value.role,
    };
    await store.write(bound);
    return signedIn(bound, true);
  };

  return {
    restore: async () => {
      const stored = await store.read();
      if (stored === undefined) {
        return signedOut();
      }
      const session = await fresh(stored);
      if (session === undefined) {
        return signedOut("Your session has expired. Sign in again.");
      }

      // One request at activation, and it earns its keep: it proves the credential
      // the server holds is still the one this editor has, and it tells the surface
      // whether the control plane is answering at all. Without it the surface would
      // report "live" for a token that was revoked an hour ago.
      const me = await options.client.me(session.accessToken);
      if (me.ok) {
        return signedIn(session, true);
      }
      if (me.failure.kind === "unauthorized" || me.failure.kind === "forbidden") {
        await store.clear();
        return signedOut("Your session is no longer valid. Sign in again.");
      }
      return signedIn(session, false, me.failure.message);
    },

    signIn: async () => {
      const email = await options.host.input({
        prompt: "Email address",
        placeHolder: "you@example.com",
      });
      if (email === undefined) {
        return signedOut();
      }
      const password = await options.host.input({ prompt: "Password", password: true });
      if (password === undefined) {
        return signedOut();
      }

      const result = await options.client.signIn({ email, password });
      if (!result.ok) {
        // One sentence for every refusal: the server collapses unknown email, wrong
        // password and unverified account into one answer, and this client does not
        // re-open the difference.
        return signedOut(noticeOf(result.failure));
      }

      await store.write(result.value);
      return chooseWorkspace(result.value);
    },

    signOut: async () => {
      const stored = await store.read();
      if (stored !== undefined) {
        // Best effort: a server that cannot be reached, or a token it has already
        // forgotten, must not leave the editor holding a credential the user asked
        // it to drop.
        await options.client.signOut(stored.accessToken);
      }
      await store.clear();
      return signedOut();
    },

    load: async () => {
      const stored = await store.read();
      if (stored === undefined) {
        return { status: "signed-out" };
      }
      const session = await fresh(stored);
      if (session === undefined) {
        return { status: "signed-out", notice: "Your session has expired. Sign in again." };
      }
      if (session.workspaceId === null || session.role === null) {
        // A credential is not a membership: there is no workspace to read. The
        // surface the account state already paints says exactly this, and the
        // read agrees with it rather than inventing a second answer.
        return {
          status: "loaded",
          snapshot: emptySnapshot(options.now().toISOString(), {
            signedIn: true,
            access: "unknown",
            connection: "live",
          }),
        };
      }

      const read = await reader.read({
        accessToken: session.accessToken,
        workspaceId: session.workspaceId,
        userId: session.userId,
        access: session.role,
        at: options.now().toISOString(),
      });
      if (read.ok) {
        return { status: "loaded", snapshot: read.value };
      }
      if (read.failure.kind === "unauthorized" || read.failure.kind === "forbidden") {
        // The server no longer honours this credential. Keeping it would
        // present a session that cannot work, so it goes and the surface
        // returns to signed-out.
        await store.clear();
        return { status: "signed-out", notice: "Your session is no longer valid. Sign in again." };
      }
      // The credential is fine and the control plane did not answer. The
      // caller keeps the last state the server confirmed and says the
      // connection is not live; the notice names which half failed, in the
      // client's fixed sentence.
      return { status: "unreachable", notice: read.failure.message };
    },

    currentSession: async () => {
      const stored = await store.read();
      if (stored === undefined) {
        return undefined;
      }
      // `fresh` clears the store when the credential is dead, so `undefined`
      // here is already the signed-out state the caller should paint.
      return fresh(stored);
    },
  };
};

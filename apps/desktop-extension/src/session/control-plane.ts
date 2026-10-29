import type { LaneEventReplay } from "@codehaven/contracts";
import type { ApiClient, ApiFailure, ApiResult } from "./api-client.ts";
import {
  emptySnapshot,
  type MissionControlAccess,
  type MissionControlSnapshot,
} from "./mission-control.ts";
import { missionControlFromWire } from "./mission-control-wire.ts";

/**
 * The read that turns a credential into a surface.
 *
 * WHY THIS IS A SEPARATE FILE FROM THE CLIENT
 *
 * `api-client.ts` knows how to make one request and how to fail. This file knows
 * which seven requests make a Mission Control, in what order, and what each
 * answer means for the surface. Keeping them apart is what lets the client be
 * tested against a recording server and this file be tested against a server
 * that serves the routes' real shapes.
 *
 * WHICH SESSION, AND WHY THE SURFACE NAMES IT
 *
 * The most recently created **open** session in the selected workspace. A
 * workspace can hold several, and a picker is CP7 — but guessing silently is
 * not an option either, so the derived surface names the session it chose in
 * its subtitle (`Session <short id> · open · …`). A closed session is never
 * chosen: its plan cannot be worked, and showing one as "the session" would
 * invite plan advice that cannot be taken.
 *
 * WHAT A FAILURE MEANS, BY KIND
 *
 * - `unauthorized` / `forbidden` — the credential is dead. The caller signs
 *   out; this file propagates the failure and decides nothing else.
 * - `not_found` on the session read — the chosen session vanished between the
 *   list and the read. That is "no session", not an error: the surface says so.
 * - `not_found` on a section read — the server has no such section. An absent
 *   section is an empty one, exactly as the wire adapter already treats a
 *   route that has not answered.
 * - anything else — the server answered in a way this build cannot use, or did
 *   not answer. The caller paints the control plane as unreachable; the last
 *   known state stays on screen, which is what "last known" means.
 *
 * A REVOKED SESSION PARTICIPANT IS VISIBLE IN THE READ
 *
 * The session view carries every participant, including the removed ones with
 * their `removedAt`. When this editor's own user is among them, the access the
 * surface paints is `revoked` — "ask a workspace owner to restore it" — rather
 * than the role the device was bound with. A membership removed from the
 * workspace entirely is a different thing: the token is dead and the first
 * read answers `unauthorized`, which is the sign-out path above.
 */

/** Which session to read, and everything the reader cannot learn for itself. */
export type ControlPlaneRequest = {
  readonly accessToken: string;
  readonly workspaceId: string;
  /** This editor's user, so a removed participant row can be recognised. */
  readonly userId: string;
  /** The role the server resolved when the workspace was selected. */
  readonly access: MissionControlAccess;
  /** The reader's clock. Presence expiry and the surface are functions of it. */
  readonly at: string;
};

export type ControlPlaneReader = {
  /** The snapshot the surface paints, or the failure that says why there is none. */
  readonly read: (request: ControlPlaneRequest) => Promise<ApiResult<MissionControlSnapshot>>;
};

/** One row of the session list, as the route reports it. */
type SessionListRow = {
  readonly sessionId: string;
  readonly state: "open" | "closed";
  readonly createdAt: string;
};

const SESSION_STATES = ["open", "closed"] as const;

/** The sentence a malformed assembly carries. Fixed, like every other failure. */
const MALFORMED_MESSAGE = "the server answered with something this build cannot read";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined => {
  const text = asString(value);
  return text !== undefined && (allowed as readonly string[]).includes(text)
    ? (text as T)
    : undefined;
};

/**
 * The session list, validated field by field.
 *
 * `createdAt` is required because the choice is made on it: a list this build
 * cannot order is a list it cannot choose from, and refusing is the honest
 * answer.
 */
const parseSessionList = (value: unknown): SessionListRow[] | undefined => {
  if (!isObject(value) || !Array.isArray(value.sessions)) {
    return undefined;
  }
  const rows: SessionListRow[] = [];
  for (const row of value.sessions) {
    if (!isObject(row)) {
      return undefined;
    }
    const sessionId = asString(row.sessionId);
    const createdAt = asString(row.createdAt);
    const state = oneOf(row.state, SESSION_STATES);
    if (sessionId === undefined || createdAt === undefined || state === undefined) {
      return undefined;
    }
    rows.push({ sessionId, state, createdAt });
  }
  return rows;
};

/**
 * The session this editor shows.
 *
 * The most recently created open one, with the session id as the tie-break so
 * two sessions created in the same millisecond still produce one answer. A
 * closed session is skipped however new it is.
 */
const chooseSession = (rows: readonly SessionListRow[]): SessionListRow | undefined => {
  let chosen: SessionListRow | undefined;
  for (const row of rows) {
    if (row.state !== "open") {
      continue;
    }
    if (
      chosen === undefined ||
      row.createdAt > chosen.createdAt ||
      (row.createdAt === chosen.createdAt && row.sessionId > chosen.sessionId)
    ) {
      chosen = row;
    }
  }
  return chosen;
};

const malformed = (): ApiFailure => ({ kind: "malformed", message: MALFORMED_MESSAGE });

/**
 * The lane ids the lanes body names, for the replay reads.
 *
 * This is not a second lanes parser. The wire validates the whole body and
 * refuses one it cannot read, so the only field needed here is the one a
 * request is addressed by; a row that does not name a lane id has no replay to
 * fetch, and the wire reports it in the surface. Duplicates collapse because two
 * rows naming one lane are one lane, and one page is all a row can use.
 */
const laneIdsOf = (value: unknown): string[] => {
  if (!isObject(value) || !Array.isArray(value.lanes)) {
    return [];
  }
  const ids = new Set<string>();
  for (const row of value.lanes) {
    const laneId = isObject(row) ? asString(row.laneId) : undefined;
    if (laneId !== undefined) {
      ids.add(laneId);
    }
  }
  return [...ids];
};

export const createControlPlaneReader = (client: ApiClient): ControlPlaneReader => ({
  read: async (request) => {
    const workspace = `/v1/workspaces/${encodeURIComponent(request.workspaceId)}`;

    const listed = await client.get(request.accessToken, `${workspace}/sessions`);
    if (!listed.ok) {
      // A workspace that answers "there is no such workspace" is a workspace
      // with no session in it, as far as this surface is concerned.
      if (listed.failure.kind === "not_found") {
        return { ok: true, value: noSession(request) };
      }
      return listed;
    }
    const rows = parseSessionList(listed.value);
    if (rows === undefined) {
      return { ok: false, failure: malformed() };
    }

    const chosen = chooseSession(rows);
    if (chosen === undefined) {
      return { ok: true, value: noSession(request) };
    }

    // The session view first, and alone: if it is gone there is nothing for the
    // other five reads to be about, and firing them anyway would be five
    // requests against a session that no longer exists.
    const view = await client.get(
      request.accessToken,
      `${workspace}/sessions/${encodeURIComponent(chosen.sessionId)}`,
    );
    if (!view.ok) {
      if (view.failure.kind === "not_found") {
        return { ok: true, value: noSession(request) };
      }
      return view;
    }

    const session = encodeURIComponent(chosen.sessionId);
    const reads = await Promise.all([
      client.get(request.accessToken, `${workspace}/sessions/${session}/lanes`),
      client.get(request.accessToken, `${workspace}/sessions/${session}/plan`),
      client.get(request.accessToken, `${workspace}/activity?after=0`),
      client.get(
        request.accessToken,
        `${workspace}/sessions/${session}/comments?includeResolved=true`,
      ),
      client.get(request.accessToken, `${workspace}/presence?sessionId=${session}`),
    ]);
    for (const read of reads) {
      if (!read.ok && read.failure.kind !== "not_found") {
        return read;
      }
    }
    /** The body of one section, or `undefined` when the server has no such section. */
    const bodyOf = (index: number): unknown => {
      const read = reads[index];
      return read?.ok ? read.value : undefined;
    };

    // Lane ids are only known now, so a replay is a second round trip: one GET
    // per lane, from the start of its own page. No polling, no cursor kept
    // across reads — one paint, one set of reads. The page size is the route's
    // own default, which is the server's clamp; asking for a number here would
    // be a second clamp that could drift from it.
    const laneIds = laneIdsOf(bodyOf(0));

    /**
     * One lane's latest page.
     *
     * A page that is not caught up is the FIRST page of a long lane, and the
     * wire paints nothing for it — so a run with more events than one page would
     * show no event at all, at exactly the moment a person is watching for one.
     * One bounded second GET reads the tail instead: `after: latest - 1` asks for
     * the last event alone, which is caught up by construction. The cursor comes
     * from the page the server just answered, so there is still no clamp here.
     */
    const latestReplayOf = async (laneId: string): Promise<ApiResult<LaneEventReplay>> => {
      const first = await client.readLaneEvents(
        request.accessToken,
        request.workspaceId,
        chosen.sessionId,
        laneId,
        0,
      );
      if (!first.ok || first.value.caughtUp || first.value.latest <= 0) {
        return first;
      }
      return client.readLaneEvents(
        request.accessToken,
        request.workspaceId,
        chosen.sessionId,
        laneId,
        first.value.latest - 1,
      );
    };
    const replays = await Promise.all(laneIds.map(latestReplayOf));
    for (const replay of replays) {
      // The sibling rule, not a new one: `not_found` is an absent replay, so the
      // row keeps the facts the lanes read gave it and shows no durable event. A
      // vanished lane and an unreadable page are different answers — the first
      // says "there is nothing here to replay", the second says "there is
      // something here this build could not read". Dropping the second would
      // paint an unknown last event as a lane that never reported one.
      if (!replay.ok && replay.failure.kind !== "not_found") {
        return replay;
      }
    }
    const laneEvents: Record<string, unknown> = {};
    for (const [index, laneId] of laneIds.entries()) {
      const replay = replays[index];
      // A lane with no readable page is absent from the payload; an empty page
      // object would be a page that answered, which is a different claim.
      if (replay?.ok) {
        laneEvents[laneId] = replay.value;
      }
    }

    const assembled = missionControlFromWire({
      access: request.access,
      // Every read answered, so the surface is server-confirmed. The one case
      // that reaches here without all six is a 404 section, which is an absent
      // section rather than an unanswered one.
      connection: "live",
      at: request.at,
      session: view.value,
      lanes: bodyOf(0),
      laneEvents,
      plan: bodyOf(1),
      activity: bodyOf(2),
      comments: bodyOf(3),
      presence: bodyOf(4),
    });
    if (!assembled.ok) {
      return { ok: false, failure: malformed() };
    }

    const revoked = assembled.snapshot.participants.some(
      (participant) => participant.userId === request.userId && participant.removedAt !== undefined,
    );
    const access: MissionControlAccess = revoked ? "revoked" : request.access;
    return {
      ok: true,
      value: { ...assembled.snapshot, access, signedIn: true },
    };
  },
});

/**
 * The snapshot a workspace with no readable session paints.
 *
 * The list answered, so the connection is live and the next action is "no
 * session is open" — the honest sentence for a signed-in editor whose
 * workspace has nothing to show yet.
 */
const noSession = (request: ControlPlaneRequest): MissionControlSnapshot => {
  const assembled = missionControlFromWire({
    access: request.access,
    connection: "live",
    at: request.at,
  });
  // The fallback is unreachable — an empty payload always assembles — but a
  // reader that returned nothing here would leave a hole where a snapshot
  // should be, and the hole would be found by a caller, not by this file.
  return assembled.ok
    ? { ...assembled.snapshot, signedIn: true }
    : emptySnapshot(request.at, { signedIn: true, access: request.access });
};

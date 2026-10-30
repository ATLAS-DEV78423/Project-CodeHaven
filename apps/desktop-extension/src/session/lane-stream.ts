import { type LaneId, laneEventRecordSchema } from "@codehaven/contracts";
import type { ApiClient, ApiRealtimeTicket, ApiResult } from "./api-client.ts";
import type { MissionControlAgentStatus } from "./mission-control.ts";
import type { MissionControlLaneChange } from "./mission-control-wire.ts";

/**
 * The realtime lane stream: one connection, one loop, one file.
 *
 * WHY `fetch` AND NOT `EventSource`
 *
 * The extension host is Node, and `EventSource` is a browser API Node does not
 * provide. `fetch` with `response.body.getReader()` is the same mechanism with
 * no dependency and no shim: the caller's `AbortSignal` is what closes it.
 *
 * WHY THE PARSER BUFFERS
 *
 * A read is not a frame. TCP segmentation, a proxy and a proxy's buffer all
 * decide where a chunk ends, so a parser that assumed one read per frame would
 * pass a unit test and lose frames in production. Only a blank line ends a
 * frame; the bytes after the last `\n\n` stay buffered until the rest arrives.
 *
 * WHAT STOPS IT, AND WHAT DOES NOT
 *
 * `event: revoked` is the server saying the membership is gone: it stops and is
 * never retried, because reconnecting would hammer a refusal. A dropped
 * connection, a read error or an idle watchdog is retried with the server's own
 * `retry:` hint. `event: ready` reports whether this deployment has a lane log
 * at all — `lanes: false` is the degrade path, not an error.
 */

export type LaneStreamStatus = "unsupported" | "revoked" | "stopped";

/** One parsed frame. An absent key means the frame did not carry that field. */
export type SseFrame = {
  readonly event?: string;
  readonly id?: string;
  readonly data?: string;
  readonly retry?: number;
};

const AGENT_STATUSES: readonly MissionControlAgentStatus[] = [
  "idle",
  "working",
  "waiting",
  "interrupted",
];

const DEFAULT_RETRY_MS = 1_000;
/** Three missed 15 s heartbeats, plus a margin. */
const DEFAULT_IDLE_MS = 31_000;
/** A server value outside this range is a busy loop or a client that never returns. */
const RETRY_FLOOR_MS = 100;
const RETRY_CEILING_MS = 30_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * One frame, by the only grammar this stream writes.
 *
 * The server uses `\n` line endings, so this is not a general SSE parser: it
 * reads the four fields the stream sends and ignores a `:` comment. A frame
 * that carried none of them — a keep-alive — is `undefined` rather than an
 * empty event.
 */
export const parseFrame = (raw: string): SseFrame | undefined => {
  let event: string | undefined;
  let id: string | undefined;
  let data: string | undefined;
  let retry: number | undefined;

  for (const line of raw.split("\n")) {
    if (line.length === 0 || line.startsWith(":")) {
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 0) {
      continue;
    }
    const field = line.slice(0, colon);
    const afterColon = line.slice(colon + 1);
    // One leading space belongs to the framing, not to the value.
    const value = afterColon.startsWith(" ") ? afterColon.slice(1) : afterColon;

    if (field === "event") {
      event = value;
    } else if (field === "id") {
      id = value;
    } else if (field === "data") {
      // SSE joins several `data:` lines with a newline; the server sends one.
      data = data === undefined ? value : `${data}\n${value}`;
    } else if (field === "retry") {
      const ms = Number.parseInt(value, 10);
      if (Number.isFinite(ms)) {
        retry = ms;
      }
    }
  }

  if (event === undefined && id === undefined && data === undefined && retry === undefined) {
    return undefined;
  }
  return {
    ...(event === undefined ? {} : { event }),
    ...(id === undefined ? {} : { id }),
    ...(data === undefined ? {} : { data }),
    ...(retry === undefined ? {} : { retry }),
  };
};

/**
 * Split a buffer into complete frames and the incomplete tail.
 *
 * `rest` is the half frame. It is parsed when the next read completes it, and
 * discarded with the connection if the connection drops first — a partial
 * `data:` line is never an event.
 */
export const parseFrames = (
  buffer: string,
): { readonly frames: readonly SseFrame[]; readonly rest: string } => {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const frames: SseFrame[] = [];
  for (const part of parts) {
    const frame = parseFrame(part);
    if (frame !== undefined) {
      frames.push(frame);
    }
  }
  return { frames, rest };
};

const parseJson = (data: string | undefined): unknown => {
  if (data === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return undefined;
  }
};

const parseReady = (data: string | undefined): boolean | undefined => {
  const value = parseJson(data);
  return isObject(value) && typeof value.lanes === "boolean" ? value.lanes : undefined;
};

/**
 * The lane frame, validated by the contract's own record schema.
 *
 * `laneId` and `agentStatus` are the two facts the frame adds to the durable
 * record, and both are checked here: a status this build has no words for
 * cannot be painted, and a frame that cannot be painted is dropped rather than
 * guessed at. Whether the lane is on screen is the caller's question, not this
 * parser's.
 */
const parseLaneChange = (data: string | undefined): MissionControlLaneChange | undefined => {
  const value = parseJson(data);
  if (!isObject(value)) {
    return undefined;
  }
  const laneId = value.laneId;
  const agentStatus = value.agentStatus;
  if (typeof laneId !== "string" || laneId.length === 0) {
    return undefined;
  }
  if (!AGENT_STATUSES.includes(agentStatus as MissionControlAgentStatus)) {
    return undefined;
  }
  const event = laneEventRecordSchema.safeParse(value.event);
  if (!event.success) {
    return undefined;
  }
  return {
    laneId: laneId as LaneId,
    agentStatus: agentStatus as MissionControlAgentStatus,
    event: event.data,
  };
};

type PumpOutcome = "ended" | "revoked" | "aborted";

/**
 * One connection, until it ends.
 *
 * The idle watchdog is the part that matters: a stream that silently stops is
 * worse than one that fails, because the row simply freezes and nobody knows.
 * Every chunk resets it; 31 s without one aborts the connection so the loop can
 * reconnect and re-read.
 */
const pump = async (input: {
  readonly response: Response;
  readonly connection: AbortController;
  /** The loop's signal: when it aborts, the caller wants the stream to stop. */
  readonly outer: AbortSignal;
  readonly idleMs: number;
  readonly onFrame: (change: MissionControlLaneChange) => void;
  readonly onReady: (lanes: boolean) => void;
  readonly onRevoked: () => void;
  readonly onRetry: (ms: number) => void;
  readonly onLastEventId: (id: string) => void;
}): Promise<PumpOutcome> => {
  const reader = input.response.body?.getReader();
  if (reader === undefined) {
    return "ended";
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const arm = (): void => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
    }
    idleTimer = setTimeout(() => input.connection.abort(), input.idleMs);
  };
  arm();

  const dispatch = (frame: SseFrame): PumpOutcome | undefined => {
    if (frame.retry !== undefined) {
      input.onRetry(frame.retry);
    }
    if (frame.event === "ready") {
      const lanes = parseReady(frame.data);
      if (lanes !== undefined) {
        input.onReady(lanes);
      }
    } else if (frame.event === "activity") {
      // The id is the activity cursor and the only thing this client keeps from
      // an activity frame: the lane rows are not painted from it.
      if (frame.id !== undefined) {
        input.onLastEventId(frame.id);
      }
    } else if (frame.event === "lane") {
      const change = parseLaneChange(frame.data);
      // A malformed frame is dropped and the stream continues. It is not a
      // snapshot, so there is nothing to refuse, and blanking a working surface
      // over one bad frame would be worse than ignoring it.
      if (change !== undefined) {
        input.onFrame(change);
      }
    } else if (frame.event === "revoked") {
      input.onRevoked();
      return "revoked";
    }
    return undefined;
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      arm();
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseFrames(buffer);
      buffer = parsed.rest;
      for (const frame of parsed.frames) {
        const outcome = dispatch(frame);
        if (outcome !== undefined) {
          return outcome;
        }
      }
    }
  } catch {
    // An abort (watchdog or caller) and a dropped socket are both "this
    // connection is over"; the loop decides whether to retry.
  } finally {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
    }
    void reader.cancel().catch(() => undefined);
  }

  return input.outer.aborted ? "aborted" : "ended";
};

/** Resolves on the timer or on abort, and never rejects. */
const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal.removeEventListener("abort", finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });

export type LaneStreamInput = {
  readonly client: Pick<ApiClient, "mintRealtimeTicket" | "openEventStream">;
  /** Mints the credential immediately before each connect, including reconnects. */
  readonly mint: () => Promise<ApiResult<ApiRealtimeTicket>>;
  readonly workspaceId: string;
  readonly onFrame: (change: MissionControlLaneChange) => void;
  readonly onReady: (lanes: boolean) => void;
  /** A read that finishes before the new body is read, so no frame is lost. */
  readonly onReconnect: () => Promise<void>;
  readonly onRevoked: () => void;
  /** Ties the stream to a larger lifetime; `close()` is the other way out. */
  readonly signal?: AbortSignal;
  readonly retryMs?: number;
  readonly idleMs?: number;
};

export type LaneStreamHandle = {
  readonly close: () => void;
  readonly done: Promise<LaneStreamStatus>;
};

/**
 * The loop: mint, connect, read, wait, repeat.
 *
 * A wrapper type around this would be a second place to get the reconnect
 * wrong, so there is none. `done` never rejects: the caller has already been
 * told everything through the callbacks, and a rejection it did not await would
 * be an unhandled one.
 */
export const startLaneStream = (input: LaneStreamInput): LaneStreamHandle => {
  const controller = new AbortController();
  const idleMs = input.idleMs ?? DEFAULT_IDLE_MS;

  const close = (): void => {
    controller.abort();
    input.signal?.removeEventListener("abort", close);
  };

  const run = async (): Promise<LaneStreamStatus> => {
    let delay = input.retryMs ?? DEFAULT_RETRY_MS;
    let lastEventId: string | undefined;
    let connected = false;
    let retried401 = false;

    while (!controller.signal.aborted) {
      const minted = await input.mint();
      if (!minted.ok) {
        if (minted.failure.kind === "unsupported") {
          // No signing key: this deployment has no stream. That is the caller's
          // cue to keep its own reads, not a failure to report.
          return "unsupported";
        }
        if (minted.failure.kind === "forbidden") {
          input.onRevoked();
          return "revoked";
        }
        if (minted.failure.kind === "unauthorized") {
          // A dead credential is the account's business; this loop stops.
          return "stopped";
        }
        await wait(delay, controller.signal);
        continue;
      }
      if (controller.signal.aborted) {
        return "stopped";
      }

      const connection = new AbortController();
      // `close()` aborts the loop's controller, and every connection listens to
      // it: without this link a close would wait for the idle watchdog.
      const abortConnection = (): void => connection.abort();
      controller.signal.addEventListener("abort", abortConnection, { once: true });
      try {
        const opened = await input.client.openEventStream({
          ticket: minted.value.ticket,
          workspaceId: input.workspaceId,
          ...(lastEventId === undefined ? {} : { lastEventId }),
          signal: connection.signal,
        });
        if (!opened.ok) {
          if (opened.failure.kind === "unsupported") {
            return "unsupported";
          }
          if (opened.failure.kind === "forbidden") {
            input.onRevoked();
            return "revoked";
          }
          if (opened.failure.kind === "unauthorized") {
            // A server that reads the ticket only from the query answers 401.
            // One retry covers a rotation; a second would be a loop against a
            // refusal, and the honest answer then is "no stream, keep the reads".
            if (retried401) {
              return "stopped";
            }
            retried401 = true;
          }
          await wait(delay, controller.signal);
          continue;
        }
        retried401 = false;
        // The reconnect read finishes BEFORE the new body is read: a frame
        // applied to a snapshot that the read then replaces would be lost.
        if (connected) {
          await input.onReconnect();
        }
        connected = true;
        const outcome = await pump({
          response: opened.value,
          connection,
          outer: controller.signal,
          idleMs,
          onFrame: input.onFrame,
          onReady: input.onReady,
          onRevoked: input.onRevoked,
          onRetry: (ms) => {
            delay = Math.min(RETRY_CEILING_MS, Math.max(RETRY_FLOOR_MS, ms));
          },
          onLastEventId: (id) => {
            lastEventId = id;
          },
        });
        if (outcome === "revoked") {
          return "revoked";
        }
        if (outcome === "aborted") {
          return "stopped";
        }
        await wait(delay, controller.signal);
      } finally {
        controller.signal.removeEventListener("abort", abortConnection);
      }
    }
    return "stopped";
  };

  if (input.signal?.aborted === true) {
    controller.abort();
  } else {
    input.signal?.addEventListener("abort", close, { once: true });
  }

  const done = run().catch((): LaneStreamStatus => "stopped");
  return { close, done };
};

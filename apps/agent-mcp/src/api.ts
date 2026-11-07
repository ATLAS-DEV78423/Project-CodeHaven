import {
  type MessageListResult,
  type MessageReceiptPayload,
  type MessageReceiptResult,
  type MessageSendPayload,
  type MessageSendResult,
  messageListResultSchema,
  messageReceiptResultSchema,
  messageSendResultSchema,
} from "@codehaven/contracts";
import { type LaneCapability, LaneCapabilityError, readLaneCapability } from "./capability.ts";

/**
 * The message routes, as this server calls them.
 *
 * Three of the API's four message routes, and the contract owns their shapes:
 *
 * - `POST /v1/workspaces/:workspaceId/messages`
 * - `GET  /v1/workspaces/:workspaceId/messages?laneId=&limit=`
 * - `POST /v1/workspaces/:workspaceId/messages/receipt`
 *
 * The fourth — `POST /v1/workspaces/:workspaceId/lanes/:laneId/capability` —
 * mints the credential, and that is the product's job, not this server's.
 *
 * THE CREDENTIAL, AND WHERE IT TRAVELS
 *
 * The lane capability travels in `X-Codehaven-Lane-Capability`, which is the
 * API's own header for it. `Authorization: Bearer` belongs to a person
 * session: overloading it with a second credential kind would weaken the
 * person path, so this server sends only the lane header and never an
 * `Authorization` header (Ruling 4).
 *
 * Nothing here takes a workspace, a sender or a lane from the model. The
 * workspace and the lane are the configuration's, and the sender is the
 * capability's (Ruling 10).
 */
export type MessageApi = {
  readonly send: (payload: MessageSendPayload) => Promise<MessageSendResult>;
  readonly list: (query: {
    readonly laneId: string;
    readonly limit?: number;
  }) => Promise<MessageListResult>;
  readonly receipt: (payload: MessageReceiptPayload) => Promise<MessageReceiptResult>;
};

export type MessageApiOptions = {
  /** The API's base URL. */
  readonly apiUrl: string;
  /** The workspace the lane belongs to. */
  readonly workspaceId: string;
  /** The lane this server speaks as. */
  readonly laneId: string;
  /** The capability file. The token is read from it at request time. */
  readonly capabilityFile: string;
  /** The fetch implementation; the default is the platform's. */
  readonly fetchImpl?: typeof fetch;
  /** How long one request may take. */
  readonly timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * The bounded codes a refusal may carry.
 *
 * A code, never a sentence: the caller decides what to say, and a provider's
 * error text never travels through this boundary. The API's own error body is
 * not repeated either — it may quote the request, and the request carries the
 * body an agent wrote.
 */
export type MessageApiErrorCode =
  | "capability_unreadable"
  | "not_authorized"
  | "upstream_refused"
  | "upstream_unavailable"
  | "upstream_malformed";

/** A refusal, named by a code. */
export class MessageApiError extends Error {
  readonly code: MessageApiErrorCode;

  constructor(code: MessageApiErrorCode) {
    super(code);
    this.name = "MessageApiError";
    this.code = code;
  }
};

/** The header the API reads the lane capability from. */
export const LANE_CAPABILITY_HEADER = "X-Codehaven-Lane-Capability";

export const createMessageApi = (options: MessageApiOptions): MessageApi => {
  const base = options.apiUrl.replace(/\/+$/, "");
  const workspace = encodeURIComponent(options.workspaceId);
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  /** The token, read now: the file is the credential's home. */
  const token = async (): Promise<string> => {
    let capability: LaneCapability;
    try {
      capability = await readLaneCapability(options.capabilityFile);
    } catch (error) {
      if (error instanceof LaneCapabilityError) {
        throw new MessageApiError("capability_unreadable");
      }
      throw new MessageApiError("capability_unreadable");
    }
    return capability.token;
  };

  const headers = async (withBody: boolean): Promise<Record<string, string>> => ({
    [LANE_CAPABILITY_HEADER]: await token(),
    accept: "application/json",
    ...(withBody ? { "content-type": "application/json" } : {}),
  });

  /** Read the response, or refuse with a code. The body's content is never echoed. */
  const read = async (response: Response): Promise<unknown> => {
    if (response.status === 401 || response.status === 403) {
      await response.arrayBuffer().catch(() => undefined);
      throw new MessageApiError("not_authorized");
    }
    if (!response.ok) {
      await response.arrayBuffer().catch(() => undefined);
      throw new MessageApiError("upstream_refused");
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new MessageApiError("upstream_malformed");
    }
  };

  const request = async (
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<unknown> => {
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers: await headers(body !== undefined),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new MessageApiError("upstream_unavailable");
    }
    return read(response);
  };

  const send = async (payload: MessageSendPayload): Promise<MessageSendResult> => {
    const parsed = messageSendResultSchema.safeParse(
      await request("POST", `/v1/workspaces/${workspace}/messages`, payload),
    );
    if (!parsed.success) throw new MessageApiError("upstream_malformed");
    return parsed.data;
  };

  const list = async (query: {
    readonly laneId: string;
    readonly limit?: number;
  }): Promise<MessageListResult> => {
    const search = new URLSearchParams({ laneId: query.laneId });
    if (query.limit !== undefined) search.set("limit", String(query.limit));
    const parsed = messageListResultSchema.safeParse(
      await request("GET", `/v1/workspaces/${workspace}/messages?${search.toString()}`),
    );
    if (!parsed.success) throw new MessageApiError("upstream_malformed");
    return parsed.data;
  };

  const receipt = async (payload: MessageReceiptPayload): Promise<MessageReceiptResult> => {
    const parsed = messageReceiptResultSchema.safeParse(
      await request("POST", `/v1/workspaces/${workspace}/messages/receipt`, payload),
    );
    if (!parsed.success) throw new MessageApiError("upstream_malformed");
    return parsed.data;
  };

  return { send, list, receipt };
};

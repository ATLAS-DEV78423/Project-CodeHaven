import type { ToolSurface } from "./tools.ts";

/**
 * MCP over JSON-RPC 2.0.
 *
 * Only what a tool surface needs: `initialize`, `tools/list` and `tools/call`,
 * plus `ping`. There is no SDK in this repository and none is added — the
 * protocol is three methods and one transport, and the tool bodies are
 * ordinary HTTP calls.
 *
 * A tool that refuses answers with a result whose `isError` is true, not with
 * a JSON-RPC error: the refusal is something the model has to read, and the
 * model reads tool results. A JSON-RPC error is for a broken conversation.
 */

export const SERVER_NAME = "codehaven-agent-mcp";
export const SERVER_VERSION = "0.1.0";

/** The protocol versions this surface speaks. */
const SUPPORTED_PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18"] as const;
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

export type JsonRpcRequest = {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: unknown;
};

export type JsonRpcResponse = {
  readonly jsonrpc: "2.0";
  readonly id: number | string | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
};

const METHOD_NOT_FOUND = -32_601;
const INVALID_REQUEST = -32_600;
const INVALID_PARAMS = -32_602;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const error = (id: number | string | null, code: number, message: string): JsonRpcResponse => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

export type McpServer = {
  /** Answer one request. A notification gets no answer. */
  readonly handle: (request: JsonRpcRequest) => Promise<JsonRpcResponse | undefined>;
};

export const createMcpServer = (surface: ToolSurface): McpServer => {
  const handle = async (request: JsonRpcRequest): Promise<JsonRpcResponse | undefined> => {
    const id = typeof request.id === "number" || typeof request.id === "string" ? request.id : null;
    const isNotification = request.id === undefined || request.id === null;
    const method = typeof request.method === "string" ? request.method : undefined;
    if (method === undefined) {
      return isNotification ? undefined : error(id, INVALID_REQUEST, "invalid request");
    }
    const params = isRecord(request.params) ? request.params : {};

    switch (method) {
      case "initialize": {
        const requested = params.protocolVersion;
        const protocolVersion =
          typeof requested === "string" &&
          (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : DEFAULT_PROTOCOL_VERSION;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          },
        };
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return undefined;
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: surface.tools } };
      case "tools/call": {
        const name = params.name;
        if (typeof name !== "string") {
          return error(id, INVALID_PARAMS, "tools/call needs a tool name");
        }
        const result = await surface.call(name, params.arguments);
        return { jsonrpc: "2.0", id, result };
      }
      default:
        return isNotification ? undefined : error(id, METHOD_NOT_FOUND, "method not found");
    }
  };

  return { handle };
};

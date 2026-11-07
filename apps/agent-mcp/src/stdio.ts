import { jsonLines } from "@codehaven/agent-core";
import type { JsonRpcRequest, McpServer } from "./protocol.ts";

/**
 * The stdio transport: one JSON-RPC message per line, in both directions.
 *
 * MCP's stdio transport is newline-delimited JSON — not the LSP framing with
 * `Content-Length` headers. The framing rule itself is not written here: it is
 * `jsonLines`, the same reader the Claude and Codex adapters use, because a
 * line split across two reads is the classic bug in it and one copy of the
 * rule is one place to get it wrong.
 *
 * A line that is not JSON ends the input stream. `jsonLines` refuses to
 * continue past a line it cannot parse rather than dropping it, and a dropped
 * request is a client waiting for an answer that never comes.
 */
export type StdioServerOptions = {
  /** The lines the provider writes. */
  readonly input: AsyncIterable<string>;
  /** Where an answer goes. */
  readonly output: (line: string) => void;
  readonly server: McpServer;
};

const PARSE_ERROR = -32_700;

export const runStdioServer = async (options: StdioServerOptions): Promise<void> => {
  try {
    for await (const value of jsonLines(options.input)) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
      const response = await options.server.handle(value as JsonRpcRequest);
      if (response !== undefined) options.output(JSON.stringify(response));
    }
  } catch {
    options.output(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: PARSE_ERROR, message: "the request could not be read" },
      }),
    );
  }
};

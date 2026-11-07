/// <reference types="node" />
import { createMessageApi } from "./api.ts";
import { type AgentMcpConfig, readConfigFile } from "./config.ts";
import { createMcpServer } from "./protocol.ts";
import { runStdioServer } from "./stdio.ts";
import { createToolSurface } from "./tools.ts";

/**
 * The agent-facing MCP server — increment I7.
 *
 *     node <abs>/apps/agent-mcp/dist/server.js --config <abs>/config.json
 *
 * A provider spawns this program as an MCP server and the agent it runs calls
 * three tools: `send_message`, `get_messages` and `acknowledge_messages`. The
 * server holds one credential — the lane capability in the file the
 * configuration names — and it acts as that lane and no other.
 *
 * WHAT THIS PROGRAM DOES NOT DO
 *
 * It does not read the repository, it does not write to it, and it does not
 * read the user's configuration: it reads two files it was pointed at and
 * speaks HTTP to the API. Nothing here logs: the protocol owns stdout, and a
 * message body is content that must not reach a log (AGENTS.md §5.3).
 */

/** The configuration file's path, from the command line. */
const configPathOf = (args: readonly string[]): string | undefined => {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--config") {
      const value = args[index + 1];
      return value === undefined || value.startsWith("--") ? undefined : value;
    }
    if (argument?.startsWith("--config=")) {
      const value = argument.slice("--config=".length);
      return value.length === 0 ? undefined : value;
    }
  }
  return undefined;
};

/** stdin as lines of text. */
const stdinLines = async function* (): AsyncGenerator<string> {
  for await (const chunk of process.stdin) {
    yield typeof chunk === "string" ? chunk : chunk.toString("utf8");
  }
};

const main = async (): Promise<void> => {
  const configPath = configPathOf(process.argv.slice(2));
  if (configPath === undefined) {
    process.stderr.write("the server needs --config <file>\n");
    process.exitCode = 2;
    return;
  }
  let config: AgentMcpConfig;
  try {
    config = await readConfigFile(configPath);
  } catch {
    // The path and the file's contents are not echoed: a path can be a secret.
    process.stderr.write("the configuration could not be used\n");
    process.exitCode = 2;
    return;
  }
  const api = createMessageApi({
    apiUrl: config.apiUrl,
    workspaceId: config.workspaceId,
    laneId: config.laneId,
    capabilityFile: config.capabilityFile,
  });
  const surface = createToolSurface({ config, api });
  const server = createMcpServer(surface);
  await runStdioServer({
    input: stdinLines(),
    output: (line) => {
      process.stdout.write(`${line}\n`);
    },
    server,
  });
};

void main();

/** Safe provider metadata that can identify a browser or web tool. */
export type BrowserActivitySignal = {
  readonly name?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly command?: string;
  readonly server?: string;
  readonly tool?: string;
};

export type BrowserActivityTracker = {
  start(id: string): "started" | undefined;
  finish(id: string): "finished" | undefined;
};

export const createBrowserActivityTracker = (): BrowserActivityTracker => {
  const active = new Set<string>();
  return {
    start(id) {
      const wasIdle = active.size === 0;
      active.add(id);
      return wasIdle && active.size > 0 ? "started" : undefined;
    },
    finish(id) {
      if (!active.delete(id) || active.size > 0) return undefined;
      return "finished";
    },
  };
};

const WEB_TOOL = /(?:browser-use|browser_use|firecrawl|playwright|puppeteer|selenium|webdriver|chrome-devtools|browser_[a-z0-9_-]*|websearch|webfetch|web_search|web_fetch|web_scrape|web_crawl|mcp__firecrawl__[a-z0-9_-]*|mcp__browser_use__[a-z0-9_-]*|curl|wget|httpie)/i;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=(?:[^\s]*|"[^"]*"|'[^']*')$/;

const WEB_EXECUTABLE = /^(?:browser-use|browser_use|firecrawl|playwright|puppeteer|selenium|webdriver|chrome-devtools|websearch|webfetch|web_search|web_fetch|web_scrape|web_crawl|mcp__firecrawl__[a-z0-9_-]*|mcp__browser_use__[a-z0-9_-]*|curl|wget|httpie|http|invoke-webrequest|invoke-restmethod|iwr|irm)$/i;
const WRAPPER = /^(?:bash|sh|zsh|cmd|powershell|pwsh)$/i;
const WRAPPER_COMMAND = /^(?:-c|-lc|-ic|\/c|\/k|-command|-command:|\/command)$/i;

const commandWords = (command: string): string[] => {
  const words = command.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s]+)/g) ?? [];
  return words.map((word) => word.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, "$1$2"));
};

const executableIsWebTool = (command: string): boolean => {
  const words = commandWords(command);
  while (words.length > 1 && ENV_ASSIGNMENT.test(words[0] ?? "")) words.shift();
  const executable = (words[0] ?? "").replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
  if (WEB_EXECUTABLE.test(executable)) return true;
  if (!WRAPPER.test(executable)) return false;
  const commandOption = words.findIndex((word) => WRAPPER_COMMAND.test(word));
  if (commandOption < 0 || words[commandOption + 1] === undefined) return false;
  return executableIsWebTool(words.slice(commandOption + 1).join(" "));
};

/** Classify from names and titles, or a known executable (including shell payloads). */
export const isBrowserActivitySignal = (input: BrowserActivitySignal): boolean => {
  for (const key of ["name", "title", "kind", "server", "tool"] as const) {
    const value = input[key];
    if (typeof value === "string" && WEB_TOOL.test(value)) return true;
  }
  if (typeof input.command !== "string") return false;
  return executableIsWebTool(input.command.trim());
};

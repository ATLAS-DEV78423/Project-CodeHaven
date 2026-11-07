import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserActivityTracker, isBrowserActivitySignal } from "../src/browser-activity.ts";

test("browser activity recognizes known browser and web tool names", () => {
  for (const name of [
    "browser-use", "browser_use", "firecrawl", "playwright", "puppeteer", "selenium",
    "webdriver", "chrome-devtools", "browser_open", "WebSearch", "WebFetch", "web_search",
    "web_fetch", "web_scrape", "web_crawl", "mcp__firecrawl__scrape", "mcp__browser_use__open",
    "curl", "wget", "httpie",
  ]) assert.equal(isBrowserActivitySignal({ name }), true, name);
});

test("commands classify by executable only, after environment assignments", () => {
  assert.equal(isBrowserActivitySignal({ command: "HTTP_PROXY=local curl https://example.test" }), true);
  assert.equal(isBrowserActivitySignal({ command: "npm run build" }), false);
  assert.equal(isBrowserActivitySignal({ command: "node /work/browser/scrape.js" }), false);
  assert.equal(isBrowserActivitySignal({ command: "sed -i file" }), false);
  assert.equal(isBrowserActivitySignal({ command: "bash -lc 'curl https://example.test'" }), true);
  assert.equal(isBrowserActivitySignal({ command: "sh -c 'wget https://example.test'" }), true);
  assert.equal(isBrowserActivitySignal({ command: "zsh -ic 'http https://example.test'" }), true);
  assert.equal(isBrowserActivitySignal({ command: "cmd /c \"curl https://example.test\"" }), true);
  assert.equal(isBrowserActivitySignal({ command: "powershell -Command \"Invoke-WebRequest https://example.test\"" }), true);
  assert.equal(isBrowserActivitySignal({ command: "pwsh -Command 'playwright open https://example.test'" }), true);
  assert.equal(isBrowserActivitySignal({ command: "bash -lc 'npm run build'" }), false);
  assert.equal(isBrowserActivitySignal({ command: "grep curl notes.txt" }), false);
});

test("browser activity tracker emits only empty/non-empty edges", () => {
  const tracker = createBrowserActivityTracker();
  assert.equal(tracker.start("A"), "started");
  assert.equal(tracker.start("A"), undefined);
  assert.equal(tracker.start("B"), undefined);
  assert.equal(tracker.finish("A"), undefined);
  assert.equal(tracker.finish("unknown"), undefined);
  assert.equal(tracker.finish("B"), "finished");
  assert.equal(tracker.finish("B"), undefined);
});

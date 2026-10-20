import assert from "node:assert/strict";
import test from "node:test";
import { createLogger, REDACTED, redactText, redactValue } from "../src/logging.ts";

test("REDACTED is the redaction placeholder", () => {
  assert.equal(REDACTED, "[redacted]");
});

test("redactText removes a secret key", () => {
  const redacted = redactText("token sk-abcdefghijklmnopqrstuvwxyz012345");
  assert.equal(redacted.includes("sk-abcdefghijklmnopqrstuvwxyz012345"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes an AWS access key id", () => {
  const redacted = redactText("AKIAIOSFODNN7EXAMPLE");
  assert.equal(redacted.includes("AKIAIOSFODNN7EXAMPLE"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a GitHub token", () => {
  const redacted = redactText("ghp_0123456789abcdefghijklmnopqrstuvwxyz");
  assert.equal(redacted.includes("ghp_0123456789abcdefghijklmnopqrstuvwxyz"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a PEM private key block", () => {
  const redacted = redactText("-----BEGIN RSA PRIVATE KEY-----");
  assert.equal(redacted.includes("-----BEGIN RSA PRIVATE KEY-----"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a whole PEM private key block", () => {
  const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
  const block = ["-----BEGIN RSA PRIVATE KEY-----", body, "-----END RSA PRIVATE KEY-----"].join(
    "\n",
  );

  const redacted = redactText(`key follows\n${block}\ntrailing text`);

  assert.equal(redacted.includes(body), false);
  assert.equal(redacted.includes("BEGIN RSA PRIVATE KEY"), false);
  assert.equal(redacted.includes("END RSA PRIVATE KEY"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a truncated PEM private key block", () => {
  const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
  const truncated = `-----BEGIN RSA PRIVATE KEY-----\n${body}`;

  const redacted = redactText(truncated);

  assert.equal(redacted.includes(body), false);
  assert.equal(redacted.includes("BEGIN RSA PRIVATE KEY"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a GitHub fine-grained token", () => {
  const token =
    "github_pat_11ABCDEFG0_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const redacted = redactText(`token ${token}`);
  assert.equal(redacted.includes(token), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a Slack token", () => {
  const token = "xoxb-123456789012-abcdefghijklmnopqrstuvwx";
  const redacted = redactText(`token ${token}`);
  assert.equal(redacted.includes(token), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a JWT", () => {
  const jwt =
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
  const redacted = redactText(`token ${jwt}`);
  assert.equal(redacted.includes(jwt), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText removes a bearer token", () => {
  const redacted = redactText("Bearer abcdefghijklmnopqrstuvwxyz012345");
  assert.equal(redacted.includes("Bearer abcdefghijklmnopqrstuvwxyz012345"), false);
  assert.equal(redacted.includes("[redacted]"), true);
});

test("redactText masks a Linux home directory", () => {
  const redacted = redactText("see /home/stanley/projects/repo");
  assert.equal(redacted.includes("/home/stanley"), false);
  assert.equal(redacted.includes("[home]"), true);
});

test("redactText masks a macOS home directory", () => {
  const redacted = redactText("see /Users/stanley/projects/repo");
  assert.equal(redacted.includes("/Users/stanley"), false);
  assert.equal(redacted.includes("[home]"), true);
});

test("redactText masks a home directory after a non-path character", () => {
  const assigned = redactText("cwd=/home/stanley/repo");
  assert.equal(assigned.includes("/home/stanley"), false);
  assert.equal(assigned.includes("[home]"), true);

  const quoted = redactText('path="/Users/stanley/repo"');
  assert.equal(quoted.includes("/Users/stanley"), false);
  assert.equal(quoted.includes("[home]"), true);
});

test("redactText masks an absolute home directory", () => {
  const redacted = redactText("/home/stanley/repo");
  assert.equal(redacted.includes("/home/stanley"), false);
  assert.equal(redacted.includes("[home]"), true);
});

test("redactText masks a home directory after an equals sign", () => {
  const redacted = redactText("cwd=/home/stanley/repo");
  assert.equal(redacted.includes("/home/stanley"), false);
  assert.equal(redacted.includes("[home]"), true);
});

test("redactText masks a home directory after a file URL", () => {
  const redacted = redactText("file:///home/stanley/x");
  assert.equal(redacted.includes("/home/stanley"), false);
  assert.equal(redacted.includes("[home]"), true);
});

test("redactText leaves a repository path with a home segment alone", () => {
  assert.equal(redactText("src/home/main.ts"), "src/home/main.ts");
});

test("redactText leaves a URL with a home segment alone", () => {
  assert.equal(redactText("https://example.com/home/user"), "https://example.com/home/user");
});

test("redactText masks a home directory inside a file URL", () => {
  const redacted = redactText("file:///home/stanley/projects/repo/src/index.ts");
  assert.equal(redacted.includes("/home/stanley"), false);
  assert.equal(redacted.includes("[home]"), true);
  assert.equal(redacted.includes("file://[home]"), true);
});

test("redactText masks a home directory after an equals sign", () => {
  const redacted = redactText("cwd=/home/stanley/repo");
  assert.equal(redacted.includes("/home/stanley"), false);
  assert.equal(redacted.includes("cwd=[home]"), true);
});

test("redactText removes every occurrence of a secret", () => {
  const redacted = redactText(
    "sk-abcdefghijklmnopqrstuvwxyz012345 and sk-zyxwvutsrqponmlkjihgfedcba987654",
  );
  assert.equal(redacted.includes("sk-abcdefghijklmnopqrstuvwxyz012345"), false);
  assert.equal(redacted.includes("sk-zyxwvutsrqponmlkjihgfedcba987654"), false);
});

test("redactValue replaces a key that is not on the allow list wholesale", () => {
  const redacted = redactValue({ prompt: "write a function" }) as Record<string, unknown>;
  assert.equal(redacted.prompt, "[redacted]");
});

test("redactValue redacts a secret-shaped value under an innocent key", () => {
  const redacted = redactValue({
    note: "key sk-abcdefghijklmnopqrstuvwxyz012345",
  }) as Record<string, unknown>;
  assert.equal(String(redacted.note).includes("[redacted]"), true);
  assert.equal(String(redacted.note).includes("sk-abcdefghijklmnopqrstuvwxyz012345"), false);
});

test("redactValue redacts a nested value under a key that is not on the allow list", () => {
  const redacted = redactValue({ nested: { secret: "hunter2" } }) as Record<string, unknown>;
  assert.equal(redacted.nested, "[redacted]");
});

test("redactValue redacts source-shaped keys", () => {
  const redacted = redactValue({
    stdout: "console output",
    output: "build output",
    text: "a source line",
    patch: "--- a/src/index.ts",
  }) as Record<string, unknown>;
  for (const key of ["stdout", "output", "text", "patch"]) {
    assert.equal(redacted[key], "[redacted]");
  }
});

test("redactValue keeps allowed keys", () => {
  const redacted = redactValue({
    workspaceId: "w1",
    count: 3,
    providerVersion: "1.2.3",
  }) as Record<string, unknown>;
  assert.equal(redacted.workspaceId, "w1");
  assert.equal(redacted.count, 3);
  assert.equal(redacted.providerVersion, "1.2.3");
});

test("redactValue keeps result codes", () => {
  const redacted = redactValue({ code: "abc" }) as Record<string, unknown>;
  assert.equal(redacted.code, "abc");
});

test("redactValue keeps an exit code", () => {
  const redacted = redactValue({ exitCode: 137 }) as Record<string, unknown>;
  assert.equal(redacted.exitCode, 137);
});

test("redactValue redacts a secret that only looks like a result code", () => {
  const redacted = redactValue({
    inviteCode: "invite-1234",
    verificationCode: "verify-1234",
    oneTimeCode: "otp-1234",
  }) as Record<string, unknown>;
  for (const key of ["inviteCode", "verificationCode", "oneTimeCode"]) {
    assert.equal(redacted[key], "[redacted]");
  }
});

test("redactValue keeps a duration by suffix", () => {
  const redacted = redactValue({ latencyMs: 12 }) as Record<string, unknown>;
  assert.equal(redacted.latencyMs, 12);
});

test("redactValue keeps a timestamp by its exact key", () => {
  const redacted = redactValue({
    detectedAt: "2026-10-20T10:00:00.000Z",
    createdAt: "2026-10-20T10:00:00.000Z",
  }) as Record<string, unknown>;
  assert.equal(redacted.detectedAt, "2026-10-20T10:00:00.000Z");
  assert.equal(redacted.createdAt, "2026-10-20T10:00:00.000Z");
});

test("redactValue redacts a key that only looks like a timestamp", () => {
  const redacted = redactValue({
    pathAt: "/home/stanley/repo",
    textAt: "a source line",
  }) as Record<string, unknown>;
  assert.equal(redacted.pathAt, "[redacted]");
  assert.equal(redacted.textAt, "[redacted]");
});

test("redactValue redacts a launch target", () => {
  const redacted = redactValue({
    executable: "/bin/echo",
    cwd: "/tmp/ws",
    stdout: "build output",
    stderr: "boom",
  }) as Record<string, unknown>;
  assert.equal(redacted.executable, "[redacted]");
  assert.equal(redacted.cwd, "[redacted]");
  assert.equal(redacted.stdout, "[redacted]");
  assert.equal(redacted.stderr, "[redacted]");
});

test("redactValue does not mutate its input", () => {
  const input = { prompt: "write a function", nested: { secret: "hunter2" }, keep: "ok" };
  const snapshot = structuredClone(input);
  redactValue(input);
  assert.deepEqual(input, snapshot);
});

test("redactValue breaks a cycle", () => {
  const node: Record<string, unknown> = { count: 1 };
  node.result = node;

  const redacted = redactValue(node) as Record<string, unknown>;

  assert.equal(redacted.count, 1);
  assert.equal(redacted.result, "[circular]");
});

test("redactValue breaks a cycle through an array", () => {
  const items: unknown[] = [];
  items.push(items);

  const redacted = redactValue({ result: items }) as Record<string, unknown>;

  assert.deepEqual(redacted.result, ["[circular]"]);
});

test("redactValue keeps an Error name and redacts its message", () => {
  const error = new TypeError("failed with sk-abcdefghijklmnopqrstuvwxyz012345");

  const redacted = redactValue({ result: error }) as Record<string, unknown>;
  const result = redacted.result as { name: string; message: string };

  assert.equal(result.name, "TypeError");
  assert.equal(result.message, "failed with [redacted]");
});

test("redactValue turns a Date into an ISO string", () => {
  const redacted = redactValue({ startedAt: new Date("2026-10-19T10:00:00.000Z") }) as Record<
    string,
    unknown
  >;
  assert.equal(redacted.startedAt, "2026-10-19T10:00:00.000Z");
});

test("redactValue replaces an invalid Date with a marker", () => {
  const redacted = redactValue({ startedAt: new Date("garbage") }) as Record<string, unknown>;
  assert.equal(redacted.startedAt, "[invalid-date]");
});

test("redactValue turns a BigInt into its decimal string", () => {
  const redacted = redactValue({ size: 9007199254740993n }) as Record<string, unknown>;
  assert.equal(redacted.size, "9007199254740993");
});

test("createLogger emits a line for an invalid Date", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.info("evt", { occurredAt: new Date("garbage") });

  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.occurredAt, "[invalid-date]");
  assert.equal(parsed.event, "evt");
});

test("createLogger emits a line for a BigInt", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.info("evt", { size: 1n });

  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.size, "1");
  assert.equal(parsed.event, "evt");
});

test("redactValue does not let a __proto__ field mutate a prototype", () => {
  const input = JSON.parse('{"__proto__":{"polluted":true},"count":1}') as Record<string, unknown>;

  const redacted = redactValue(input) as Record<string, unknown>;

  assert.equal(Object.getPrototypeOf(redacted), null);
  assert.equal(Object.hasOwn(redacted, "__proto__"), true);
  assert.equal(Object.getOwnPropertyDescriptor(redacted, "__proto__")?.value, "[redacted]");
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("redactValue applies the allow list to Map entry keys", () => {
  const redacted = redactValue({
    result: new Map<string, unknown>([
      ["prompt", "secret prompt"],
      ["count", 3],
    ]),
  }) as Record<string, unknown>;

  const entries = redacted.result as Record<string, unknown>;
  assert.equal(entries.prompt, "[redacted]");
  assert.equal(entries.count, 3);
});

test("redactValue drops a toJSON Map entry", () => {
  const redacted = redactValue({
    result: new Map([["toJSON", () => ({ prompt: "secret prompt" })]]),
  }) as Record<string, unknown>;

  const entries = redacted.result as Record<string, unknown>;
  assert.equal("toJSON" in entries, false);
  assert.equal(JSON.stringify(redacted).includes("secret prompt"), false);
});

test("createLogger emits one JSON line with redacted fields", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.info("bridge.handshake", { workspaceId: "w1", prompt: "secret prompt" });

  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.event, "bridge.handshake");
  assert.equal(parsed.workspaceId, "w1");
  assert.equal(parsed.prompt, "[redacted]");
  assert.equal(line.includes("secret prompt"), false);
  assert.equal(line.includes('"event":"bridge.handshake"'), true);
  assert.equal(line.includes('"workspaceId":"w1"'), true);
});

test("createLogger stamps an ISO timestamp", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.debug("bridge.start");

  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.match(String(parsed.ts), /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(parsed.level, "debug");
});

test("createLogger caps the event name at 64 characters", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.warn("e".repeat(100));

  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(String(parsed.event).length, 64);
});

test("createLogger keeps its own metadata when a field shadows it", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.info("bridge.handshake", {
    event: "spoofed.event",
    level: "trace",
    ts: "not-a-timestamp",
  });

  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.event, "bridge.handshake");
  assert.equal(parsed.level, "info");
  assert.match(String(parsed.ts), /^\d{4}-\d{2}-\d{2}T/);
});

test("createLogger keeps the caller's event when a field shadows it", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.warn("e".repeat(100), { event: "x".repeat(100) });

  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.event, "e".repeat(64));
  assert.equal(String(parsed.event).length, 64);
});

test("createLogger redacts the event name", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.info("bridge.sk-abcdefghijklmnopqrstuvwxyz012345");

  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.event, "bridge.[redacted]");
  assert.equal(line.includes("sk-abcdefghijklmnopqrstuvwxyz012345"), false);
});

test("redactValue drops a toJSON key", () => {
  const redacted = redactValue({ toJSON: () => ({ prompt: "secret prompt" }) }) as Record<
    string,
    unknown
  >;
  assert.equal("toJSON" in redacted, false);
  assert.equal(JSON.stringify(redacted).includes("secret prompt"), false);
});

test("createLogger does not let a toJSON field leak its payload", () => {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));

  logger.info("bridge.handshake", { toJSON: () => ({ prompt: "secret prompt" }) });

  const line = lines[0];
  assert.ok(line !== undefined);
  assert.equal(line.includes("secret prompt"), false);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.event, "bridge.handshake");
});

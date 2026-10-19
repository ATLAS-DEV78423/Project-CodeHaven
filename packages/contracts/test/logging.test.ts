import assert from "node:assert/strict";
import test from "node:test";
import { REDACTED, createLogger, redactText, redactValue } from "../src/logging.ts";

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

test("redactText removes every occurrence of a secret", () => {
  const redacted = redactText(
    "sk-abcdefghijklmnopqrstuvwxyz012345 and sk-zyxwvutsrqponmlkjihgfedcba987654",
  );
  assert.equal(redacted.includes("sk-abcdefghijklmnopqrstuvwxyz012345"), false);
  assert.equal(redacted.includes("sk-zyxwvutsrqponmlkjihgfedcba987654"), false);
});

test("redactValue replaces a denied key wholesale", () => {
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

test("redactValue redacts nested objects recursively", () => {
  const redacted = redactValue({ nested: { secret: "hunter2" } }) as {
    nested: Record<string, unknown>;
  };
  assert.equal(redacted.nested.secret, "[redacted]");
});

test("redactValue keeps ordinary values", () => {
  const redacted = redactValue({ keep: "ok" }) as Record<string, unknown>;
  assert.equal(redacted.keep, "ok");
});

test("redactValue keeps result codes", () => {
  const redacted = redactValue({ code: "abc" }) as Record<string, unknown>;
  assert.equal(redacted.code, "abc");
});

test("redactValue does not mutate its input", () => {
  const input = { prompt: "write a function", nested: { secret: "hunter2" }, keep: "ok" };
  const snapshot = structuredClone(input);
  redactValue(input);
  assert.deepEqual(input, snapshot);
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

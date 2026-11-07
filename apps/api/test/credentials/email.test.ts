import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../../src/adapters/memory-credentials.ts";
import {
  createFileEmailPort,
  createRecordingEmailPort,
  createResendEmailPort,
} from "../../src/credentials/email.ts";
import { identityPortsOf } from "../../src/identity.ts";

/**
 * The three credential stores, from the memory adapters rather than hand-written
 * stubs: a stub that drifts from `AccountPort` is a test that stops compiling
 * for a reason unrelated to what it asserts.
 */
const stores = () => ({
  accounts: createMemoryAccountPort(),
  credentials: createMemoryCredentialPort(),
  challenges: createMemoryChallengePort(),
});

/**
 * The delivery seam.
 *
 * The identity rules own the port and the provider is a deployment choice, so
 * what is asserted here is only the part a deployment can get wrong: that the
 * development channel is readable, that the real one refuses to lie about a
 * failure, and that neither of them can be smuggled into production.
 */

const MESSAGE = {
  to: "dev@codehaven.dev",
  subject: "Your CodeHaven verification code",
  body: "Your CodeHaven verification code is 123456. It expires in 10 minutes.",
};

describe("the in-memory recorder", () => {
  it("keeps every message, in order, and sends nothing", async () => {
    const port = createRecordingEmailPort();
    await port.send(MESSAGE);
    assert.deepEqual(port.sent, [MESSAGE]);
  });
});

describe("the file channel", () => {
  it("writes one readable file per message, without the address in the name", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codehaven-mail-"));
    const port = createFileEmailPort({ dir });

    await port.send(MESSAGE);
    await port.send({ ...MESSAGE, to: "second@codehaven.dev" });

    const names = (await readdir(dir)).sort();
    // Two messages to one address must not overwrite each other, and a listing
    // of the directory must not also be a list of the deployment's users.
    assert.equal(names.length, 2);
    assert.equal(new Set(names).size, 2);
    assert.equal(names.every((name) => name.endsWith(".txt")), true);
    assert.equal(
      names.some((name) => name.includes("codehaven.dev")),
      false,
    );

    const bodies = await Promise.all(names.map((name) => readFile(join(dir, name), "utf8")));
    const first = bodies.find((body) => body.includes("To: dev@codehaven.dev"));
    assert.equal(first !== undefined, true);
    assert.equal(first?.includes("123456"), true);
  });

  it("does not overwrite earlier files after a restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codehaven-mail-"));
    const before = createFileEmailPort({ dir });
    await before.send(MESSAGE);
    // A new port on the same dir is a restart. Names must not collide.
    const after = createFileEmailPort({ dir });
    await after.send({ ...MESSAGE, to: "second@codehaven.dev" });

    const names = (await readdir(dir)).sort();
    assert.equal(names.length, 2);
    assert.equal(new Set(names).size, 2);
  });

  it("is refused in production, because a file is not an inbox", () => {
    // The gate is `identityPortsOf`'s, and this adapter has to trip it: an
    // adapter that recorded to disk while passing the check would issue codes
    // to nobody and answer `ok`.
    assert.throws(
      () =>
        identityPortsOf({
          env: { NODE_ENV: "production", CODEHAVEN_AUTH_HMAC_KEY: "x".repeat(40) },
          credentials: stores(),
          email: createFileEmailPort({ dir: join(tmpdir(), "never-written") }),
        }),
      /recording email port/,
    );
  });
});

describe("the provider channel", () => {
  it("posts the message as text, with the key in the header and never the body", async () => {
    const seen: Array<{ url: string; authorization: string | null; body: unknown }> = [];
    const port = createResendEmailPort({
      apiKey: "re_test_key",
      from: "CodeHaven <no-reply@codehaven.dev>",
      fetch: async (input, init) => {
        seen.push({
          url: String(input),
          authorization: new Headers(init?.headers).get("authorization"),
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        return new Response(JSON.stringify({ id: "message-1" }), { status: 200 });
      },
    });

    await port.send(MESSAGE);

    assert.equal(seen[0]?.url, "https://api.resend.com/emails");
    assert.equal(seen[0]?.authorization, "Bearer re_test_key");
    assert.deepEqual(seen[0]?.body, {
      from: "CodeHaven <no-reply@codehaven.dev>",
      to: ["dev@codehaven.dev"],
      subject: MESSAGE.subject,
      text: MESSAGE.body,
    });
  });

  it("throws on a refusal instead of reporting a delivery that did not happen", async () => {
    // A swallowed failure here would let registration answer 201 while no code
    // was ever issued, and the person would wait for an email that does not exist.
    const port = createResendEmailPort({
      apiKey: "re_test_key",
      from: "no-reply@codehaven.dev",
      fetch: async () => new Response('{"message":"domain is not verified"}', { status: 403 }),
    });

    await assert.rejects(port.send(MESSAGE), (error: unknown) => {
      assert.ok(error instanceof Error);
      // The status is named; the key and the body are not.
      assert.equal(error.message.includes("403"), true);
      assert.equal(error.message.includes("re_test_key"), false);
      assert.equal(error.message.includes("123456"), false);
      return true;
    });
  });

  it("is accepted in production, because it is the one that delivers", () => {
    const port = createResendEmailPort({
      apiKey: "re_test_key",
      from: "no-reply@codehaven.dev",
      fetch: async () => new Response("{}", { status: 200 }),
    });
    const composed = identityPortsOf({
      env: { NODE_ENV: "production", CODEHAVEN_AUTH_HMAC_KEY: "x".repeat(40) },
      credentials: stores(),
      email: port,
    });
    assert.equal(composed?.email, port);
  });
});

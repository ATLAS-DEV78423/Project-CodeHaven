import { afterEach, describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Account } from "../../src/pages/account/Account.tsx";
import { Devices } from "../../src/pages/account/Devices.tsx";
import { Notifications } from "../../src/pages/account/Notifications.tsx";
import { Password } from "../../src/pages/account/Password.tsx";
import { readAccount } from "../../src/lib/api.ts";

/**
 * The profile the API sends, in the shape `GET /v1/account` answers with.
 *
 * The strings are distinctive on purpose: a page that showed a name it made up
 * — or the fixture session this page used to render — would show something
 * else, and this test would say so.
 */
const SERVER_ACCOUNT = {
  userId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
  email: "kestrel.vane@acme.dev",
  displayName: "Kestrel Vane",
  emailVerified: true,
};

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** The api layer's fetch, answered with the server's payload. */
const stubTheApi = (body: unknown): void => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
};

describe("account settings", () => {
  it("lists devices with a last-seen time and a revoke action", () => {
    const html = renderToHtml(<Devices />);
    expect(html).toContain("Revoke");
    expect(html).toMatch(/last seen/i);
    expect(html).toContain("Sign out everywhere");
  });

  it("says in the render that no route reports the device list", () => {
    const html = renderToHtml(<Devices />);
    // There is no devices route in apps/api. The rows stay as the shape they
    // are, and the page says so where a reader sees it.
    expect(html).toContain("no route reports");
    expect(html).toContain("shape");
  });

  it("says notification preferences have no route yet, and disables the switches", () => {
    const html = renderToHtml(<Notifications />);
    expect(html).toContain("no route");
    expect(html).toContain('role="switch"');
    expect(html).not.toMatch(/<button[^>]*role="switch"(?![^>]*disabled)[^>]*>/);
  });

  it("warns that a password change signs out every device, and repeats the sign-up rule", () => {
    const html = renderToHtml(<Password />);
    expect(html).toContain("every device");
    expect(html).toContain("Must be at least 8 characters.");
  });

  it("reads the profile before it offers to save, and never claims the route is missing", () => {
    const html = renderToHtml(<Account />);
    // The save is disabled because the read has not landed yet, not because the
    // route is absent — a server render is always that first state.
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Save profile</);
    expect(html).not.toContain("no route");
    expect(html).not.toContain("does not exist yet");
  });

  it("marks the address read-only with the reason, not as an oversight", () => {
    const html = renderToHtml(<Account />);
    expect(html).toMatch(/verification step/);
  });

  it("shows the profile the server sent, not a name it made up", async () => {
    stubTheApi(SERVER_ACCOUNT);
    // The real api layer, answered by the stub: the record below is the
    // server's, not a fixture written next to the assertion.
    const account = await readAccount();

    const html = renderToHtml(<Account initial={account} />);

    expect(html).toContain("Kestrel Vane");
    expect(html).toContain("kestrel.vane@acme.dev");
    // The fixture session this page used to render: a name and an address the
    // server never sent.
    expect(html).not.toContain('value="Dev"');
    expect(html).not.toContain("dev@codehaven.dev");
    // And the placeholder it used to print instead of calling the route.
    expect(html).not.toContain("no route");
    expect(html).not.toContain("does not exist yet");
  });
});

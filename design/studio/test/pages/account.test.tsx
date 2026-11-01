import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Account } from "../../src/pages/account/Account.tsx";
import { Devices } from "../../src/pages/account/Devices.tsx";
import { Notifications } from "../../src/pages/account/Notifications.tsx";
import { Password } from "../../src/pages/account/Password.tsx";

describe("account settings", () => {
  it("lists devices with a last-seen time and a revoke action", () => {
    const html = renderToHtml(<Devices />);
    expect(html).toContain("Revoke");
    expect(html).toMatch(/last seen/i);
    expect(html).toContain("Sign out everywhere");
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
});

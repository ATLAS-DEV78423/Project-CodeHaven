import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { TitleBarMenu, menuItems } from "../src/layouts/TitleBarMenu.tsx";
import { ROUTES } from "../src/lib/routes.ts";

const PATHS = new Set<string>(ROUTES.map((route) => route.path));

describe("the title bar menu", () => {
  const html = renderToHtml(<TitleBarMenu />);

  it("names the two scopes a person can reach from the frame", () => {
    expect(html).toContain("Workspace");
    expect(html).toContain("Account");
  });

  it("labels each trigger for a reader, not only an icon", () => {
    // The trigger is a button that discloses a panel, so `aria-expanded` is
    // what a reader needs — there is no icon-only trigger here.
    expect(html).toContain("aria-expanded");
    expect(html).toMatch(/>Workspace</);
    expect(html).toMatch(/>Account</);
  });

  it("keeps the gallery out of the product", () => {
    // The component this was ported from ships a demo menu of component
    // documentation. None of that is a route here.
    expect(html).not.toContain("docs/primitives");
    expect(html).not.toContain("Alert Dialog");
  });

  it("reaches the workspace settings", () => {
    expect(menuItems("Settings").map((route) => route.path)).toEqual([
      "/settings",
      "/settings/members",
      "/settings/invitations",
      "/settings/repository",
      "/settings/audit",
    ]);
  });

  it("reaches the account settings", () => {
    expect(menuItems("Account").map((route) => route.path)).toEqual([
      "/account",
      "/account/password",
      "/account/devices",
      "/account/notifications",
    ]);
  });

  it("points at routes that exist", () => {
    for (const scope of ["Settings", "Account"] as const) {
      const items = menuItems(scope);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(PATHS.has(item.path), `${item.path} is not in the route table`).toBe(true);
      }
    }
  });

  it("reads the route table rather than a list of its own", () => {
    // The menu is a view of the routes: a route added to the table reaches the
    // menu without a second list being kept in step.
    expect(menuItems("Settings")).toHaveLength(
      ROUTES.filter((route) => route.group === "Settings").length,
    );
    expect(menuItems("Account")).toHaveLength(
      ROUTES.filter((route) => route.group === "Account").length,
    );
  });
});

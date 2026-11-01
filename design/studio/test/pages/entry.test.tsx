import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Entry } from "../../src/pages/Entry.tsx";
import { InviteAccept } from "../../src/pages/InviteAccept.tsx";
import { NotFound } from "../../src/pages/NotFound.tsx";

describe("the entry resolver", () => {
  const html = renderToHtml(<Entry />);

  it("says what it is doing rather than showing a blank screen", () => {
    expect(html).toContain("Opening your workspace");
    expect(html).toContain("Checking your session");
  });

  it("names all three outcomes, so the wait is not opaque", () => {
    expect(html).toContain("Signed in, in a workspace");
    expect(html).toContain("Signed in, no membership");
    expect(html).toContain("Not signed in");
  });

  it("names the one request it makes", () => {
    // The session is httpOnly, so "am I signed in?" is a request rather than a
    // read of a token. The page says which one, instead of implying it knows.
    expect(html).toContain("GET /bff/auth/session");
  });

  it("offers no form, because it has nothing to ask", () => {
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<form");
  });
});

describe("accepting an invitation", () => {
  const html = renderToHtml(<InviteAccept />);

  it("names the workspace once the person is signed in", () => {
    expect(html).toContain("Acme API");
    expect(html).toContain("Priya Raman");
  });

  it("shows the role the invitation actually carries", () => {
    expect(html).toContain("Member");
  });

  it("says the link is used once, and that declining keeps it open", () => {
    expect(html).toMatch(/once/i);
    expect(html).toMatch(/until it expires/i);
  });
});

describe("a path that is not a route", () => {
  it("echoes what was asked for, so the address is checkable", () => {
    expect(renderToHtml(<NotFound attempted="/settingz" />)).toContain("/settingz");
  });

  it("reads correctly without an attempted path, so the route is listable", () => {
    const html = renderToHtml(<NotFound />);
    expect(html).toContain("There is no page here");
    expect(html).not.toContain("undefined");
  });

  it("offers a way out instead of a dead end", () => {
    const html = renderToHtml(<NotFound />);
    expect(html).toContain("Go to the dashboard");
    expect(html).toContain("Sign in");
  });
});

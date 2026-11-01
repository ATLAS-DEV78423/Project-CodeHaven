/**
 * Clicks "Continue with GitHub" in a real browser and watches where it goes.
 *
 * The HTTP tests prove the route answers a 302. They cannot prove the page lets
 * the browser follow it: the client router intercepts same-origin anchors and
 * calls `pushState`, so a provider link without `data-native` renders not-found
 * and never leaves the page — silently, with no error anywhere.
 *
 * The evidence is the navigation itself. The click destroys this page's JS
 * context, so the final URL is read from the DevTools target list afterwards,
 * not from a script that would have died with the page.
 */
const PORT = 9222;
const PAGE = process.argv[2] ?? "http://127.0.0.1:4300/sign-in";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const targets = async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  return list.filter((item) => item.type === "page");
};

const pageTarget = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const pages = await targets();
      const page = pages.find((item) => item.webSocketDebuggerUrl !== undefined);
      if (page !== undefined) return page;
    } catch {
      // The browser is still starting.
    }
    await sleep(250);
  }
  throw new Error("no devtools target appeared");
};

const socket = new WebSocket((await pageTarget()).webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();

socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  const settle = pending.get(message.id);
  if (settle !== undefined) {
    pending.delete(message.id);
    settle(message);
  }
});

const send = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });

await new Promise((resolve) => socket.addEventListener("open", resolve));

await send("Page.navigate", { url: PAGE });
await sleep(2500);

// Read the link before clicking it: an absent link and a dead link look the same
// once the click has failed.
const before = await send("Runtime.evaluate", {
  expression: `(() => {
    const link = [...document.querySelectorAll("a")].find((anchor) =>
      anchor.textContent.includes("Continue with GitHub"),
    );
    return JSON.stringify({
      path: location.pathname,
      found: link !== undefined,
      href: link?.getAttribute("href") ?? null,
      native: link?.hasAttribute("data-native") ?? false,
    });
  })()`,
  returnByValue: true,
});
process.stdout.write(`link: ${before.result?.result?.value ?? JSON.stringify(before)}\n`);

// A real click, not a `location.assign`: this is what a person does, and it is
// the path the router's delegated listener sees.
await send("Runtime.evaluate", {
  expression: `[...document.querySelectorAll("a")]
    .find((anchor) => anchor.textContent.includes("Continue with GitHub")).click()`,
});

// The answer is two 302s: this server, then GoTrue, then GitHub.
let finalUrl = null;
for (let attempt = 0; attempt < 40; attempt += 1) {
  await sleep(500);
  const pages = await targets().catch(() => []);
  const url = pages[0]?.url ?? "";
  if (url !== "" && !url.startsWith(PAGE.split("/sign-in")[0])) {
    finalUrl = url;
    break;
  }
  if (url.includes("/sign-in?error=")) {
    finalUrl = url;
    break;
  }
}

process.stdout.write(
  `after click: ${finalUrl === null ? "still on the app (the router swallowed it)" : finalUrl}\n`,
);

socket.close();

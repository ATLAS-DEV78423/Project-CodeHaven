/**
 * Drives the real sign-in form in a real browser over the DevTools protocol.
 *
 * This is the one link the HTTP tests cannot cover: whether the page can read the
 * CSRF cookie, attach it as a header, and render the failure. Everything below is
 * what a person would do — type into the fields and press the button.
 */
const PORT = 9222;
const PAGE = process.argv[2] ?? "http://127.0.0.1:4300/sign-in";
const EMAIL = process.argv[3] ?? "nobody-probe@codehaven.dev";
const PASSWORD = process.argv[4] ?? "a-long-enough-password";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const target = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find(
        (item) => item.type === "page" && item.webSocketDebuggerUrl !== undefined,
      );
      if (page !== undefined) return page.webSocketDebuggerUrl;
    } catch {
      // The browser is still starting.
    }
    await sleep(250);
  }
  throw new Error("no devtools target appeared");
};

const script = `(async () => {
  const setValue = (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // By the autocomplete attribute, not by index: sign-up has four fields and
  // sign-in has two, and an index-based fill silently puts the password in the
  // surname box.
  const fill = {
    email: ${JSON.stringify(EMAIL)},
    "current-password": ${JSON.stringify(PASSWORD)},
    "new-password": ${JSON.stringify(PASSWORD)},
    "given-name": "Probe",
    "family-name": "Account",
  };
  const form = document.querySelector("form");
  if (form === null) return JSON.stringify({ error: "the form did not render" });

  const filled = [];
  for (const input of document.querySelectorAll("input[autocomplete]")) {
    const value = fill[input.getAttribute("autocomplete")];
    if (value !== undefined) {
      setValue(input, value);
      filled.push(input.getAttribute("autocomplete"));
    }
  }
  await new Promise((done) => setTimeout(done, 120));
  form.requestSubmit();
  await new Promise((done) => setTimeout(done, 3500));

  return JSON.stringify({
    filled,
    cookieVisible: document.cookie.includes("ch_csrf="),
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    submitLabel: document.querySelector('form button[type="submit"]')?.textContent ?? null,
    path: location.pathname + location.search,
    heading: document.querySelector("h1")?.textContent ?? null,
  });
})()`;

const url = await target();
const socket = new WebSocket(url);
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

const result = await send("Runtime.evaluate", {
  expression: script,
  awaitPromise: true,
  returnByValue: true,
});

const value = result.result?.result?.value;
process.stdout.write(`${value ?? JSON.stringify(result)}\n`);
socket.close();

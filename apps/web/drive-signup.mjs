/**
 * Drives the real sign-up and verification pages in a real browser.
 *
 * This is the one link the HTTP tests cannot cover: whether a page can read the
 * CSRF cookie, attach it as a header, follow the six-digit flow, and end up
 * signed in. Everything below is what a person would do — type into the fields,
 * press the button, then type the code that arrived.
 *
 * The code is read from the mail directory, which is the development delivery
 * channel (`CODEHAVEN_MAIL_DIR`). That is the same file a developer opens.
 *
 * Usage: node drive-signup.mjs <mailDir> [baseUrl]
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const MAIL_DIR = process.argv[2];
const BASE = process.argv[3] ?? "http://127.0.0.1:4300";
const PORT = 9222;
const EMAIL = `drive-${Date.now()}@example.test`;
const PASSWORD = "a perfectly ordinary passphrase";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const target = async () => {
  for (let attempt = 0; attempt < 80; attempt += 1) {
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

const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  return result.result?.result?.value;
};

await new Promise((resolve) => socket.addEventListener("open", resolve));

// ---------------------------------------------------------------- sign up
await send("Page.navigate", { url: `${BASE}/sign-up` });
await sleep(2200);

const fillScript = `(async () => {
  const setValue = (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const fill = {
    email: ${JSON.stringify(EMAIL)},
    "new-password": ${JSON.stringify(PASSWORD)},
    "given-name": "Drive",
    "family-name": "Probe",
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
    csrfVisibleToPage: document.cookie.includes("ch_csrf="),
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    path: location.pathname + location.search,
    heading: document.querySelector("h2")?.textContent ?? null,
  });
})()`;

const signedUp = JSON.parse(await evaluate(fillScript));
process.stdout.write(`sign-up: ${JSON.stringify(signedUp)}\n`);

// ---------------------------------------------------------------- the code
const files = (await readdir(MAIL_DIR)).filter((name) => name.endsWith(".txt")).sort();
let code = null;
for (const name of files.reverse()) {
  const text = await readFile(join(MAIL_DIR, name), "utf8");
  if (!text.includes(`To: ${EMAIL}`)) continue;
  code = /code is (\d{6})/.exec(text)?.[1] ?? null;
  break;
}
if (code === null) {
  process.stdout.write("no mail arrived for that address\n");
  socket.close();
  process.exit(1);
}
process.stdout.write(`mail: a six-digit code arrived for ${EMAIL}\n`);

// ---------------------------------------------------------------- verify
const verifyScript = `(async () => {
  const boxes = () => [...document.querySelectorAll('input[aria-label^="Digit"]')];
  if (boxes().length !== 6) return JSON.stringify({ error: "expected six digit boxes", count: boxes().length });

  const code = ${JSON.stringify(code)};

  // Paste first: it is the path a person takes when they copy the code out of
  // their inbox, and it fills the row in one event instead of six.
  const transfer = new DataTransfer();
  transfer.setData("text", code);
  boxes()[0].dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
  );
  await new Promise((done) => setTimeout(done, 300));

  let typed = boxes().map((box) => box.value).join("");
  let how = "paste";

  if (typed !== code) {
    // The paste did not land — type it, one box at a time, re-reading the row
    // each time so a re-render cannot leave the loop writing to a stale node.
    how = "typed";
    const setValue = (element, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    };
    for (let index = 0; index < 6; index += 1) {
      setValue(boxes()[index], code[index]);
      await new Promise((done) => setTimeout(done, 150));
    }
    typed = boxes().map((box) => box.value).join("");
  }

  document.querySelector("form").requestSubmit();
  await new Promise((done) => setTimeout(done, 3500));

  return JSON.stringify({
    how,
    typed,
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    path: location.pathname + location.search,
    heading: document.querySelector("h1, h2")?.textContent ?? null,
  });
})()`;

const verified = JSON.parse(await evaluate(verifyScript));
process.stdout.write(`verify: ${JSON.stringify(verified)}\n`);

// ---------------------------------------------------------------- the boot
// A reload is the real test of the cookie: nothing in the page knows the
// identity, so `GET /bff/auth/session` is the only thing that can answer.
await send("Page.navigate", { url: `${BASE}/` });
await sleep(2500);
const booted = JSON.parse(
  await evaluate(`JSON.stringify({
    path: location.pathname + location.search,
    heading: document.querySelector("h1, h2")?.textContent ?? null,
    signedInMarkers: document.body.innerText.includes("Sign in"),
  })`),
);
process.stdout.write(`reload: ${JSON.stringify(booted)}\n`);

socket.close();

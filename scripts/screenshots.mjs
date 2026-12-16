// Rewrites docs/images with the real app, the fake Codex and made-up meetings in a temporary folder.
// It never reads your meetings or calls OpenAI. Run it with `npm run screenshots`, which builds first.
// Needs Microsoft Edge or Google Chrome. BROWSER sets another Chromium-based browser.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, "docs", "images");

const BROWSERS = [
  process.env.BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/microsoft-edge",
];

const TRANSCRIPT = `Marina: let's start with the checkout. Do we open it to everyone at once?

Rafael: I wouldn't. If payments fail we only find out the next day.

Marina: fine, so we release to ten percent in the first week and watch the errors.

Rafael: bank slips stay, we can't drop them now. A lot of orders still come through them.

Marina: and if we need to go back?

Bia: I'll write the rollback plan by Thursday.

Caio: someone needs to update the help page, it still shows the old refund time.

Rafael: another test environment, let's look at that later.

Marina: who approves the budget for the second half?

Rafael: good question, I don't know.
`;

function item(type, title, description, quote, extra = {}) {
  const confirmed = TRANSCRIPT.includes(quote);
  return { id: randomUUID(), type, status: "pending", title, description, origin: "ai", quote, confirmed, owner: null, deadline: null, ...extra };
}

const fromTranscript = (value, quote) => ({ value, source: "transcript", quote });

async function writeMeetings(dir) {
  const today = new Date();
  today.setHours(10, 30, 0, 0);
  const meetings = [
    ["Checkout planning", today.toISOString(), [
      item("decision", "Release the new checkout to 10% of customers", "Open it gradually in the first week and watch the error rate.", "we release to ten percent in the first week and watch the errors"),
      item("decision", "Keep bank slips as a payment method", "They still bring in a good share of the orders.", "Rafael: bank slips stay, we can't drop them now."),
      item("decision", "Change the fraud prevention vendor", "The current proposal got expensive.", "let's change the fraud vendor"),
      item("task", "Write the checkout rollback plan", "How to return to the old version and who to tell.", "Bia: I'll write the rollback plan by Thursday.", {
        owner: fromTranscript("Bia", "Bia: I'll write the rollback plan"),
        deadline: fromTranscript("by Thursday", "I'll write the rollback plan by Thursday"),
      }),
      item("task", "Update the help page about refunds", "The text still shows the old refund time.", "someone needs to update the help page, it still shows the old refund time"),
      item("task", "Look at a second test environment", "", "another test environment, let's look at that later"),
      item("question", "Who approves the budget for the second half?", "Nobody in the meeting knew.", "who approves the budget for the second half?"),
    ]],
    ["November retrospective", "2026-12-10T17:00:00.000Z", []],
    ["Catch-up with the support team", "2026-12-03T12:15:00.000Z", []],
  ];
  for (const [title, createdAt, items] of meetings) {
    const id = randomUUID();
    const meeting = { version: 1, id, title, createdAt, transcript: TRANSCRIPT, items };
    await writeFile(path.join(dir, `${id}.json`), JSON.stringify(meeting));
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitFor(url) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`${url} did not answer.`);
}

/** A minimal Chrome DevTools Protocol client over Node's built-in WebSocket. */
async function connect(debugPort) {
  const pages = await (await waitFor(`http://127.0.0.1:${debugPort}/json`)).json();
  const socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    if (message.error) call.reject(new Error(message.error.message));
    else call.resolve(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  return { send, close: () => socket.close() };
}

async function main() {
  const browser = BROWSERS.find((file) => file && existsSync(file));
  if (!browser) throw new Error("Edge or Chrome was not found. Set BROWSER to a Chromium-based browser.");
  if (!existsSync(path.join(root, "dist", "web", "index.html"))) throw new Error("Run “npm run build” first.");

  const temp = await mkdtemp(path.join(os.tmpdir(), "meeting-notes-screenshots-"));
  const data = path.join(temp, "meetings");
  await mkdir(data);
  await writeMeetings(data);
  const [appPort, debugPort] = [await freePort(), await freePort()];
  const children = [];
  try {
    children.push(
      spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
        cwd: root,
        stdio: "ignore",
        env: { ...process.env, PORT: String(appPort), MEETING_NOTES_DIR: data, CODEX_BIN: path.join(root, "test", "fake-codex.mjs") },
      }),
      spawn(browser, ["--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(temp, "browser")}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" }),
    );
    const app = `http://127.0.0.1:${appPort}/`;
    await waitFor(`${app}api/meetings`);
    const page = await connect(debugPort);

    const run = async (expression) => {
      const result = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? expression);
      return result.result.value;
    };
    const size = (width, height, mobile = false) =>
      page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
    const theme = (dark) =>
      page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    const open = async (hash) => {
      await page.send("Page.navigate", { url: app + hash });
      await sleep(800);
    };
    /** Clicks the visible button or link whose text starts with `text`. */
    const click = async (text) => {
      await run(`[...document.querySelectorAll("button, a")]
        .find((element) => element.textContent.trim().startsWith(${JSON.stringify(text)}) && element.getClientRects().length)
        .click()`);
      await sleep(350);
    };
    const shot = async (name) => {
      await run("document.activeElement.blur()");
      const { data: png } = await page.send("Page.captureScreenshot", { format: "png" });
      await writeFile(path.join(output, `${name}.png`), Buffer.from(png, "base64"));
      console.log(`docs/images/${name}.png`);
    };

    await mkdir(output, { recursive: true });
    await theme(false);
    await size(1200, 700);
    await open("#/");
    await shot("list");

    await open("#/new");
    await run(`(() => {
      const box = document.querySelector("textarea");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, ${JSON.stringify(TRANSCRIPT)});
      box.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(200);
    await shot("new-meeting");

    await open("#/");
    await click("Checkout planning");
    await click("Approve");
    await click("Approve");
    await click("Discard");
    await click("Show in transcript");
    await shot("review");
    await click("Close");

    await size(390, 780, true);
    await theme(true);
    await run("scrollTo(0, 0)");
    await sleep(200);
    await shot("phone-dark");

    await theme(false);
    await size(1200, 700);
    for (const action of ["Approve", "Approve", "Discard", "Approve"]) await click(action);
    await shot("done");
    page.close();
  } finally {
    for (const child of children) child.kill();
    await sleep(500); // lets the browser release its profile folder
    await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

await main();

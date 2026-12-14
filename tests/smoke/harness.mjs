// Shared setup for the smoke tests: serve the app, launch headless Chromium, give each
// test a fresh browser context, and fail any test whose page logs an error.
// ES module live bindings: importers see `page` and `base` update per test.
import { before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { chromium } from "playwright";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "tests", "smoke", "out");
// Machines without a system libasound can extract a user-local copy here (see README).
const EXTRA_LIBS = join(homedir(), ".local/lib/playwright-deps/root/usr/lib/x86_64-linux-gnu");
const FAKE_KEYBOARD = readFileSync(join(ROOT, "tests", "smoke", "fake-keyboard.js"), "utf8");

let server;
let browser;
let context;
let pageErrors;
let dialogHandler;
export let base;
export let page;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, ms = 10_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start at ${url}`);
}

export const appState = (expr) => page.evaluate(`(() => { const s = window.__zmkDebugState; return ${expr}; })()`);
export const bindingText = (layer, index) => appState(`s.layers[${layer}].bindings[${index}].text`);
export const keyHit = (index) => page.locator(`.key-hit[data-index="${index}"]`).first();
export const swatch = (binding) => page.locator(`#palette .swatch[data-binding="${binding}"]`).first();
// The drawer starts folded; open it on the Keys tab, as a person would before using the palette.
export async function showKeys() {
  if (!(await page.isVisible("#palette"))) await page.click("#drawer-tab-keys");
}
export const statusText = () => page.textContent("#status");

export async function shot(name) {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
}

export async function openApp() {
  await page.goto(`${base}/apps/web/`);
  await page.waitForFunction(() => window.__zmkDebugState && document.getElementById("status").textContent);
}

// Open a .keymap through the file input, as "Load from File" does.
export async function openKeymap(text, name = "mine.keymap") {
  await page.setInputFiles("#open-file", { name, mimeType: "text/plain", buffer: Buffer.from(text) });
}
export const example = (file) => readFileSync(join(ROOT, "examples", file), "utf8");
export async function openExample(file) {
  await openKeymap(example(file), file);
  await page.waitForFunction((f) => window.__zmkDebugState.keymapPath === f && window.__zmkDebugState.layers.length > 0, file);
}

/** Answer confirm()/alert() dialogs; default accepts all. fn(dialog) per dialog. */
export function onDialog(fn) {
  dialogHandler = fn;
}

/** Install the fake keyboard (tests/smoke/fake-keyboard.js) before the next navigation. */
export async function plugInFakeKeyboard(config) {
  await page.addInitScript((c) => {
    window.__FAKE_KB_CONFIG = c;
  }, config);
  await page.addInitScript(FAKE_KEYBOARD);
}

before(async () => {
  mkdirSync(OUT, { recursive: true });
  if (process.env.SMOKE_URL) {
    // Test an already-served copy instead, e.g. the GitHub Pages build under a subpath.
    base = process.env.SMOKE_URL.replace(/\/$/, "");
  } else {
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    // BROWSER=true: serve.py's webbrowser.open() runs `true` instead of opening a window.
    server = spawn("python3", ["apps/web/serve.py", String(port)], {
      cwd: ROOT,
      env: { ...process.env, BROWSER: "true" },
      stdio: "ignore",
    });
  }
  await waitForServer(`${base}/apps/web/`);
  const env = existsSync(EXTRA_LIBS)
    ? { ...process.env, LD_LIBRARY_PATH: [EXTRA_LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }
    : process.env;
  browser = await chromium.launch({ env });
});

after(async () => {
  await browser?.close();
  server?.kill();
});

beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page = await context.newPage();
  // Fail fast: nothing here should take more than a few seconds.
  page.setDefaultTimeout(10_000);
  pageErrors = [];
  dialogHandler = (d) => d.accept();
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") pageErrors.push(msg.text());
  });
  page.on("dialog", (d) => dialogHandler(d));
});

afterEach(async () => {
  await context?.close();
  assert.deepEqual(pageErrors, [], "page logged errors");
});

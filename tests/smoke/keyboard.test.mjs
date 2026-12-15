// Connected-keyboard smoke tests, against the fake keyboard in fake-keyboard.js: a
// fake Web Serial port answering the stock ZMK Studio RPC. The app's real connection
// code runs; window.__fakeKeyboard.writes records everything written to the keyboard.
// Not covered: the ZMK Next Runtime Config protocol (the fake answers it as unsupported).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  page,
  appState,
  bindingText,
  keyHit,
  swatch,
  shot,
  statusText,
  openApp,
  openExample,
  onDialog,
  plugInFakeKeyboard,
  showKeys,
} from "./harness.mjs";

// Six keys like the Example split template, but laid out differently, so a test can
// tell which layout is drawn.
const SIX = {
  name: "Fake Six",
  layoutName: "Default",
  keys: [
    { x: 0, y: 0 },
    { x: 110, y: -30 },
    { x: 220, y: 0 },
    { x: 0, y: 110 },
    { x: 110, y: 80 },
    { x: 220, y: 110 },
  ],
  layers: [
    { id: 0, name: "base", bindings: ["&kp N1", "&kp N2", "&kp N3", "&kp N4", "&kp N5", "&mo 1"] },
    { id: 1, name: "nav", bindings: ["&kp UP", "&kp DOWN", "&kp LEFT", "&kp RIGHT", "&trans", "&trans"] },
  ],
};

const writes = () => page.evaluate(() => window.__fakeKeyboard.writes);
const firmwareLayer = (i) => page.evaluate((n) => window.__fakeKeyboard.layers()[n], i);
const waitForKeymapFromKeyboard = () =>
  page.waitForFunction(() => {
    const s = window.__zmkDebugState;
    return s.studio && s.profile?.id?.startsWith("device-") && s.layers.length > 0;
  });
const waitForSave = () => page.waitForFunction(() => window.__fakeKeyboard.writes.some((w) => w.kind === "save"));
// Let any queued live write run before asserting that none happened.
const settle = () => page.waitForTimeout(300);

async function connect() {
  await page.click("#load-keyboard");
}

test("Connect draws the keyboard's own layout and keymap, and remembers the layout", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await page.click("#board-empty-connect");
  await waitForKeymapFromKeyboard();
  assert.equal(await page.locator(".key-hit").count(), 6);
  assert.equal(await page.textContent("#layout-name"), "Fake Six");
  assert.match(await page.textContent("#layout-origin"), /Reported by the connected keyboard/);
  assert.equal(await bindingText(0, 0), "&kp N1");
  assert.equal(await page.locator(".layer-tab").count(), 2);
  const remembered = await page.evaluate(() => JSON.parse(localStorage.getItem("keymap-device-layout")));
  assert.equal(remembered.name, "Fake Six");
  assert.equal(remembered.keys[1].y, -30, "the keyboard's geometry, not a template's");
  assert.deepEqual(await writes(), [], "connecting writes nothing");
  await shot("10-connected");
});

test("an edit while connected is written to the keyboard and saved", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await connect();
  await waitForKeymapFromKeyboard();
  await keyHit(0).click();
  await showKeys();
  await swatch("&kp Z").click();
  await waitForSave();
  assert.deepEqual(await writes(), [
    { kind: "set", layerId: 0, position: 0, text: "&kp Z" },
    { kind: "save" },
  ]);
  assert.deepEqual(await firmwareLayer(0), ["&kp Z", "&kp N2", "&kp N3", "&kp N4", "&kp N5", "&mo NAV"]);
});

test("a keyboard allowed on an earlier visit connects on load, without a click", async () => {
  await plugInFakeKeyboard({ ...SIX, granted: true });
  await openApp();
  await waitForKeymapFromKeyboard();
  assert.equal(await page.textContent("#layout-name"), "Fake Six");
});

test("offline, the last connected keyboard's layout is used for its .keymap", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await connect();
  await waitForKeymapFromKeyboard();
  await page.reload(); // the fake port isn't allowed yet on reload, so this is offline
  await page.waitForFunction(() => window.__zmkDebugState && !window.__zmkDebugState.studio);
  assert.match(await page.textContent("#board-empty-remembered"), /Last connected here: Fake Six \(6 keys\)/);
  await openExample("example-split.keymap");
  assert.equal(await page.textContent("#layout-name"), "Fake Six", "not the Example split template");
  assert.match(await page.textContent("#layout-origin"), /Last keyboard connected here/);
});

test("a keyboard that reports no layout: nothing is drawn or written", async () => {
  await plugInFakeKeyboard({ ...SIX, noLayout: true });
  await openApp();
  await connect();
  await page.waitForFunction(() => /didn't report a physical layout/.test(document.getElementById("status").textContent));
  assert.equal(await page.isVisible("#board-empty"), true);
  assert.equal(await page.locator(".key-hit").count(), 0);
  assert.deepEqual(await writes(), []);
});

test("a locked keyboard: Connect waits for the unlock key, then loads", async () => {
  await plugInFakeKeyboard({ ...SIX, locked: true });
  await openApp();
  await connect();
  await page.waitForFunction(() => /unlock key/.test(document.getElementById("status").textContent));
  assert.equal(await appState("!!s.studio"), false);
  await page.evaluate(() => window.__fakeKeyboard.unlock());
  await waitForKeymapFromKeyboard();
  assert.equal(await bindingText(0, 0), "&kp N1");
});

test("unsaved edits, same key count, kept on connect: redrawn on the keyboard's layout; Apply writes them", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await openExample("example-split.keymap");
  await keyHit(1).click();
  await showKeys();
  await swatch("&kp Z").click();
  onDialog((d) => (/discard editor changes/.test(d.message()) ? d.dismiss() : d.accept()));
  await connect();
  await page.waitForFunction(() => window.__zmkDebugState.profile?.id?.startsWith("device-"));
  assert.equal(await page.textContent("#layout-name"), "Fake Six");
  assert.equal(await bindingText(0, 0), "&kp Q", "the file's keymap is kept");
  assert.equal(await bindingText(0, 1), "&kp Z", "with the edit");
  assert.deepEqual(await writes(), [], "nothing written until Apply");
  assert.equal(await page.isDisabled("#studio-apply"), false);
  await page.click("#studio-apply");
  await waitForSave();
  assert.deepEqual(await firmwareLayer(0), ["&kp Q", "&kp Z", "&kp E", "&kp A", "&kp S", "&kp D"]);
});

test("unsaved edits, different key count, kept on connect: nothing is written", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await openExample("totem.keymap");
  await keyHit(0).click();
  await showKeys();
  await swatch("&kp Z").click();
  onDialog((d) => (/discard editor changes/.test(d.message()) ? d.dismiss() : d.accept()));
  await connect();
  await page.waitForFunction(() => /has 6\. Writing to the keyboard is off/.test(document.getElementById("status").textContent));
  assert.equal(await appState("s.profile.id"), "totem", "the board isn't swapped for one that doesn't fit");
  assert.equal(await page.isDisabled("#studio-apply"), true);
  await keyHit(1).click();
  await showKeys();
  await swatch("&kp X").click();
  await settle();
  assert.deepEqual(await writes(), []);
  assert.match(await statusText(), /Writing to the keyboard is off/);
});

test("unsaved edits, discarded on connect: the keyboard's keymap replaces them", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await openExample("example-split.keymap");
  await keyHit(0).click();
  await showKeys();
  await swatch("&kp Z").click();
  await connect(); // the default dialog handler accepts "discard editor changes?"
  await waitForKeymapFromKeyboard();
  await page.waitForFunction(() => window.__zmkDebugState.layers[0].bindings[0].text === "&kp N1");
  assert.equal(await page.textContent("#layout-name"), "Fake Six");
  assert.equal(await appState("s.dirty"), false);
  assert.deepEqual(await writes(), []);
});

test("forget one Bluetooth profile: borrow a key for Forget, then put it back", async () => {
  await plugInFakeKeyboard({
    ...SIX,
    layers: [SIX.layers[0], { id: 1, name: "nav", bindings: ["&kp UP", "&kp DOWN", "&kp LEFT", "&kp RIGHT", "&bt BT_SEL 0", "&trans"] }],
  });
  await openApp();
  await connect();
  await waitForKeymapFromKeyboard();
  await showKeys();
  await page.click('#category [data-cat="bluetooth"]');
  assert.equal(await page.isVisible("#bt-helper"), true);
  assert.equal(await page.inputValue("#bt-profile"), "0", "offers the profiles the keymap can select");
  assert.match(await page.textContent("#bt-helper-body"), /Select one key/);
  await page.locator(".layer-tab").nth(1).click();
  await keyHit(3).click();
  await page.click("#bt-helper-go");
  await waitForSave();
  assert.equal((await firmwareLayer(1))[3], "&bt BT_CLR", "Forget is on the keyboard while needed");
  const steps = await page.textContent("#bt-helper-body");
  assert.match(steps, /to switch to BT0/);
  assert.match(steps, /to forget BT0/);
  await page.click("#bt-helper-go"); // Done: put it back
  await page.waitForFunction(() => window.__fakeKeyboard.layers()[1][3] === "&kp RIGHT");
  assert.deepEqual(await firmwareLayer(1), ["&kp UP", "&kp DOWN", "&kp LEFT", "&kp RIGHT", "&bt BT_SEL 0", "&trans"]);
  await shot("bt-forget");
});

test("pulling the cable clears the screen; plugging it back in loads everything again", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await connect();
  await waitForKeymapFromKeyboard();
  assert.match(await page.textContent("#runtime-banner-conn"), /^Connected/);
  // Leave the panel in a non-default state: open on Combinations, filtered.
  await page.click("#drawer-tab-combos");
  await page.evaluate(() => {
    window.__zmkDebugState.combinationFilter = "macro";
  });
  await page.evaluate(() => window.__fakeKeyboard.unplug());
  await page.waitForFunction(() => /Disconnected/.test(document.getElementById("runtime-banner-conn").textContent));
  assert.equal(await page.isVisible("#runtime-banner"), true, "the banner stays, saying Disconnected");
  assert.equal(await appState("!!s.studio"), false);
  assert.equal(await page.isDisabled("#studio-apply"), true);
  assert.match(await page.textContent("#status"), /was disconnected/);
  assert.equal(await appState("s.layers.length"), 0, "no keymap is left on screen");
  assert.equal(await appState("s.combinationFilter"), "all", "filters go back to All");
  assert.equal(await page.isVisible("#board-empty"), true, "the start screen shows");
  assert.match(await page.getAttribute("#drawer", "class"), /collapsed/, "the drawer folds");
  await shot("disconnected");
  await page.evaluate(() => window.__fakeKeyboard.plugIn());
  await page.waitForFunction(() => /^Connected/.test(document.getElementById("runtime-banner-conn").textContent), null, { timeout: 8000 });
  assert.equal(await appState("!!s.studio"), true);
  await page.waitForFunction(() => window.__zmkDebugState.layers.length > 0, null, { timeout: 8000 });
  assert.equal(await page.isVisible("#board-empty"), false, "the keyboard is drawn again");
  assert.equal(await bindingText(0, 0), "&kp N1");
  assert.equal(await page.isHidden("#runtime-banner-summary"), !(await appState("!!s.runtime")), "the summary comes back with Running Configuration");
});

test("an edit already written to the keyboard does not keep the screen on unplug", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await connect();
  await waitForKeymapFromKeyboard();
  await showKeys();
  await keyHit(0).click();
  await swatch("&kp B").click();
  await waitForSave();
  await settle();
  assert.equal(await appState("s.dirty"), true, "the editor marks the edit");
  await page.evaluate(() => window.__fakeKeyboard.unplug());
  await page.waitForFunction(() => /Disconnected/.test(document.getElementById("runtime-banner-conn").textContent));
  assert.equal(await appState("s.layers.length"), 0, "the keyboard has the edit, so the screen clears");
  await page.evaluate(() => window.__fakeKeyboard.plugIn());
  await page.waitForFunction(() => window.__zmkDebugState.layers.length > 0, null, { timeout: 8000 });
  assert.equal(await bindingText(0, 0), "&kp B", "the edit comes back from the keyboard");
});

test("a layer only in the editor keeps the screen on unplug", async () => {
  await plugInFakeKeyboard(SIX);
  await openApp();
  await connect();
  await waitForKeymapFromKeyboard();
  await page.evaluate(() => {
    const s = window.__zmkDebugState;
    s.layers.push({ id: "extra", bindings: s.layers[0].bindings.map((b) => ({ ...b })), start: null, end: null });
  });
  await page.evaluate(() => window.__fakeKeyboard.unplug());
  await page.waitForFunction(() => /Disconnected/.test(document.getElementById("runtime-banner-conn").textContent));
  assert.ok((await appState("s.layers.length")) > 0, "the editor-only layer stays");
  assert.match(await page.textContent("#status"), /Kept on screen \(layers that are only in the editor\)/);
});

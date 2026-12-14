// UI smoke tests: drive the real app in headless Chromium, no keyboard connected.
// Run: npm run smoke   (screenshots land in tests/smoke/out/ for before/after comparison)
//
// They check behavior through window.__zmkDebugState and the DOM, not pixels, so they
// should keep passing through restyles and refactors. Connected-keyboard behavior is in
// keyboard.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  page,
  base,
  appState,
  bindingText,
  keyHit,
  swatch,
  shot,
  openApp,
  openKeymap,
  openExample,
  showKeys,
} from "./harness.mjs";

test("first run shows no board, only the ways to load the keyboard", async () => {
  await openApp();
  assert.equal(await page.isVisible("#board-empty"), true);
  assert.equal(await page.isVisible("#board-empty-connect"), true);
  assert.equal(await page.locator(".key-hit").count(), 0, "no template keyboard drawn");
  assert.equal(await page.isVisible("#palette"), false);
  assert.equal(await page.textContent("#layout-name"), "No keyboard");
  assert.equal(await page.isVisible("#board-empty-remembered"), false);
  assert.equal(await page.isVisible("#source-status"), false, "no 'Showing: File' with nothing loaded");
  assert.match(await page.textContent("#status"), /Connect your keyboard/);
  assert.equal(await appState("s.profile"), null);
  await shot("01-first-run");
});

test("a .keymap opened without a keyboard gets the built-in layout that fits it", async () => {
  await openApp();
  await openExample("totem.keymap");
  assert.equal(await appState("s.profile.id"), "totem");
  assert.equal(await page.locator(".key-hit").count(), 38);
  assert.ok((await page.locator(".layer-tab").count()) >= 5, "all Totem layers");
  assert.equal(await page.textContent("#layout-name"), "Totem");
  assert.match(await page.textContent("#layout-origin"), /Built-in template/);
  assert.equal(await page.isVisible("#board-empty"), false);
  await shot("02-totem-file");
  await openExample("example-split.keymap");
  assert.equal(await appState("s.profile.id"), "example-split");
  assert.equal(await page.locator(".key-hit").count(), 6);
});

test("the last connected keyboard's layout is remembered and used for its .keymap", async () => {
  await page.goto(`${base}/apps/web/`);
  await page.evaluate(() => {
    const keys = [0, 1, 2, 3, 4, 5].map((i) => ({ w: 100, h: 100, x: (i % 3) * 110 + (i < 3 ? 0 : 20), y: i < 3 ? 0 : 110 }));
    localStorage.setItem(
      "keymap-device-layout",
      JSON.stringify({ id: "device-myboard", name: "My Board", keyCount: 6, rows: [6], keys })
    );
  });
  await openApp();
  assert.match(await page.textContent("#board-empty-remembered"), /Last connected here: My Board \(6 keys\)/);
  await openExample("example-split.keymap");
  assert.equal(await page.textContent("#layout-name"), "My Board");
  assert.match(await page.textContent("#layout-origin"), /Last keyboard connected here/);
  await openExample("totem.keymap");
  assert.equal(await appState("s.profile.id"), "totem", "a keymap that doesn't fit it still opens on a built-in");
});

test("a .keymap no layout fits is refused and leaves the board empty", async () => {
  await openApp();
  await openKeymap('/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A &kp B &kp C>; }; }; };');
  await page.waitForFunction(() => /No known layout fits/.test(document.getElementById("status").textContent));
  assert.equal(await page.isVisible("#board-empty"), true);
});

test("with a keyboard of a different size connected, nothing is written to it", async () => {
  await openApp();
  await openExample("example-split.keymap");
  // A stand-in client that counts writes. It has a matching layer, so without the
  // layout check the edit would be written to it.
  await page.evaluate(() => {
    const s = window.__zmkDebugState;
    window.__writes = 0;
    const write = async () => {
      window.__writes++;
      return { ok: true };
    };
    s.studio = { deviceName: "Totem", layers: [{ id: 0, name: "base" }], setBinding: write, save: write };
    s.deviceProfile = { name: "Totem", keyCount: 38, keys: new Array(38).fill({}) };
  });
  await keyHit(0).click();
  await showKeys();
  await swatch("&kp Z").click();
  assert.equal(await bindingText(0, 0), "&kp Z", "the edit stays in the editor");
  assert.match(await page.textContent("#status"), /has 38\. Writing to the keyboard is off/);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__writes), 0, "no writes reached the keyboard");
});

test("layer tabs switch the visible layer", async () => {
  await openApp();
  await openExample("totem.keymap");
  const before = await bindingText(1, 0);
  await page.locator(".layer-tab").nth(1).click();
  await page.waitForFunction(() => window.__zmkDebugState.layer === 1);
  assert.equal(await bindingText(1, 0), before, "switching layers does not edit bindings");
  await shot("03-layer-2");
});

test("select a key, click a palette key: assigns it; undo and redo work", async () => {
  await openApp();
  await openExample("example-split.keymap");
  await keyHit(0).click();
  assert.equal(await appState("[...s.selected].join()"), "0");
  await showKeys();
  await swatch("&kp Z").click();
  assert.equal(await bindingText(0, 0), "&kp Z");
  assert.equal(await appState("s.dirty"), true);
  await shot("04-assigned");
  await page.click("#undo");
  assert.equal(await bindingText(0, 0), "&kp Q");
  await page.click("#redo");
  assert.equal(await bindingText(0, 0), "&kp Z");
});

test("dragging a palette key onto a key assigns it", async () => {
  await openApp();
  await openExample("example-split.keymap");
  await showKeys();
  const from = await swatch("&kp X").boundingBox();
  const to = await keyHit(4).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  assert.equal(await bindingText(0, 4), "&kp X");
  assert.equal(await bindingText(0, 3), "&kp A", "neighbouring key untouched");
});

test("category and search filter the palette", async () => {
  await openApp();
  await openExample("example-split.keymap");
  await showKeys();
  await page.click('#category [data-cat="numbers"]');
  assert.ok((await swatch("&kp N1").count()) === 1, "numbers category shows 1");
  await page.click('#category [data-cat="letters"]');
  await page.fill("#search", "Q");
  const labels = await page.locator("#palette .swatch").evaluateAll((els) => els.map((e) => e.dataset.binding));
  assert.ok(labels.includes("&kp Q"), "search keeps the match");
  assert.ok(!labels.includes("&kp A"), "search drops non-matches");
});

test("Save downloads the keymap with edits applied to the original text", async () => {
  await openApp();
  await openExample("example-split.keymap");
  await keyHit(1).click();
  await showKeys();
  await swatch("&kp Z").click();
  await page.click("#rail-files");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
  const saved = readFileSync(await download.path(), "utf8");
  assert.match(saved, /&kp Q\s+&kp Z\s+&kp E/);
  assert.match(saved, /compatible = "zmk,keymap";/, "rest of the file is preserved");
  assert.equal(await appState("s.dirty"), false);
});

test("settings: hiding key positions applies and survives a reload", async () => {
  await openApp();
  await page.click("#settings-open");
  assert.equal(await page.isVisible("#settings"), true, "the gear opens a pop-up");
  await shot("05-settings");
  const showing = await page.isChecked("#set-positions");
  await page.setChecked("#set-positions", !showing);
  assert.equal(await page.evaluate(() => document.body.classList.contains("hide-positions")), showing);
  await page.click("#settings-close");
  assert.equal(await page.isVisible("#settings"), false);
  await page.click("#settings-open");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#settings"), false, "Escape closes it");
  await page.reload();
  await page.waitForFunction(() => window.__zmkDebugState);
  assert.equal(await page.evaluate(() => document.body.classList.contains("hide-positions")), showing);
});

test("Stacked layout: rail cards open one at a time and the drawer switches tabs", async () => {
  await openApp();
  await openExample("totem.keymap");
  assert.equal(await page.isVisible("#source-status"), false, "no 'Showing:' line in the header");
  assert.equal(await page.isVisible("#palette"), false, "the drawer starts folded");
  assert.equal(await page.isVisible("#drawer-tab-keys"), true, "its tabs stay in reach");
  const before = await bindingText(0, 6);
  await keyHit(6).click();
  assert.equal(await appState("[...s.selected].join()"), "6", "a click selects the key");
  assert.equal(await bindingText(0, 6), before, "the drawer must not resize mid-click and turn it into a drag");
  assert.doesNotMatch(await page.textContent("#status"), /Moved/);
  assert.equal(await page.isVisible("#rail-pop-keyboard"), false, "rail cards start closed");
  await page.click("#rail-keyboard");
  assert.equal(await page.isVisible("#rail-pop-keyboard"), true);
  assert.equal(await page.isVisible("#layout-name"), true);
  await page.click("#rail-log");
  assert.equal(await page.isVisible("#rail-pop-keyboard"), false, "only one card at a time");
  assert.equal(await page.isVisible("#kb-log-status"), true, "the log card shows the log, not a collapsed header");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#rail-pop-log"), false);
  await page.click("#rail-files");
  await page.mouse.click(700, 300);
  assert.equal(await page.isVisible("#rail-pop-files"), false, "clicking elsewhere closes the card");

  await page.click("#drawer-toggle");
  assert.equal(await page.isVisible("#palette"), true, "the arrow opens it on Keys");
  await page.click("#drawer-tab-combos");
  assert.equal(await page.isVisible("#combinations"), true);
  assert.equal(await page.isVisible("#palette"), false);
  const titles = await page.locator(".combo-chip").evaluateAll((els) => els.map((e) => e.title));
  assert.ok(titles.includes("Press together: Q + W → Esc"), titles.join(" | "));
  assert.ok(titles.includes("Tap or hold: A · R · S · T → Win · Alt · ⇧ · Ctrl when held"), titles.join(" | "));
  assert.ok(!titles.some((t) => /&|hold-tap|macro|combo/i.test(t)), "no ZMK names in the list");
  await page.click('#combo-filters [data-filter="combo"]');
  assert.ok((await page.locator(".combo-chip").evaluateAll((els) => els.map((e) => e.dataset.kind))).every((k) => k === "combo"));
  await page.click('#combo-filters [data-filter="all"]');
  await page.click("#drawer-toggle");
  assert.equal(await page.isVisible("#combinations"), false, "the arrow folds the drawer");
  await page.click("#drawer-tab-keys");
  assert.equal(await page.isVisible("#palette"), true, "a tab opens a folded drawer");
  await page.reload();
  await page.waitForFunction(() => window.__zmkDebugState);
  assert.equal(await page.isVisible("#palette"), false, "folded again on the next visit");
  await shot("stacked-layout");
});

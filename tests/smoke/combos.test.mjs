// Combination builder smoke tests: shortcut outputs and the layer picker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { page, appState, keyHit, shot, openApp, openExample, showKeys } from "./harness.mjs";

async function pickPalette(binding, category) {
  await showKeys();
  await page.fill("#search", "");
  await page.click(`#category [data-cat="${category}"]`);
  await page.locator(`#palette .swatch[data-binding="${binding}"]`).first().click();
  if (await page.isVisible("#combo-builder")) {
    assert.equal(await keysTop(), paletteTop, "choosing what it does never moves the keys below the bar");
  }
}

async function startCombo(a, b) {
  await page.click("#drawer-tab-combos");
  await page.locator("#combo-new").click();
  assert.equal(await page.isVisible("#palette"), true, "building a combination brings the Keys tab back");
  assert.equal(await page.evaluate(() => !!document.querySelector("#drawer-keys #combo-builder")), true, "the builder lives in the drawer");
  const drawerTop = async () => page.evaluate(() => document.getElementById("drawer").getBoundingClientRect().top);
  const topBefore = await drawerTop();
  await page.waitForSelector("#combo-builder:not([hidden])");
  paletteTop = await keysTop();
  await keyHit(a).click();
  await keyHit(b).click();
  assert.equal(await drawerTop(), topBefore, "adding keys never resizes the drawer");
  assert.equal(await keysTop(), paletteTop, "adding keys never moves the keys below the bar");
}

// Where the palette starts; it must not move while a combination is built.
let paletteTop = 0;
const keysTop = () => page.evaluate(() => document.getElementById("palette").getBoundingClientRect().top);

test("Cmd+Ctrl+Q from two keys saves as one &kp LG(LC(Q)) combo, not a macro", async () => {
  await openApp();
  await openExample("totem.keymap");
  const macrosBefore = await appState("s.macros.filter((m) => !m.deleted).length");
  await startCombo(2, 3);
  await pickPalette("&kp LGUI", "modifiers");
  await pickPalette("&kp LCTRL", "modifiers");
  await pickPalette("&kp Q", "letters");
  assert.match(await page.textContent("#builder-summary"), /(⌘⌃Q|Win\+Ctrl\+Q)/);
  await page.click("#builder-save");
  const combo = await appState("s.combos.filter((c) => !c.deleted && c.positions.join() === '2,3')[0]");
  assert.equal(combo?.binding, "&kp LG(LC(Q))");
  assert.equal(await appState("s.macros.filter((m) => !m.deleted).length"), macrosBefore);
});

test("Works on: pick layers from a drop-down instead of typing them", async () => {
  await openApp();
  await openExample("totem.keymap");
  await startCombo(2, 3);
  await pickPalette("&kp ESC", "navigation");
  const picker = page.locator("#builder-layers");
  await assert.doesNotReject(picker.waitFor({ state: "visible" }));
  assert.equal((await picker.locator("summary").textContent()).trim(), "All layers");
  await picker.locator("summary").click();
  const names = await picker.locator(".layer-picker-item span").allTextContents();
  const layerCount = await appState("s.layers.length");
  assert.equal(names.length, layerCount + 1, "one row per layer plus All layers");
  await picker.locator('input[data-layer="0"]').check();
  await picker.locator('input[data-layer="2"]').check();
  assert.equal(await picker.locator('input[data-layer="all"]').isChecked(), false);
  assert.equal((await picker.locator("summary").textContent()).trim(), `${names[1]}, ${names[3]}`);
  await shot("combo-layer-picker");
  await page.click("#builder-save");
  const combo = await appState("s.combos.filter((c) => !c.deleted && c.positions.join() === '2,3')[0]");
  assert.deepEqual(combo?.layers, [0, 2]);

  // Reopening shows the saved choice; ticking All layers clears the rest.
  await page.evaluate(async () => {
    const s = window.__zmkDebugState;
    const combo = s.combos.find((c) => !c.deleted && c.positions.join() === "2,3");
    const mod = await import(new URL("../../src/ui/combinations.js", location.href).href);
    mod.openCombinationBuilder({ type: "combo", item: combo });
  });
  assert.equal((await picker.locator("summary").textContent()).trim(), `${names[1]}, ${names[3]}`);
  await picker.locator("summary").click();
  await picker.locator('input[data-layer="all"]').check();
  assert.equal(await picker.locator('input[data-layer="0"]').isChecked(), false);
  await page.click("#builder-save");
  assert.equal(await appState("s.combos.filter((c) => !c.deleted && c.positions.join() === '2,3')[0].layers"), "all");
});

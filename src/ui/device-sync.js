import {
  displayLayerName,
  emptyLayerBindings,
  mapStudioLayerIndex,
  parseKeymap,
  studioLayerId,
} from "../keymap/keymap.js";
import { createRuntimeDraft } from "../connection/runtime-draft.js";
import { editorCombosFromCompiled, markSuppressedKeymapCombos } from "../connection/runtime-display.js";
import {
  cellsToBinding,
  fileBindingAt,
  fillVacantBindingsFromFile,
  isPlaceholderBinding,
  isVacantBinding,
  preferFileBindingIfVacant,
} from "../connection/studio-bind.js";
import { $, state } from "./state.js";
import { setStatus, setSync, updateChrome, updateHistoryButtons, updateStudioButtons } from "./chrome.js";
import { renderLayers } from "./layers.js";
import { keyCount, renderInspect } from "./inspect.js";
import { captureLoadedBindingsSnapshot, renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { closeCombinationBuilder, renderCombinations, renderCombos } from "./combinations.js";
import { closeComboDialog } from "./combo-dialog.js";
import { closeBehaviorEditor, renderBehaviors } from "./behaviors.js";
import { closeMacroEditor, renderMacros } from "./macros.js";
import { paintRuntimeOverlayOnEditor, probeRuntimeConfig, rememberStockBindings } from "./connection.js";
import { runtimeOverlaySummary } from "./runtime-apply.js";
import { closeRuntimeEditor } from "./runtime-editor.js";
import { foldDrawer } from "./stack.js";

function bindingsDifferFromFile() {
  for (const layer of state.layers) {
    for (const b of layer.bindings) {
      if (b.start == null || b.end == null) return true;
      if (b.text !== state.original.slice(b.start, b.end)) return true;
    }
  }
  return false;
}

function restoreCompiledCombinationsFromKeymapFile() {
  if (!state.original || !keyCount()) return false;
  try {
    const parsed = parseKeymap(state.original, keyCount());
    state.combos = parsed.combos || [];
    state.comboInsertAt = parsed.comboInsertAt ?? state.comboInsertAt;
    state.behaviors = parsed.behaviors || [];
    state.behaviorInsertAt = parsed.behaviorInsertAt ?? state.behaviorInsertAt;
    state.macros = parsed.macros || [];
    state.macroInsertAt = parsed.macroInsertAt ?? state.macroInsertAt;
    applyRuntimeSuppressionsToEditor();
    return true;
  } catch {
    return false;
  }
}

// Without a keymap file, the keyboard's own compiled-combo list (newer
// firmware) stands in for it. Hold-taps and macros still need the file.
function restoreCompiledCombinationsFromKeyboard() {
  const compiled = state.runtime?.compiledCombos;
  if (!Array.isArray(compiled)) return false;
  state.combos = editorCombosFromCompiled(compiled, {
    capabilities: state.runtime.capabilities,
    behaviors: state.studio?.behaviors,
    studioLayers: studioEncodeLayers(),
  });
  applyRuntimeSuppressionsToEditor();
  return true;
}

function restoreCompiledCombinations() {
  return restoreCompiledCombinationsFromKeymapFile() || restoreCompiledCombinationsFromKeyboard();
}

export function applyRuntimeSuppressionsToEditor() {
  if (!state.runtime) return 0;
  return markSuppressedKeymapCombos(state.combos, state.runtime.snapshot || state.runtime.draft, {
    capabilities: state.runtime.capabilities,
  });
}

export function isStockRuntimeSnapshot(snapshot) {
  return !snapshot?.keymapOverrides?.length && !snapshot?.runtimeObjects?.length && !snapshot?.combos?.length;
}

function revertSessionRuntimeCombinations() {
  state.combos = (state.combos || []).filter((item) => !item.added);
  state.macros = (state.macros || []).filter((item) => !item.added);
  state.behaviors = (state.behaviors || []).filter((item) => !item.added);
  for (const item of state.combos) {
    item.deleted = false;
    item.edited = false;
    delete item.runtimeComboId;
  }
  for (const item of state.macros) {
    item.deleted = false;
    item.edited = false;
    delete item.runtimeObjectId;
  }
  for (const item of state.behaviors) {
    item.deleted = false;
    item.edited = false;
  }
}

export async function applyActiveRuntimeToEditor() {
  if (state.studio && state.runtime) {
    try {
      const live = await state.studio.getRuntimeConfig({ timeoutMs: 8000 });
      if (live?.status) state.runtime.status = live.status;
      if (live?.snapshot) {
        state.runtime.snapshot = createRuntimeDraft(live.snapshot);
        state.runtime.draft = createRuntimeDraft(live.snapshot);
      }
    } catch {
      // Keep the local snapshot if readback fails.
    }
  }
  if (isStockRuntimeSnapshot(state.runtime?.snapshot) && state.studio) {
    try {
      await state.studio.getKeymap();
    } catch (error) {
      revertSessionRuntimeCombinations();
      restoreCompiledCombinations();
      fillEditorHolesFromKeymapFile();
      renderKeyboard();
      renderInspect();
      renderCombinations();
      return { stock: true, error: error.message };
    }
    loadEditorFromKeyboard(state.studio, { replace: true });
    if (!restoreCompiledCombinations()) revertSessionRuntimeCombinations();
    fillEditorHolesFromKeymapFile();
    renderBehaviors();
    renderMacros();
    renderCombos();
    renderKeyboard();
    renderInspect();
    return { stock: true };
  }
  applyRuntimeSuppressionsToEditor();
  paintRuntimeOverlayOnEditor(state.runtime?.snapshot);
  fillEditorHolesFromKeymapFile();
  renderKeyboard();
  renderInspect();
  renderCombinations();
  return { stock: false };
}

async function refreshRuntimeFromDevice() {
  if (!state.studio) return null;
  const runtime = await probeRuntimeConfig(state.studio);
  state.runtime = runtime;
  updateStudioButtons();
  renderCombinations();
  return runtime;
}

export function keyboardLoadStatus(loaded) {
  const dropped = loaded.dropped?.length ? ` Discarded editor-only: ${loaded.dropped.join(", ")}.` : "";
  if (!loaded.ok) return loaded.reason;
  const overlay = state.runtime ? ` Running Configuration: ${runtimeOverlaySummary()}.` : "";
  const combos = loaded.restoredCombinations
    ? " Combinations are the compiled keymap plus the overlay on the board."
    : "";
  if (loaded.emptyDevice) {
    return `Showing the keyboard (${loaded.layers} layers). Some cells decoded empty. ${loaded.sample || ""}${dropped}${overlay}${combos}`;
  }
  return `Showing the keyboard: ${loaded.layers} layer(s).${dropped}${overlay}${combos}`;
}

export async function refreshFromKeyboard() {
  if (!state.studio) {
    setStatus("Connect the left half first.");
    return;
  }
  if (
    state.dirty &&
    !window.confirm("Load from the keyboard and discard editor changes, including any layers not on the board?")
  ) {
    return;
  }
  await state.studio.getKeymap();
  await refreshRuntimeFromDevice();
  const loaded = loadEditorFromKeyboard(state.studio, { replace: true });
  renderCombinations();
  setStatus(keyboardLoadStatus(loaded));
}

function looksLikeZeroKey(text) {
  return isPlaceholderBinding(text);
}

function fileBindingText(binding) {
  if (binding?.start != null && binding?.end != null && state.original) {
    return state.original.slice(binding.start, binding.end);
  }
  return "";
}

export function displayBindingText(binding, index = null) {
  const text = binding?.text ?? "";
  if (index == null || !isVacantBinding(text)) return text;
  if (binding?.compiledHole === false) return text;
  if (positionHasRuntimeOverride(state.layer, index)) return text;
  const fileText = compiledFileBinding(state.layers[state.layer]?.id, index, state.layer);
  const filled = preferFileBindingIfVacant(text, fileText);
  if (binding && filled !== text) {
    binding.text = filled;
    binding.compiledHole = true;
  }
  return filled;
}

export function positionHasRuntimeOverride(editorLayerIndex, selectedIndex) {
  const caps = state.runtime?.capabilities;
  const overrides = state.runtime?.snapshot?.keymapOverrides;
  if (!caps || !overrides?.length) return false;
  const mapped = studioLayerIndex(editorLayerIndex);
  const studioLayer = mapped == null ? null : state.studio?.layers?.[mapped];
  if (!studioLayer) return false;
  const stock = Number(caps.selectedToStockPositions?.[selectedIndex]);
  if (!Number.isInteger(stock) || stock < 0) return false;
  return overrides.some((override) => override.layerId === studioLayer.id && override.keyPosition === stock);
}

export function snapshotCompiledFileLayers(layers) {
  state.compiledFileLayers = (layers || []).map((layer) => ({
    id: layer.id,
    name: layer.id,
    bindings: (layer.bindings || []).map((binding) => ({
      text: binding?.text ?? binding ?? "",
    })),
  }));
}

export function fileLayerBindings() {
  if (state.compiledFileLayers?.length) return state.compiledFileLayers;
  if (!state.original || !keyCount()) return null;
  try {
    const layers = parseKeymap(state.original, keyCount()).layers || null;
    if (layers?.length) snapshotCompiledFileLayers(layers);
    return state.compiledFileLayers.length ? state.compiledFileLayers : layers;
  } catch {
    return null;
  }
}

export function compiledFileBinding(layerId, index, fallbackIndex = -1) {
  return fileBindingAt(fileLayerBindings(), layerId, index, fallbackIndex);
}

export function decodeStudioLayerBindings(studioLayer, behaviors, named, fileLayers, editorLayerIndex) {
  // Keyboard positions: the keyboard's key count, whatever layout the editor shows.
  const count = state.deviceProfile?.keyCount || keyCount() || (studioLayer.bindings || []).length;
  const bindings = emptyLayerBindings(count);
  const src = studioLayer.bindings || [];
  const layerName = studioLayer.name || named?.[editorLayerIndex]?.name || studioLayer.id;
  let skipped = 0;
  for (let i = 0; i < Math.min(count, src.length); i++) {
    const decoded = cellsToBinding(src[i], behaviors, named);
    const decodedVacant = !(decoded.ok && !looksLikeZeroKey(decoded.text));
    let next = decodedVacant ? "&none" : decoded.text;
    const overridden = positionHasRuntimeOverride(editorLayerIndex, i);
    if (!overridden) {
      next = preferFileBindingIfVacant(
        next,
        fileBindingAt(fileLayers, layerName, i, editorLayerIndex)
      );
    }
    if (next === "&none") skipped++;
    bindings[i].text = next;
    bindings[i].compiledHole = decodedVacant && !overridden;
  }
  return { bindings, skipped, slots: Math.min(count, src.length) };
}

export function fillEditorHolesFromKeymapFile() {
  const fileLayers = fileLayerBindings();
  if (!fileLayers?.length) return 0;
  return fillVacantBindingsFromFile(state.layers, fileLayers, (layer, li, binding, i) => {
    if (positionHasRuntimeOverride(li, i)) return true;
    if (binding.compiledHole === false) return true;
    return false;
  });
}

export function closeOpenEditors() {
  if (state.runtimeEditor) closeRuntimeEditor();
  if (state.combinationDraft) closeCombinationBuilder();
  if (state.comboDraft) closeComboDialog();
  if (state.behaviorDraft) closeBehaviorEditor();
  if (state.macroDraft) closeMacroEditor();
}

/**
 * The keyboard went away: go back to the start screen (no layout, drawer
 * folded, filters reset) so a reconnect loads everything fresh. A keymap
 * opened from a file, or changes the keyboard never received (`unwritten`,
 * from unwrittenKeyboardChanges), stay on screen instead. Returns true when
 * the editor was cleared.
 */
export function clearEditorAfterDisconnect({ unwritten = [] } = {}) {
  // Edits are written to the keyboard as they are made, so a reconnect brings
  // them back; only changes the keyboard never received keep the screen.
  if (state.source !== "keyboard" || unwritten.length) return false;
  closeOpenEditors();
  state.layers = [];
  state.layer = 0;
  state.layerMenu = null;
  state.layerRename = null;
  state.selected.clear();
  state.history.clear();
  state.combos = [];
  state.behaviors = [];
  state.macros = [];
  state.combinationFilter = "all";
  state.stockBindingTexts = new Map();
  state.runtimeDirtyKeys = new Map();
  state.flashNotice = null;
  state.source = null;
  state.dirty = false;
  foldDrawer();
  updateHistoryButtons();
  renderLayers();
  renderKeyboard();
  renderBehaviors();
  renderMacros();
  renderCombos();
  renderInspect();
  renderPalette();
  setSync("saved");
  return true;
}

export function loadEditorFromKeyboard(client, opts = {}) {
  const replace = opts.replace !== false;
  const studioLayers = client.layers || [];
  if (!studioLayers.length) return { ok: false, reason: "empty keymap on device" };
  rememberDeviceLayers(client);
  if (replace) state.flashNotice = null;
  const prev = state.layers;
  const named = studioLayers.map((l, i) => ({
    id: l.id,
    name: displayLayerName(studioLayerId(l, i, prev[i]?.id)),
  }));
  let skipped = 0;
  let slots = 0;
  let changed = 0;
  const fileLayers = fileLayerBindings();
  const decodedLayers = studioLayers.map((sl, li) => {
    const got = decodeStudioLayerBindings(sl, client.behaviors, named, fileLayers, li);
    skipped += got.skipped;
    slots += got.slots;
    return {
      id: studioLayerId(sl, li, prev[li]?.id),
      bindings: got.bindings,
      start: null,
      end: null,
    };
  });
  const sample = (studioLayers[0]?.bindings || []).slice(0, 6).map((c, i) => {
    const d = cellsToBinding(c, client.behaviors, named);
    return `P${i} id=${c?.behaviorId ?? "?"}/${c?.rawBehaviorId ?? "?"} p1=${c?.param1 ?? "?"} → ${d.text || d.reason}`;
  });

  let dropped = [];
  if (replace) {
    dropped = prev.slice(decodedLayers.length).map((l) => displayLayerName(l.id));
    closeOpenEditors();
    state.layers = decodedLayers;
    state.layer = 0;
    state.layerMenu = null;
    state.layerRename = null;
    state.selected.clear();
    state.history.clear();
    updateHistoryButtons();
    changed = decodedLayers.reduce((n, l) => n + l.bindings.length, 0);
  } else {
    const n = Math.min(prev.length, decodedLayers.length);
    for (let li = 0; li < n; li++) {
      const dest = prev[li].bindings;
      const src = decodedLayers[li].bindings;
      for (let i = 0; i < Math.min(dest.length, src.length); i++) {
        if (dest[i].text !== src[i].text) {
          dest[i].text = src[i].text;
          changed++;
        }
      }
    }
  }

  rememberStockBindings(client);
  state.runtimeDirtyKeys = new Map();
  const restoredCombinations = replace && restoreCompiledCombinations();
  if (!restoredCombinations) applyRuntimeSuppressionsToEditor();
  paintRuntimeOverlayOnEditor(state.runtime?.snapshot);
  fillEditorHolesFromKeymapFile();
  captureLoadedBindingsSnapshot();
  state.source = "keyboard";
  const vsFile = bindingsDifferFromFile();
  state.dirty = replace ? false : vsFile || extraEditorLayers().length > 0;
  setSync(state.dirty ? "unsaved-and-live" : "saved");
  renderLayers();
  renderKeyboard();
  renderBehaviors();
  renderMacros();
  renderCombos();
  renderInspect();
  renderPalette();
  updateChrome();
  return {
    ok: true,
    changed,
    skipped,
    layers: decodedLayers.length,
    dropped,
    emptyDevice: !!(slots && skipped / slots > 0.4),
    sample: sample.join(" · "),
    restoredCombinations,
  };
}

export function studioEncodeLayers() {
  return (state.studio?.layers || []).map((l, i) => ({
    id: l.id,
    name: l.name || state.layers[i]?.id || "",
  }));
}

export function allFileBindings() {
  const out = [];
  for (let li = 0; li < state.layers.length; li++) {
    for (let i = 0; i < state.layers[li].bindings.length; i++) {
      out.push({ layer: li, index: i, text: state.layers[li].bindings[i].text });
    }
  }
  return out;
}

export function rememberDeviceLayers(client) {
  const layers = client?.layers || state.studio?.layers || [];
  state.deviceLayerCount = layers.length;
}

export function layerOnDevice(index) {
  return mapStudioLayerIndex(state.layers, state.studio?.layers || [], index) != null;
}

export function studioLayerIndex(fileLayerIndex) {
  return mapStudioLayerIndex(state.layers, state.studio?.layers || [], fileLayerIndex);
}

export function extraEditorLayers() {
  if (!state.studio?.layers?.length) return [];
  return state.layers.filter((_, i) => !layerOnDevice(i)).map((l) => displayLayerName(l.id));
}

const FLASH_COPY = {
  layer: {
    title: (n) => (n ? `Added ${n}.` : "New layer."),
    line: "Not connected — download the keymap and flash to add this layer to your board.",
    status: "New layer — download keymap and flash",
  },
  "layer-delete": {
    title: (n) => (n ? `Deleted ${n}.` : "Layer removed."),
    line: "Not connected — download the keymap and flash to remove this layer from your board.",
    status: "Layer removed — download keymap and flash",
  },
  macro: {
    title: (n) => (n ? `Saved &${String(n).replace(/^&/, "")}.` : "New macro."),
    line: "New macros cannot be applied live.",
    status: "New macro — download keymap and flash",
  },
  combo: {
    title: (n) => (n ? `Saved ${n}.` : "New combo."),
    line: "New combos cannot be applied live.",
    status: "New combo — download keymap and flash",
  },
  behavior: {
    title: (n) => (n ? `Saved &${String(n).replace(/^&/, "")}.` : "New behavior."),
    line: "New behaviors cannot be applied live.",
    status: "New behavior — download keymap and flash",
  },
  params: {
    title: (n) => (n ? `Saved ${n}.` : "This change needs a flash."),
    line: "This change cannot be applied live.",
    status: "This change needs a flash",
  },
};

const FLASH_FOOT = "Download the keymap, put it in your firmware repo, and flash.";

export function clearFlashNotice() {
  if (!state.flashNotice) return;
  state.flashNotice = null;
  updateFlashBanner();
}

export function showFlashNeeded(kind, name, { created = true, line = "" } = {}) {
  const key = created ? kind : "params";
  state.flashNotice = { kind: key, name, created, line };
  updateFlashBanner();
  const copy = FLASH_COPY[key] || FLASH_COPY.params;
  setStatus(`${copy.title(name)} ${copy.status}.`);
}

export function isFlashRequiredReason(reason) {
  return /download.*flash|flash.*download|cannot be applied live|not live-editable|no Studio parameter metadata|not in this firmware/i.test(
    String(reason || "")
  );
}

export function showFlashNeededForBinding(text, reason) {
  const name = String(text || "").trim() || "This binding";
  const line = /&mmv\b|&msc\b|mouse move|scroll|parameter metadata/i.test(`${name} ${reason || ""}`)
    ? "Mouse move/scroll bindings cannot be applied live by this firmware."
    : "This binding cannot be applied live.";
  showFlashNeeded("params", name, { created: false, line });
}

export function updateLayerOfflineBanner() {
  updateFlashBanner();
}

export function updateFlashBanner() {
  const el = $("layer-offline");
  const text = $("layer-offline-text");
  const titleEl = $("flash-banner-title");
  if (!el) return;
  if (state.studio && !layerOnDevice(state.layer)) {
    const name = displayLayerName(state.layers[state.layer]?.id);
    if (titleEl) titleEl.textContent = `${name} is not on this keyboard.`;
    if (text) {
      text.textContent = `You can edit ${name} here, but Apply cannot add it over USB. The board has no ${name}, so those keys still type the base/transparent letter. ${FLASH_FOOT}`;
    }
    el.hidden = false;
    return;
  }
  if (state.flashNotice) {
    const copy = FLASH_COPY[state.flashNotice.kind] || FLASH_COPY.params;
    if (titleEl) titleEl.textContent = copy.title(state.flashNotice.name);
    if (text) text.textContent = `${state.flashNotice.line || copy.line} ${FLASH_FOOT}`;
    el.hidden = false;
    return;
  }
  el.hidden = true;
}

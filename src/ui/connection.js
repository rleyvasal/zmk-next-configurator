import { displayLayerName, studioLayerId } from "../keymap/keymap.js";
import { deviceProfile, rememberDeviceLayout } from "../layouts/device-layout.js";
import {
  bindingTextFromAction,
  createRuntimeDraft,
  stockToSelectedIndex,
} from "../connection/runtime-draft.js";
import {
  connectKnownStudioPort,
  connectStudio,
  LOCKED_MESSAGE,
  UNLOCK_PROMPT,
} from "../connection/studio.js";
import { fileBindingAt, isVacantBinding, preferFileBindingIfVacant } from "../connection/studio-bind.js";
import { $, state } from "./state.js";
import {
  liveBlockReason,
  setKbBattery,
  setStatus,
  setStudioLabel,
  setUnlockStatus,
  updateChrome,
  updateStudioButtons,
} from "./chrome.js";
import { keyCount } from "./inspect.js";
import { renderCombinations } from "./combinations.js";
import {
  decodeStudioLayerBindings,
  fileLayerBindings,
  clearEditorAfterDisconnect,
  keyboardLoadStatus,
  loadEditorFromKeyboard,
  positionHasRuntimeOverride,
  refreshFromKeyboard,
  rememberDeviceLayers,
  studioLayerIndex,
} from "./device-sync.js";
import { attachKeyboardLog } from "./keyboard-log.js";
import { unwrittenKeyboardChanges } from "./live.js";
import { runtimeEncodeOpts } from "./runtime-apply.js";
import { applyProfileObject } from "./files.js";

async function attemptProbeRuntimeConfig(client, { capsTimeoutMs, configTimeoutMs }) {
  const capabilities = await client.getRuntimeCapabilities({ timeoutMs: capsTimeoutMs });
  const config = await client.getRuntimeConfig({ timeoutMs: configTimeoutMs });
  const keyCount = client.layers?.[0]?.bindings?.length || 0;
  if (
    !keyCount ||
    capabilities.selectedPositionCount !== keyCount ||
    capabilities.selectedToStockPositions?.length !== keyCount
  ) {
    // An older Runtime Config v1 build can understand the RPC but cannot
    // safely translate the editor's selected layout into stock positions.
    // Keep the established Studio path available instead of guessing.
    console.warn(
      "[probeRuntimeConfig] key-count mismatch, Runtime Config disabled for this session:",
      { keyCount, selectedPositionCount: capabilities.selectedPositionCount, selectedToStockPositionsLength: capabilities.selectedToStockPositions?.length }
    );
    return null;
  }
  // Compiled combos are only listed by firmware that supports it; an older
  // build (or a failed read) leaves them to the keymap file, as before.
  // Right after a plug-in the keyboard can be slow to answer, so try twice.
  let compiledCombos = null;
  for (const timeoutMs of [configTimeoutMs, configTimeoutMs * 2]) {
    try {
      compiledCombos = await client.getCompiledCombos({ timeoutMs });
      break;
    } catch (err) {
      console.warn("[probeRuntimeConfig] could not read the keyboard's compiled combos:", err);
    }
  }
  return {
    capabilities,
    snapshot: config.snapshot,
    status: config.status,
    draft: createRuntimeDraft(config.snapshot),
    compiledCombos,
  };
}

export async function probeRuntimeConfig(client) {
  try {
    return await attemptProbeRuntimeConfig(client, { capsTimeoutMs: 1500, configTimeoutMs: 3000 });
  } catch (err) {
    // Runtime Config is an optional ZMK Next subsystem, so a failure here is
    // ordinarily just "this firmware doesn't have it" - but the same short
    // timeouts that keep that fallback fast can also fire on a genuinely
    // Runtime-Config-capable board that's momentarily slow (e.g. right after
    // a reconnect, or with a large snapshot after a lot of live editing).
    // One retry with more generous timeouts tells those two cases apart
    // without slowing down the common "not supported" path, which fails the
    // same way on the retry too.
    console.warn("[probeRuntimeConfig] first attempt threw, retrying with longer timeouts:", err);
    try {
      return await attemptProbeRuntimeConfig(client, { capsTimeoutMs: 4000, configTimeoutMs: 6000 });
    } catch (retryErr) {
      console.warn("[probeRuntimeConfig] retry also threw, Runtime Config disabled for this session:", retryErr);
      return null;
    }
  }
}

async function establishStudioConnection({ connector = connectStudio, silent = false } = {}) {
  if (!silent) setStudioLabel("Connecting…");
  try {
    // A silent auto-connect doesn't wait for the unlock key; Connect does.
    const onLocked = silent
      ? undefined
      : () => {
          setStudioLabel("Locked: press unlock key", "err");
          setUnlockStatus(UNLOCK_PROMPT);
        };
    const client = await connector({ onLocked });
    if (!client) return null;
    state.studio = client;
    state.studioLost = false;
    client.onLost = () => keyboardLost(client);
    // Read the keyboard's layout first: its bindings are decoded by its own key count.
    state.deviceProfile = deviceProfile(client);
    rememberDeviceLayers(client);
    rememberStockBindings(client);
    state.runtimeDirtyKeys = new Map();
    state.runtime = await probeRuntimeConfig(client);
    await attachKeyboardLog(client);
    const deviceLabel = $("runtime-banner-device");
    if (deviceLabel) deviceLabel.textContent = client.deviceName || state.profile?.name || "Keyboard";
    setStudioLabel(state.runtime ? "Connected · Running Configuration ready" : "Connected", "on");
    $("session").classList.add("live");
    updateStudioButtons();
    renderCombinations();
    return client;
  } catch (err) {
    if (silent) return null;
    if (err?.name === "NotFoundError") {
      setStudioLabel("Not connected");
      setStatus("Connect cancelled.");
    } else if (err?.message?.startsWith(LOCKED_MESSAGE)) {
      setStudioLabel("Locked", "err");
      setUnlockStatus(err.message);
    } else {
      setStudioLabel("Connect failed", "err");
      setStatus(err.message);
    }
    return null;
  }
}

// Shared dirty-check-then-load-then-report sequence for any path that
// already has a connected client and wants to paint its keymap into the editor.
function loadKeyboardIntoEditor(client) {
  // The layout always comes from the keyboard. Without one, nothing is drawn or written.
  state.deviceProfile = deviceProfile(client);
  if (!state.deviceProfile) {
    updateChrome();
    updateStudioButtons();
    setStatus(
      `Connected to ${client.deviceName || "the keyboard"}, but its firmware didn't report a physical layout, so the editor can't draw it or write to it. Update the firmware to a ZMK Studio build.`
    );
    return;
  }
  rememberDeviceLayout(state.deviceProfile);
  if (
    state.dirty &&
    !window.confirm("Load from the keyboard and discard editor changes, including any layers not on the board?")
  ) {
    // Same number of keys: keep the edits but draw them on the keyboard's own layout.
    if (state.keys.length === state.deviceProfile.keys.length) {
      applyProfileObject(state.deviceProfile, { imported: true, source: "device" });
    }
    updateChrome();
    updateStudioButtons();
    setStatus(
      liveBlockReason() ||
        `Connected to ${client.deviceName}. Editor kept local changes. Apply loaded config to keyboard to push them.`
    );
    return;
  }
  applyProfileObject(state.deviceProfile, { imported: true, source: "device" });
  const loaded = loadEditorFromKeyboard(client, { replace: true });
  if (!loaded.ok) {
    setStatus(`Connected, but keyboard decode failed: ${loaded.reason}`);
    return;
  }
  renderCombinations();
  setStatus(keyboardLoadStatus(loaded));
}

export function runtimeEditorLayers() {
  const editorLayers = [];
  const deviceLayerIds = [];
  const skipped = [];
  for (let layerIndex = 0; layerIndex < state.layers.length; layerIndex++) {
    const mapped = studioLayerIndex(layerIndex);
    const deviceLayer = mapped == null ? null : state.studio?.layers?.[mapped];
    if (!deviceLayer) {
      skipped.push(displayLayerName(state.layers[layerIndex]?.id));
      continue;
    }
    editorLayers.push(state.layers[layerIndex]);
    deviceLayerIds.push(deviceLayer.id);
  }
  return { editorLayers, deviceLayerIds, skipped };
}

export function rememberStockBindings(client = state.studio) {
  const layers = client?.layers || [];
  const named = layers.map((layer, index) => ({
    id: layer.id,
    name: displayLayerName(studioLayerId(layer, index)),
  }));
  const fileLayers = fileLayerBindings();
  const previous = state.stockBindingTexts;
  const map = new Map();
  layers.forEach((layer, li) => {
    const decoded = decodeStudioLayerBindings(
      layer,
      client.behaviors,
      named,
      fileLayers,
      li
    ).bindings.map((binding) => binding.text);
    const prev = previous.get(layer.id);
    const layerName = layer.name || named[li]?.name || layer.id;
    map.set(
      layer.id,
      decoded.map((text, i) => {
        if (!positionHasRuntimeOverride(li, i)) return text;
        if (prev?.[i] && !isVacantBinding(prev[i])) return prev[i];
        return preferFileBindingIfVacant("&none", fileBindingAt(fileLayers, layerName, i, li));
      })
    );
  });
  state.stockBindingTexts = map;
}

export function compiledBindingTextsForDeviceLayers(deviceLayerIds) {
  return deviceLayerIds.map((layerId) => state.stockBindingTexts?.get?.(layerId) || []);
}

export function paintRuntimeOverlayOnEditor(snapshot) {
  const caps = state.runtime?.capabilities;
  if (!snapshot?.keymapOverrides?.length || !caps || !state.studio?.layers?.length) return 0;
  const opts = runtimeEncodeOpts();
  let painted = 0;
  for (const override of snapshot.keymapOverrides) {
    const selected = stockToSelectedIndex(caps, override.keyPosition);
    if (selected < 0) continue;
    const studioIndex = (state.studio.layers || []).findIndex((layer) => layer.id === override.layerId);
    if (studioIndex < 0) continue;
    const editorIndex = state.layers.findIndex((_, index) => studioLayerIndex(index) === studioIndex);
    if (editorIndex < 0) continue;
    const text = bindingTextFromAction(override.action, opts);
    const binding = state.layers[editorIndex]?.bindings?.[selected];
    if (!text || !binding) continue;
    binding.text = text;
    binding.compiledHole = false;
    painted++;
  }
  return painted;
}

export async function connectToKeyboard() {
  if (state.studio) {
    await refreshFromKeyboard();
    return;
  }
  const client = await establishStudioConnection();
  if (!client) return;
  loadKeyboardIntoEditor(client);
}

// Reconnects silently on page load if a port from an earlier session is
// still there to answer - getPorts()/port.open() don't need a user gesture,
// only the picker (requestPort()) does. Loads the keyboard's live keymap
// into the editor on success, same as a manual Connect; does nothing
// (leaving the manual Connect button as the fallback) if no keyboard
// answers.
// The cable was pulled or the keyboard reset. Say so instead of looking connected:
// the keymap stays on screen (editable, downloadable) but nothing is written to
// the keyboard until it is back.
export function keyboardLost(client) {
  if (state.studio !== client) return;
  // Decide before forgetting the keyboard: this needs its layers and snapshot.
  const unwritten = unwrittenKeyboardChanges();
  client.close().catch(() => {});
  state.studio = null;
  state.studioLost = true;
  state.runtime = null;
  setKbBattery(null);
  $("session")?.classList.remove("live");
  for (const id of ["runtime-banner-label", "runtime-banner-summary", "runtime-banner-restore", "runtime-banner-debug"]) {
    const el = $(id);
    if (el) el.hidden = true;
  }
  setStudioLabel("Disconnected · plug the keyboard back in to reconnect", "err lost");
  // Back to the start screen; plugging it back in loads layout, keys and
  // combinations fresh. Unsaved edits or an opened keymap file are kept.
  const cleared = clearEditorAfterDisconnect({ unwritten });
  updateStudioButtons();
  renderCombinations();
  setStatus(
    cleared
      ? `${client.deviceName || "The keyboard"} was disconnected. Plug it back in to load its layout and keymap again.`
      : `${client.deviceName || "The keyboard"} was disconnected. Kept on screen${unwritten.length ? ` (${unwritten.join(", ")})` : ""}; nothing is written to the keyboard until it is back.`
  );
}

let reconnecting = false;

// Plugged back in: reconnect without a click (the port was allowed already).
// The port can take a moment to answer after it appears, so try a few times.
export async function reconnectAfterPlugIn() {
  if (state.studio || reconnecting || !state.studioLost) return;
  reconnecting = true;
  try {
    for (const wait of [300, 1000, 2500]) {
      await new Promise((r) => setTimeout(r, wait));
      if (state.studio) return;
      const client = await establishStudioConnection({ connector: connectKnownStudioPort, silent: true });
      if (client) {
        loadKeyboardIntoEditor(client);
        return;
      }
    }
  } finally {
    reconnecting = false;
  }
}

export function watchSerialPlugging() {
  if (!navigator.serial?.addEventListener) return;
  navigator.serial.addEventListener("disconnect", (ev) => {
    const client = state.studio;
    if (client && (!ev.target || ev.target === client.port || ev.port === client.port)) client.lost();
  });
  navigator.serial.addEventListener("connect", () => {
    reconnectAfterPlugIn();
  });
}

export async function tryAutoConnectOnLoad() {
  const client = await establishStudioConnection({ connector: connectKnownStudioPort, silent: true });
  if (client) loadKeyboardIntoEditor(client);
}

import { UNLOCK_HELP_URL } from "../connection/studio.js";
import { parseBatteryLine } from "../connection/console-log.js";
import { $, state } from "./state.js";
import { extraEditorLayers } from "./device-sync.js";

export function setStatus(msg) {
  $("status").textContent = msg;
}

/** Status text followed by a link that opens in a new tab. */
function setStatusWithLink(msg, linkText, href) {
  const status = $("status");
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = linkText;
  status.replaceChildren(`${msg} `, link);
}

export function setUnlockStatus(msg) {
  setStatusWithLink(msg, "No unlock key? How to add one", UNLOCK_HELP_URL);
}

function fileDiffCount() {
  let n = 0;
  for (const layer of state.layers) {
    for (const b of layer.bindings || []) {
      if (b.start == null || b.end == null || b.text !== state.original.slice(b.start, b.end)) n++;
    }
  }
  return n;
}

function sourceStatusText() {
  const extra = extraEditorLayers();
  const extraNote = extra.length ? ` · ${extra.join(", ")} not on board` : "";
  if (state.source === "keyboard") {
    return `Showing: Keyboard${extraNote}`;
  }
  if (state.source === "github") {
    return `Showing: GitHub · ${state.sourceLabel || "repository"}`;
  }
  return `Showing: File · ${state.sourceLabel || state.keymapPath || "keymap"}`;
}

export function updateChrome() {
  const bar = $("source-status");
  const barText = $("source-status-text");
  if (bar) bar.dataset.source = state.source || "file";
  if (barText) barText.textContent = sourceStatusText();
  const apply = $("studio-apply");
  if (apply) apply.disabled = !state.studio || !state.configLoaded || !!liveBlockReason();
}

export function setSync(next) {
  state.sync = next;
  const el = $("sync-state");
  if (el) {
    const text =
      next === "unsaved-and-live"
        ? "Unsaved changes on keyboard."
        : next === "unsaved"
          ? "Unsaved changes in editor"
          : "All changes saved";
    el.textContent = text;
    el.dataset.sync = next === "unsaved-and-live" ? "unsaved-and-live" : next;
  }
  updateChrome();
}

export function setDirty(d) {
  state.dirty = d;
  if (d) setSync("unsaved");
  else setSync("saved");
  updateStudioButtons();
}

export function setStudioLabel(text, kind = "") {
  const banner = $("runtime-banner");
  const conn = $("runtime-banner-conn");
  if (banner && conn) {
    banner.hidden = !state.studio && !state.studioLost;
    banner.className = `runtime-banner ${kind}`.trim();
    conn.textContent = text;
  }
  if (!state.studio) setKbBattery(null);
}

export function setKbBattery(line) {
  const wrap = $("kb-batt");
  const leftEl = $("kb-batt-left");
  const rightEl = $("kb-batt-right");
  if (!wrap || !leftEl || !rightEl) return;
  const parsed = parseBatteryLine(line);
  if (!parsed) {
    wrap.hidden = true;
    leftEl.textContent = "L —";
    rightEl.textContent = "R —";
    leftEl.className = "kb-batt-chip";
    rightEl.className = "kb-batt-chip";
    return;
  }
  wrap.hidden = false;
  if (parsed.leftUsb && parsed.left != null) {
    leftEl.textContent = `L ${parsed.left}%`;
    leftEl.className = parsed.left <= 15 ? "kb-batt-chip usb low" : "kb-batt-chip usb";
    leftEl.title = "Last left-cell reading before USB. Charge voltage is not SoC.";
  } else if (parsed.leftUsb) {
    leftEl.textContent = "L USB";
    leftEl.className = "kb-batt-chip usb";
    leftEl.title = "Left is on USB. Unplug once so we can remember a cell reading.";
  } else if (parsed.left == null) {
    leftEl.textContent = "L —";
    leftEl.className = "kb-batt-chip";
    leftEl.title = "";
  } else {
    leftEl.textContent = `L ${parsed.left}%`;
    leftEl.className = parsed.left <= 15 ? "kb-batt-chip low" : "kb-batt-chip";
    leftEl.title = "Left half cell";
  }
  if (parsed.right == null) {
    rightEl.textContent = "R —";
    rightEl.className = "kb-batt-chip";
    rightEl.title = "Right half has not reported yet";
  } else {
    rightEl.textContent = `R ${parsed.right}%`;
    rightEl.className = parsed.right <= 15 ? "kb-batt-chip low" : "kb-batt-chip";
    rightEl.title = "Right half cell";
  }
}

export function updateStudioButtons() {
  const on = !!state.studio;
  const blocked = liveBlockReason();
  $("studio-apply").disabled = !on || !state.configLoaded || !!blocked;
  $("studio-apply").title = blocked || "";
  const hint = $("live-hint");
  if (hint) {
    hint.innerHTML = "<strong>Live Apply</strong> saves changes to your keyboard. Flash is needed for custom bindings and pointer move/scroll.";
  }
}

// Writes to the keyboard are by key position, so they are only safe while the editor
// shows the layout the connected keyboard reported.
export function liveBlockReason() {
  if (!state.studio) return null;
  const name = state.studio.deviceName || "The keyboard";
  if (!state.deviceProfile) {
    return `${name} didn't report its layout, so edits can't be matched to its keys. Writing to the keyboard is off.`;
  }
  if (state.keys.length !== state.deviceProfile.keys.length) {
    return `The editor shows ${state.profile?.name || "another layout"} (${state.keys.length} keys) but ${name} has ${state.deviceProfile.keys.length}. Writing to the keyboard is off: download your keymap, then connect again and load from the keyboard.`;
  }
  return null;
}

export function liveBlocked() {
  const reason = liveBlockReason();
  if (reason) setStatus(reason);
  return !!reason;
}

export function updateHistoryButtons() {
  const undo = $("undo");
  const redo = $("redo");
  if (!undo || !redo) return;
  const u = state.history.peekUndo();
  const r = state.history.peekRedo();
  undo.disabled = !u;
  redo.disabled = !r;
  undo.title = u ? `Undo ${u.description}` : "Undo";
  redo.title = r ? `Redo ${r.description}` : "Redo";
}

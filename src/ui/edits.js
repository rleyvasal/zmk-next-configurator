import { BindingSetCommand } from "../core/history.js";
import { state } from "./state.js";
import { liveBlockReason, setDirty, setStatus, updateHistoryButtons } from "./chrome.js";
import { afterLayerChange, confirmProtected, currentBindings } from "./layers.js";
import { renderInspect } from "./inspect.js";
import { clearTransientUi, renderKeyboard } from "./board.js";
import { queueLive } from "./live.js";
import { renderBehaviors } from "./behaviors.js";
import { renderMacros } from "./macros.js";
import { studioLayerIndex } from "./device-sync.js";

function runtimeDirtyKeyId(layerIndex, index) {
  return `${layerIndex}:${index}`;
}

function noteRuntimeDirtyKey(layerIndex, index, text) {
  if (!state.runtime) return;
  const mapped = studioLayerIndex(layerIndex);
  const studioLayer = mapped == null ? null : state.studio?.layers?.[mapped];
  const id = runtimeDirtyKeyId(layerIndex, index);
  state.runtimeDirtyKeys.set(id, {
    layerIndex,
    index,
    text,
    layerId: studioLayer?.id,
  });
}

function applyBindingField(layerIndex, changes, field, opts = {}) {
  const bindings = state.layers[layerIndex]?.bindings;
  const list = field === "before" ? [...changes].reverse() : changes;
  for (const c of list) {
    if (bindings?.[c.index]) {
      bindings[c.index].text = c[field];
      bindings[c.index].compiledHole = false;
    }
    noteRuntimeDirtyKey(layerIndex, c.index, c[field]);
    queueLive(layerIndex, c.index, c[field]);
  }
  state.layer = layerIndex;
  setDirty(true);
  renderKeyboard();
  renderMacros();
  renderBehaviors();
  if (!opts.skipInspect) renderInspect();
}

export function applyBindingSets(sets, label, opts = {}) {
  const layer = currentBindings();
  const changes = [];
  for (const { index, text } of sets) {
    const b = layer[index];
    if (!b || b.text === text) continue;
    if (!opts.quiet && !confirmProtected(index, `${label}`)) return false;
    changes.push({ index, before: b.text, after: text });
  }
  if (!changes.length) return false;
  if (opts.noUndo) {
    applyBindingField(state.layer, changes, "after", opts);
  } else {
    state.history.execute(
      new BindingSetCommand({
        layer: state.layer,
        changes,
        description: label,
        apply: applyBindingField,
      })
    );
    updateHistoryButtons();
  }
  if (!opts.silent) {
    const blocked = liveBlockReason();
    setStatus(blocked ? `${label}. ${blocked}` : label);
  }
  return true;
}

export function assignBinding(index, text, opts = {}) {
  return applyBindingSets([{ index, text }], `P${index} → ${text}`, opts);
}

export function undoBindings() {
  clearTransientUi();
  const cmd = state.history.undo();
  updateHistoryButtons();
  if (!cmd) {
    setStatus("Nothing to undo.");
    return;
  }
  afterLayerChange();
  setStatus(`Undid ${cmd.description}`);
}

export function redoBindings() {
  clearTransientUi();
  const cmd = state.history.redo();
  updateHistoryButtons();
  if (!cmd) {
    setStatus("Nothing to redo.");
    return;
  }
  afterLayerChange();
  setStatus(`Redid ${cmd.description}`);
}

export function typingInField(el) {
  const tag = el?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable;
}

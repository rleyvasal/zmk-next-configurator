import {
  applyLayerIndexMap,
  countLayerTokenUses,
  displayLayerName,
  emptyLayerBindings,
  findLayerActivators,
  indexMapAfterDelete,
  indexMapAfterInsert,
  indexMapAfterReorder,
  layerToken,
  neutralizeLayerToken,
  nextLayerId,
  protectionFor,
  rewriteLayerToken,
  studioLayerId,
} from "../keymap/keymap.js";
import {
  CreateLayerCommand,
  DeleteLayerCommand,
  DuplicateLayerCommand,
  RenameLayerCommand,
  ReorderLayerCommand,
} from "../core/history.js";
import { formatBinding, parseBinding } from "../behaviors/inspect.js";
import { $, state } from "./state.js";
import { setDirty, setStatus, updateHistoryButtons } from "./chrome.js";
import { keyCount, renderInspect } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { queueLiveLayerOp } from "./live.js";
import { assignBinding } from "./edits.js";
import { renderCombos } from "./combinations.js";
import { renderBehaviors, updateBehaviorView } from "./behaviors.js";
import { renderMacros } from "./macros.js";
import { layerOnDevice, showFlashNeeded, studioLayerIndex, updateLayerOfflineBanner } from "./device-sync.js";

export function currentBindings() {
  return state.layers[state.layer]?.bindings ?? [];
}

export function currentProtection(index) {
  return protectionFor(index, state.layer, state.combos);
}

export function currentActivators() {
  return findLayerActivators(state.layers, state.layer);
}

export function confirmProtected(index, action) {
  const why = currentProtection(index);
  if (!why) return true;
  return window.confirm(`Position ${index} is a combo / recovery key (${why}).\n${action} anyway?`);
}

export function selectOnly(index) {
  state.selected.clear();
  if (index != null) state.selected.add(index);
  renderKeyboard();
  renderBehaviors();
  renderMacros();
  renderCombos();
  renderInspect();
}

export function selectLayer(i) {
  if (i < 0 || i >= state.layers.length) return;
  state.layer = i;
  state.layerMenu = null;
  updateLayerOfflineBanner();
  renderLayers();
  if (state.behaviorDraft) updateBehaviorView();
  renderKeyboard();
  renderBehaviors();
  renderMacros();
  renderCombos();
  renderInspect();
}

export function afterLayerChange() {
  setDirty(true);
  renderLayers();
  renderPalette();
  renderKeyboard();
  renderBehaviors();
  renderMacros();
  renderCombos();
  renderInspect();
}

const layerHost = {
  insertLayer(at, layer) {
    applyLayerIndexMap(state.layers, state.combos, indexMapAfterInsert(state.layers.length, at));
    state.layers.splice(at, 0, layer);
    state.layer = at;
  },
  removeLayerAt(at) {
    applyLayerIndexMap(state.layers, state.combos, indexMapAfterDelete(state.layers.length, at));
    state.layers.splice(at, 1);
    if (state.layer >= state.layers.length) state.layer = state.layers.length - 1;
    else if (state.layer > at) state.layer -= 1;
  },
  reorderLayer(from, to) {
    applyLayerIndexMap(state.layers, state.combos, indexMapAfterReorder(from, to, state.layers.length));
    const [item] = state.layers.splice(from, 1);
    state.layers.splice(to, 0, item);
    state.layer = to;
  },
  renameLayerId(index, fromId, toId) {
    const fromTok = layerToken(fromId);
    const toTok = layerToken(toId);
    for (const l of state.layers) {
      for (const b of l.bindings) b.text = rewriteLayerToken(b.text, fromTok, toTok);
    }
    if (state.layers[index]) state.layers[index].id = toId;
  },
  neutralizeToken(token) {
    neutralizeLayerToken(state.layers, token);
  },
  restoreBindings(changes) {
    for (const c of changes || []) {
      const b = state.layers[c.layer]?.bindings[c.index];
      if (b) b.text = c.before;
    }
  },
  restoreCombos(rows) {
    for (const row of rows || []) {
      const live = state.combos.find((c) => c.id === row.id);
      if (!live) continue;
      live.layers = Array.isArray(row.layers) ? [...row.layers] : row.layers;
      live.edited = row.edited;
      live.deleted = row.deleted;
    }
  },
};

function runHistory(cmd, after) {
  state.history.execute(cmd);
  updateHistoryButtons();
  if (after) after();
  return cmd;
}

export function createLayer(after = state.layers.length - 1) {
  const id = nextLayerId(state.layers);
  const at = Math.min(after + 1, state.layers.length);
  runHistory(
    new CreateLayerCommand(layerHost, {
      at,
      id,
      bindings: emptyLayerBindings(keyCount()),
      description: `Add ${displayLayerName(id)}`,
    }),
    () => {
      state.layerRename = at;
      // A brand-new layer is unreachable until some key on BASE activates it.
      // Switch to BASE and ask the user to pick that key now, rather than
      // leaving them on the new (empty, unreachable) layer with no next step.
      state.layer = 0;
      state.selected = new Set();
      state.pendingLayerActivation = { layerId: id };
      afterLayerChange();
      if (state.studio) queueLiveLayerOp({ kind: "add", name: displayLayerName(id) });
      else showFlashNeeded("layer", displayLayerName(id));
      setStatus(
        `${displayLayerName(id)} created. Click a key on ${displayLayerName(state.layers[0]?.id)} to bind it as ${displayLayerName(id)}'s hold-activation key.`
      );
    }
  );
}

/**
 * Finishes the "pick a hold key for the new layer" flow started by
 * createLayer(): binds the clicked BASE key to a layer-tap (&lt) that opens
 * the pending layer on hold, preserving the key's prior plain keypress as the
 * tap value (falling back to ESC), then opens that key in the normal inspect
 * panel so the user can adjust the tap/behavior further.
 */
export function handlePendingLayerActivationClick(index) {
  const pending = state.pendingLayerActivation;
  state.pendingLayerActivation = null;
  if (!pending) return;
  state.layer = 0;
  const priorText = currentBindings()[index]?.text ?? "";
  const priorModel = parseBinding(priorText);
  const tap = priorModel.behavior === "kp" && priorModel.key && !priorModel.mods.length ? priorModel.key : "ESC";
  const text = formatBinding({ behavior: "lt", layer: layerToken(pending.layerId), key: tap, mods: [] });
  assignBinding(index, text, { silent: true });
  selectOnly(index);
  setStatus(`P${index} now holds ${displayLayerName(pending.layerId)} (tap: ${tap}). Adjust it in the panel below.`);
}

function duplicateLayer(index) {
  const src = state.layers[index];
  if (!src) return;
  const id = nextLayerId(state.layers);
  const at = index + 1;
  runHistory(
    new DuplicateLayerCommand(layerHost, {
      from: index,
      at,
      id,
      texts: src.bindings.map((b) => b.text),
      description: `Duplicate ${displayLayerName(src.id)}`,
    }),
    () => {
      state.layerRename = at;
      afterLayerChange();
      showFlashNeeded("layer", displayLayerName(id));
    }
  );
}

function renameLayer(index, raw) {
  const layer = state.layers[index];
  if (!layer) return;
  let slug = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_|_$/g, "");
  if (!slug) {
    setStatus("Layer needs a name.");
    return;
  }
  if (!/^[a-z]/.test(slug)) slug = `layer_${slug}`;
  const id = slug.endsWith("_layer") || /^layer_\d+$/.test(slug) ? slug : `${slug}_layer`;
  if (state.layers.some((l, i) => i !== index && l.id === id)) {
    setStatus(`${id} already exists.`);
    return;
  }
  if (id === layer.id) {
    state.layerRename = null;
    renderLayers();
    return;
  }
  const fromId = layer.id;
  const studioIdx = studioLayerIndex(index);
  const studioLayerId = studioIdx != null ? state.studio.layers[studioIdx].id : null;
  runHistory(
    new RenameLayerCommand(layerHost, {
      index,
      fromId,
      toId: id,
      description: `Rename ${displayLayerName(fromId)}`,
    }),
    () => {
      state.layerRename = null;
      afterLayerChange();
      if (state.studio && studioLayerId != null) {
        queueLiveLayerOp({ kind: "rename", studioLayerId, name: displayLayerName(id) });
      } else {
        setStatus(`Renamed to ${displayLayerName(id)}.`);
      }
    }
  );
}

function deleteLayer(index) {
  if (state.layers.length <= 1) {
    setStatus("Need at least one layer.");
    return;
  }
  const layer = state.layers[index];
  const name = displayLayerName(layer.id);
  const token = layerToken(layer.id);
  const uses = countLayerTokenUses(
    state.layers.filter((_, i) => i !== index),
    token
  );
  const extra = uses ? `\n${uses} key(s) point at this layer and will become &trans.` : "";
  if (!window.confirm(`Delete layer ${name} (${index})?${extra}`)) return;
  const neutralized = [];
  state.layers.forEach((l, li) => {
    l.bindings.forEach((b, ki) => {
      const parts = String(b.text || "").trim().split(/\s+/);
      if (li === index) return;
      if ((parts[0] === "&lt" || parts[0] === "&mo" || parts[0] === "&to" || parts[0] === "&tog") && parts[1] === token) {
        neutralized.push({ layer: li, index: ki, before: b.text });
      }
    });
  });
  const saved = {
    token,
    layer: {
      id: layer.id,
      added: !!layer.added,
      start: layer.start,
      end: layer.end,
      bindings: layer.bindings.map((b) => ({ ...b })),
    },
  };
  const combos = state.combos.map((c) => ({
    id: c.id,
    layers: Array.isArray(c.layers) ? [...c.layers] : c.layers,
    edited: c.edited,
    deleted: c.deleted,
  }));
  const studioIdx = studioLayerIndex(index);
  // Map each neutralized (now-&trans) key to its device-side layer index
  // before the deletion shifts local layer indices around, so the live
  // "remove" job can push the same &trans rewrite to the device that
  // layerHost.neutralizeToken already applied locally - otherwise the
  // device keeps a dangling &lt/&mo/&to/&tog reference to a layer that no
  // longer exists there, while the editor thinks it's already &trans.
  const neutralizedLive = neutralized
    .map((n) => ({ studioLayerIdx: studioLayerIndex(n.layer), index: n.index }))
    .filter((n) => n.studioLayerIdx != null);
  runHistory(
    new DeleteLayerCommand(layerHost, {
      index,
      saved,
      neutralized,
      combos,
      description: `Delete ${name}`,
    }),
    () => {
      afterLayerChange();
      if (state.studio && studioIdx === 0) {
        showFlashNeeded("layer-delete", name, {
          line: "The board's default layer can't be removed live. Download the keymap and flash to remove it.",
        });
      } else if (state.studio && studioIdx != null) {
        queueLiveLayerOp({ kind: "remove", studioIdx, name, neutralized: neutralizedLive });
      } else {
        showFlashNeeded("layer-delete", name);
      }
    }
  );
}

function reorderLayer(from, to) {
  if (from === to || from < 0 || to < 0 || from >= state.layers.length || to >= state.layers.length) return;
  const name = displayLayerName(state.layers[from].id);
  const studioFrom = studioLayerIndex(from);
  const studioTo = studioLayerIndex(to);
  runHistory(
    new ReorderLayerCommand(layerHost, { from, to, description: `Reorder ${name}` }),
    () => {
      afterLayerChange();
      if (state.studio && studioFrom != null && studioTo != null && studioFrom !== studioTo) {
        queueLiveLayerOp({ kind: "move", studioFrom, studioTo, name });
      } else {
        setStatus(`Moved ${name} to index ${to}.`);
      }
    }
  );
}

export function renderLayers() {
  updateLayerOfflineBanner();
  const wrap = $("layers");
  wrap.replaceChildren();
  state.layers.forEach((layer, i) => {
    const tab = document.createElement("div");
    tab.className = `layer-tab${i === state.layer ? " active" : ""}`;
    tab.dataset.index = String(i);
    if (state.layerRename === i) {
      const inp = document.createElement("input");
      inp.className = "layer-rename";
      inp.value = displayLayerName(layer.id);
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          renameLayer(i, inp.value);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          state.layerRename = null;
          renderLayers();
        }
      });
      inp.addEventListener("blur", () => {
        if (state.layerRename === i) renameLayer(i, inp.value);
      });
      tab.appendChild(inp);
      wrap.appendChild(tab);
      queueMicrotask(() => {
        inp.focus();
        inp.select();
      });
      return;
    }
    const name = document.createElement("span");
    name.className = "layer-name";
    name.textContent = displayLayerName(layer.id);
    const idx = document.createElement("span");
    idx.className = "layer-idx";
    idx.textContent = String(i);
    tab.append(name, idx);
    if (state.studio && !layerOnDevice(i)) {
      const off = document.createElement("span");
      off.className = "layer-off-board";
      off.title = "Not in this firmware. Download the keymap and flash to add it.";
      off.textContent = "not on board";
      tab.appendChild(off);
    }
    if (i === state.layer) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "layer-more";
      more.textContent = "⋯";
      more.setAttribute("aria-label", "Layer menu");
      more.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.layerMenu = state.layerMenu === i ? null : i;
        renderLayers();
      });
      tab.appendChild(more);
    }
    tab.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      state.layerRename = i;
      renderLayers();
    });
    tab.addEventListener("pointerdown", (ev) => startLayerDrag(ev, i));
    wrap.appendChild(tab);
    if (state.layerMenu === i) {
      const menu = document.createElement("div");
      menu.className = "layer-menu";
      menu.addEventListener("click", (ev) => ev.stopPropagation());
      const mk = (label, fn) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          state.layerMenu = null;
          fn();
        });
        return b;
      };
      menu.append(
        mk("Rename", () => {
          state.layerRename = i;
          renderLayers();
        }),
        mk("Duplicate", () => duplicateLayer(i)),
        mk("Delete", () => deleteLayer(i))
      );
      tab.appendChild(menu);
    }
  });
  const add = document.createElement("button");
  add.type = "button";
  add.className = "layer-add";
  add.textContent = "+";
  add.title = "New layer (⌘⇧N)";
  add.addEventListener("click", () => createLayer(state.layers.length - 1));
  wrap.appendChild(add);
}

function startLayerDrag(ev, index) {
  if (ev.target.closest(".layer-more, .layer-menu, .layer-rename")) return;
  if (ev.button != null && ev.button !== 0) return;
  ev.preventDefault();
  const startX = ev.clientX;
  const startY = ev.clientY;
  let dragging = false;
  const onMove = (e) => {
    if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) < 6) return;
    dragging = true;
    document.querySelectorAll(".layer-tab").forEach((el) => {
      const i = Number(el.dataset.index);
      el.classList.toggle("dragging", i === index);
    });
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".layer-tab");
    document.querySelectorAll(".layer-tab").forEach((el) => el.classList.remove("drop-before", "drop-after"));
    if (over && over.dataset.index != null && Number(over.dataset.index) !== index) {
      const rect = over.getBoundingClientRect();
      over.classList.add(e.clientX < rect.left + rect.width / 2 ? "drop-before" : "drop-after");
    }
  };
  const onUp = (e) => {
    window.removeEventListener("pointermove", onMove);
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".layer-tab");
    document.querySelectorAll(".layer-tab").forEach((el) => el.classList.remove("dragging", "drop-before", "drop-after"));
    if (dragging && over?.dataset.index != null) {
      let to = Number(over.dataset.index);
      const rect = over.getBoundingClientRect();
      if (e.clientX >= rect.left + rect.width / 2 && to < index) to += 1;
      if (e.clientX < rect.left + rect.width / 2 && to > index) to -= 1;
      if (to !== index) reorderLayer(index, to);
      else selectLayer(index);
    } else if (!dragging) {
      selectLayer(index);
    }
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp, { once: true });
}

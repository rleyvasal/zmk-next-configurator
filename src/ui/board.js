import {
  bindingHoldHint,
  bindingLabel,
  comboActiveOnLayer,
  findMacroKeySeats,
  formatKeyLabel,
  prettyMacroToken,
} from "../keymap/keymap.js";
import { layoutBounds } from "../layouts/layout.js";
import {
  bindingsMatchForOverlay,
  bindingTextFromAction,
  runtimeComboActiveOnLayer,
  stockPositionsToSelectedIndexes,
  stockToSelectedIndex,
} from "../connection/runtime-draft.js";
import { comboHighlightIndexes, isLiveRuntimeCombo } from "../connection/runtime-display.js";
import { clickKeyAction, cloneBinding, dropLabel, planDrop } from "../core/drag.js";
import { $, state } from "./state.js";
import {
  currentActivators,
  currentBindings,
  currentProtection,
  handlePendingLayerActivationClick,
  selectOnly,
} from "./layers.js";
import { prettyBindingLabel, renderInspect } from "./inspect.js";
import { applyToSelected, bindingTint } from "./palette-panel.js";
import { emptyBinding } from "./settings-panel.js";
import { applyBindingSets } from "./edits.js";
import { toggleBuilderTrigger } from "./combinations.js";
import { toggleComboKey, updateComboDialogView } from "./combo-dialog.js";
import { draftIsHomeRow, isOppositeTrigger, toggleBehaviorKey } from "./behaviors.js";
import { placeMacroOnKey } from "./macros.js";
import {
  compiledFileBinding,
  displayBindingText,
  fillEditorHolesFromKeymapFile,
  studioLayerIndex,
} from "./device-sync.js";
import { keyHasRuntimeIssue, runtimeEncodeOpts } from "./runtime-apply.js";
import { handleRuntimeEditorKey } from "./runtime-editor.js";
import { updateLayoutUi } from "./files.js";

const DRAG_CLEAR_PX = 16;

/**
 * Position -> letter(s) of the combo(s) it's a trigger for, so keys that
 * pair together on the board can share a badge. Scoped to combos only —
 * hold-taps, macros, and other behaviors are single-key, so there's no
 * pairing for a badge to show. A key can belong to more than one active
 * combo at once, hence an array of letters per position.
 */
function comboBadgeLettersByPosition() {
  const map = new Map();
  let next = 0;
  const nextLetter = () => {
    let n = ++next;
    let s = "";
    while (n > 0) {
      n--;
      s = String.fromCharCode(65 + (n % 26)) + s;
      n = Math.floor(n / 26);
    }
    return s;
  };
  const addPositions = (positions, letter) => {
    for (const pos of positions) {
      if (!map.has(pos)) map.set(pos, []);
      map.get(pos).push(letter);
    }
  };
  const used = new Set();
  for (const c of state.combos) {
    if (c.deleted || !comboActiveOnLayer(c, state.layer)) continue;
    const key = (c.positions || []).slice().sort((a, b) => a - b).join(",");
    addPositions(c.positions, nextLetter());
    if (key) used.add(key);
  }
  for (const c of state.runtime?.draft?.combos || []) {
    if (!isLiveRuntimeCombo(c) || !runtimeComboActiveOnLayer(c, state.layer)) continue;
    const selected = stockPositionsToSelectedIndexes(state.runtime.capabilities, c.keyPositions);
    const key = selected.slice().sort((a, b) => a - b).join(",");
    if (key && used.has(key)) continue;
    addPositions(selected, nextLetter());
    if (key) used.add(key);
  }
  return map;
}

// Positions on the current layer where the *device's own saved snapshot* has
// a keymap_overrides entry - a plain per-key diff, not combos/macros (those
// have their own distinct markers: the badge above, and none yet for runtime
// objects). Deliberately reads the override straight from
// `state.runtime.snapshot` and decodes its own text via
// `bindingTextFromAction` (mirroring `paintRuntimeOverlayOnEditor`), instead
// of comparing against `currentBindings()` - the editor can be showing a
// file/GitHub source unrelated to the device's actual firmware while still
// connected, and comparing against *that* produced false positives (and,
// gating the whole thing on `state.source === "keyboard"` to avoid those,
// false *negatives*: real device overrides stayed invisible while viewing
// any other source, even though the banner up top was already reporting
// them). This version only asks "does the connected device have an override
// here", which doesn't depend on what's currently being viewed at all.
export function overriddenPositionsOnCurrentLayer() {
  const map = new Map();
  const overrides = state.runtime?.snapshot?.keymapOverrides;
  if (!state.studio || !overrides?.length) return map;
  const studioIdx = studioLayerIndex(state.layer);
  const studioLayer = studioIdx == null ? null : state.studio.layers?.[studioIdx];
  const firmware = studioLayer ? state.stockBindingTexts?.get(studioLayer.id) : null;
  if (!studioLayer) return map;
  const caps = state.runtime.capabilities;
  const opts = runtimeEncodeOpts();
  for (const override of overrides) {
    if (override.layerId !== studioLayer.id) continue;
    const selected = stockToSelectedIndex(caps, override.keyPosition);
    if (selected < 0) continue;
    const firmwareText =
      firmware?.[selected] || compiledFileBinding(state.layers[state.layer]?.id, selected, state.layer) || "(compiled binding unavailable)";
    const liveText = bindingTextFromAction(override.action, opts) || "(runtime action unavailable)";
    // Presence in keymap_overrides is the source of truth for the marker.
    // Baseline decoding is only explanatory text for the inspector.
    map.set(selected, { firmwareText, liveText });
  }
  return map;
}

// Snapshot of every layer's binding text at the moment it was last loaded
// (file, GitHub, or keyboard) - the reference point for "have I locally
// edited this key this session", independent of Running Config entirely.
// Deliberately a real snapshot rather than deriving from state.history:
// history.undoStack would miss edits made through the inspect panel's form
// fields, which pass noUndo:true specifically to avoid one undo entry per
// keystroke - this needs to catch every edit path uniformly.
export function captureLoadedBindingsSnapshot() {
  const map = new Map();
  for (const layer of state.layers) {
    map.set(layer.id, layer.bindings.map((b) => b.text));
  }
  state.loadedBindings = map;
}

// Positions on the current layer whose text no longer matches what was
// loaded at the start of this session - catches any edit path (drag,
// palette, inspect form, clear, swap, copy), unlike overriddenPositionsOnCurrentLayer
// above which is specifically about the *device's* saved override set.
// A key can be flagged by neither, either, or both of these independently:
// a pre-existing device override you haven't touched this session shows
// only the override dot; a fresh local edit not yet saved anywhere shows
// only this one; editing an already-overridden key shows both.
export function locallyEditedPositionsOnCurrentLayer() {
  const map = new Map();
  const layer = state.layers[state.layer];
  if (!layer) return map;
  const loaded = state.loadedBindings.get(layer.id);
  if (!loaded) return map;
  const bindings = currentBindings();
  loaded.forEach((loadedText, idx) => {
    const currentText = bindings[idx]?.text ?? "&trans";
    if (!bindingsMatchForOverlay(currentText, loadedText)) {
      map.set(idx, { loadedText, currentText });
    }
  });
  return map;
}

export function currentComboHighlightIndexes() {
  return comboHighlightIndexes({
    combos: state.combos,
    runtimeCombos: state.runtime?.draft?.combos,
    layerIndex: state.layer,
    stockToSelected: (positions) =>
      stockPositionsToSelectedIndexes(state.runtime?.capabilities, positions),
  });
}

function currentMacroSeats() {
  if (!state.macroDraft) return new Map();
  return new Map(findMacroKeySeats(state.macroDraft.steps, state.layers).map((h) => [h.index, h]));
}

export function renderKeyboard() {
  updateLayoutUi();
  fillEditorHolesFromKeymapFile();
  const svg = $("keyboard");
  const keys = state.keys;
  const bindings = currentBindings();
  const activators = new Set(currentActivators().map((a) => a.index));
  const macroSeats = currentMacroSeats();
  if (keys.length === 0) {
    svg.replaceChildren();
    return;
  }
  const box = layoutBounds(keys);
  svg.setAttribute("viewBox", `${box.minX} ${box.minY} ${box.width} ${box.height}`);
  svg.replaceChildren();
  const comboBadges = comboBadgeLettersByPosition();
  const comboTints = currentComboHighlightIndexes();
  const overrides = overriddenPositionsOnCurrentLayer();
  const edits = locallyEditedPositionsOnCurrentLayer();

  keys.forEach((k, i) => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const cx = k.x + k.w / 2;
    const cy = k.y + k.h / 2;
    if (k.r) g.setAttribute("transform", `rotate(${k.r} ${k.rx || cx} ${k.ry || cy})`);

    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", k.x);
    rect.setAttribute("y", k.y);
    rect.setAttribute("width", k.w);
    rect.setAttribute("height", k.h);
    rect.setAttribute("rx", "14");
    rect.setAttribute("ry", "14");
    rect.setAttribute("class", "key-hit");
    if (!state.behaviorDraft && state.selected.has(i)) rect.classList.add("selected");
    if (state.comboDraft?.positions.includes(i)) rect.classList.add("combo-member");
    if (state.combinationDraft?.triggers.some((t) => t.index === i)) rect.classList.add("combo-member");
    if (state.runtimeEditor?.type === "combo" && state.runtimeEditor.triggers.includes(i)) {
      rect.classList.add("combo-member");
    }
    if (keyHasRuntimeIssue(i)) rect.classList.add("runtime-error");
    if (state.behaviorDraft?.triggerPositions.includes(i) && isOppositeTrigger(state.behaviorDraft, i)) {
      rect.classList.add("trigger-member");
    }
    if (state.behaviorDraft?.assignments.some((a) => a.layer === state.layer && a.index === i && !a.removed)) {
      rect.classList.add("hrm-member");
      if (draftIsHomeRow()) rect.classList.add("kind-homerow");
    }
    const seat = macroSeats.get(i);
    if (seat) rect.classList.add("macro-ref");
    const tint = bindingTint(displayBindingText(bindings[i], i), i, comboTints);
    if (tint && !state.comboDraft && !state.behaviorDraft && !state.macroDraft) rect.classList.add(tint);
    if (activators.has(i)) rect.classList.add("activator");
    if (currentProtection(i) && !state.comboDraft && !state.behaviorDraft && !state.macroDraft) {
      rect.classList.add("protected");
    }
    rect.dataset.index = String(i);

    const formatted = formatKeyLabel(prettyBindingLabel(displayBindingText(bindings[i], i)));
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("class", "key-label");
    label.setAttribute("text-anchor", "middle");
    label.style.fontSize = `${formatted.font}px`;
    const lineH = formatted.font + 2;
    const startY = cy - ((formatted.lines.length - 1) * lineH) / 2 + 2;
    formatted.lines.forEach((line, li) => {
      const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
      tspan.setAttribute("x", cx);
      tspan.setAttribute("y", startY + li * lineH);
      tspan.textContent = line;
      label.appendChild(tspan);
    });

    const seatLabel = seat ? prettyMacroToken(seat.token) : "";
    const hold = seatLabel
      ? ""
      : bindingHoldHint(displayBindingText(bindings[i], i)) || (activators.has(i) ? "HOLD" : "");
    if (seatLabel || hold) {
      const ht = document.createElementNS("http://www.w3.org/2000/svg", "text");
      ht.setAttribute("x", cx);
      ht.setAttribute("y", k.y + 20);
      ht.setAttribute("class", seatLabel ? "key-macro-ref" : "key-hold");
      const text = seatLabel || hold;
      ht.textContent = text.length > 4 ? text.slice(0, 4) : text;
      g.append(rect, ht, label);
    } else {
      g.append(rect, label);
    }

    const idx = document.createElementNS("http://www.w3.org/2000/svg", "text");
    idx.setAttribute("x", k.x + 10);
    idx.setAttribute("y", k.y + k.h - 10);
    idx.setAttribute("class", "key-idx");
    idx.textContent = String(i);
    g.append(idx);

    const badgeLetters = comboBadges.get(i);
    if (badgeLetters?.length && !state.comboDraft && !state.behaviorDraft && !state.macroDraft) {
      const wide = badgeLetters.length > 1;
      const badgeR = wide ? 17.5 : 14;
      const badgeCx = k.x + k.w - badgeR - 3;
      const badgeCy = k.y + badgeR + 3;
      const badge = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      badge.setAttribute("class", "combo-pair-badge");
      badge.setAttribute("cx", badgeCx);
      badge.setAttribute("cy", badgeCy);
      badge.setAttribute("r", String(badgeR));
      const badgeLabel = document.createElementNS("http://www.w3.org/2000/svg", "text");
      badgeLabel.setAttribute("class", "combo-pair-badge-label");
      badgeLabel.setAttribute("x", badgeCx);
      badgeLabel.setAttribute("y", badgeCy);
      if (wide) badgeLabel.style.fontSize = "12px";
      badgeLabel.textContent = badgeLetters.join(",");
      g.append(badge, badgeLabel);
    }

    if (overrides.has(i) && !state.comboDraft && !state.behaviorDraft && !state.macroDraft) {
      const dotR = 5.5;
      const dotCx = k.x + dotR + 3;
      const dotCy = k.y + dotR + 3;
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("class", "override-dot");
      dot.setAttribute("cx", dotCx);
      dot.setAttribute("cy", dotCy);
      dot.setAttribute("r", String(dotR));
      g.append(dot);
    }

    if (edits.has(i) && !overrides.has(i) && !state.comboDraft && !state.behaviorDraft && !state.macroDraft) {
      const dotR = 5.5;
      const dotCx = k.x + k.w - dotR - 3;
      const dotCy = k.y + k.h - dotR - 3;
      const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      ring.setAttribute("class", "edit-dot-ring");
      ring.setAttribute("cx", dotCx);
      ring.setAttribute("cy", dotCy);
      ring.setAttribute("r", String(dotR + 2));
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("class", "edit-dot");
      dot.setAttribute("cx", dotCx);
      dot.setAttribute("cy", dotCy);
      dot.setAttribute("r", String(dotR));
      g.append(ring, dot);
    }

    g.dataset.index = String(i);
    rect.addEventListener("pointerdown", (ev) => startKeyDrag(ev, i));
    svg.appendChild(g);
  });
  svg.classList.toggle(
    "picking",
    !!(state.comboDraft || state.behaviorDraft || state.macroDraft || state.runtimeEditor || state.pendingLayerActivation)
  );
}

export function keyIndexFromPoint(clientX, clientY) {
  const stack = document.elementsFromPoint?.(clientX, clientY) || [document.elementFromPoint(clientX, clientY)];
  for (const el of stack) {
    if (!el) continue;
    if (el.classList?.contains("ghost")) continue;
    if (el.dataset?.index != null && (el.classList?.contains("key-hit") || el.tagName === "g")) {
      return Number(el.dataset.index);
    }
    const hit = el.closest?.(".key-hit, g[data-index]");
    if (hit?.dataset?.index != null) return Number(hit.dataset.index);
  }
  return null;
}

function startKeyDrag(ev, index) {
  ev.preventDefault();
  if (state.pendingLayerActivation) {
    handlePendingLayerActivationClick(index);
    return;
  }
  if (state.runtimeEditor) {
    handleRuntimeEditorKey(index);
    return;
  }
  if (state.combinationDraft) {
    toggleBuilderTrigger(index);
    return;
  }
  if (state.comboDraft) {
    toggleComboKey(index);
    return;
  }
  if (state.macroDraft) {
    placeMacroOnKey(index);
    return;
  }
  if (state.behaviorDraft) {
    toggleBehaviorKey(index);
    return;
  }
  ev.currentTarget.setPointerCapture(ev.pointerId);
  const cap = ev.currentTarget;
  const wasSelected = state.selected.has(index);
  const multiSelected = state.selected.size > 1;
  if (ev.shiftKey) {
    if (wasSelected) state.selected.delete(index);
    else state.selected.add(index);
  } else if (!wasSelected) {
    selectOnly(index);
  } else {
    renderKeyboard();
    renderInspect();
  }
  const text = currentBindings()[index]?.text ?? "";
  state.drag = {
    kind: "key",
    from: index,
    binding: cloneBinding(text),
    label: bindingLabel(text),
    x: ev.clientX,
    y: ev.clientY,
    cap,
    moved: false,
    wasSelected,
    multiSelected,
    ghost: null,
  };
  armDrag();
}

function makeGhost(label, ev) {
  const g = document.createElement("div");
  g.className = "ghost";
  g.dataset.zmkGhost = "1";
  g.textContent = label;
  g.style.left = `${ev.clientX + 8}px`;
  g.style.top = `${ev.clientY + 8}px`;
  document.body.appendChild(g);
  return g;
}

export function armDrag() {
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", onDragUp);
  window.addEventListener("pointercancel", onDragCancel);
}

export function clearDragGhosts() {
  document.querySelectorAll(".ghost[data-zmk-ghost], body > .ghost").forEach((el) => el.remove());
}

function clearDropTargets() {
  document.querySelectorAll(".key-hit.drop-target, .key-hit.will-clear, .key-hit.drag-source").forEach((rect) => {
    rect.classList.remove("drop-target", "will-clear", "drag-source");
  });
}

export function clearTransientUi(ev) {
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", onDragUp);
  window.removeEventListener("pointercancel", onDragCancel);
  document.body.classList.remove("assigning");
  const drag = state.drag;
  state.drag = null;
  if (drag?.cap?.releasePointerCapture && ev?.pointerId != null) {
    try {
      if (drag.cap.hasPointerCapture?.(ev.pointerId)) drag.cap.releasePointerCapture(ev.pointerId);
    } catch {
      /* already released */
    }
  }
  clearDragGhosts();
  clearDropTargets();
  return drag;
}

function dragDistance(ev, drag) {
  const dx = ev.clientX - drag.x;
  const dy = ev.clientY - drag.y;
  return Math.hypot(dx, dy);
}

function dropModifiers(ev) {
  return { ctrl: !!ev.ctrlKey, meta: !!ev.metaKey, alt: !!ev.altKey };
}

function previewDrop(ev, drag) {
  const over = keyIndexFromPoint(ev.clientX, ev.clientY);
  if (drag.kind === "palette") {
    if (over == null) return null;
    return {
      kind: "assign",
      to: over,
      sets: [{ index: over, text: cloneBinding(drag.binding) }],
    };
  }
  return planDrop({
    from: drag.from,
    to: over,
    binding: drag.binding,
    targetBinding: over == null ? "" : currentBindings()[over]?.text,
    modifiers: dropModifiers(ev),
    empty: emptyBinding(),
    clearPx: DRAG_CLEAR_PX,
    distance: dragDistance(ev, drag),
  });
}

function onDragMove(ev) {
  if (!state.drag) return;
  const drag = state.drag;
  if (!drag.moved && dragDistance(ev, drag) >= 6) {
    drag.moved = true;
    if (drag.kind === "palette") document.body.classList.add("assigning");
  }
  if (drag.moved && !drag.ghost) drag.ghost = makeGhost(drag.label, ev);
  if (!drag.ghost) return;
  drag.ghost.style.left = `${ev.clientX + 8}px`;
  drag.ghost.style.top = `${ev.clientY + 8}px`;
  const over = keyIndexFromPoint(ev.clientX, ev.clientY);
  const plan = previewDrop(ev, drag);
  const kind = plan?.kind || (drag.kind === "palette" ? "assign" : "idle");
  drag.ghost.className = `ghost ${kind}`;
  drag.ghost.dataset.zmkGhost = "1";
  if (kind === "clear") drag.ghost.textContent = "clear";
  else if (kind === "copy") drag.ghost.textContent = `copy ${drag.label}`;
  else if (kind === "swap") drag.ghost.textContent = `swap ${drag.label}`;
  else if (kind === "move") drag.ghost.textContent = `move ${drag.label}`;
  else if (kind === "assign") drag.ghost.textContent = `assign ${drag.label}`;
  else drag.ghost.textContent = drag.label;
  for (const rect of document.querySelectorAll(".key-hit")) {
    const idx = Number(rect.dataset.index);
    rect.classList.toggle("drop-target", over != null && idx === over && kind !== "idle");
    rect.classList.toggle("will-clear", (kind === "move" || kind === "clear") && idx === drag.from);
    rect.classList.toggle("drag-source", drag.from != null && idx === drag.from);
  }
}

function onDragCancel(ev) {
  clearTransientUi(ev);
}

function onDragUp(ev) {
  const drag = clearTransientUi(ev);
  if (!drag) return;
  if (drag.kind === "palette" && !drag.moved) {
    applyToSelected(drag.binding);
    return;
  }
  if (drag.kind === "palette") state.suppressPaletteClick = true;
  const over = keyIndexFromPoint(ev.clientX, ev.clientY);
  if (drag.kind === "palette" && state.comboDraft && !state.comboDraft.source?.guarded && over == null) {
    $("combo-binding").value = drag.binding;
    updateComboDialogView();
    return;
  }
  const plan = previewDrop(ev, drag);
  if (!plan) {
    const action =
      drag.kind === "key"
        ? clickKeyAction({
            wasSelected: drag.wasSelected,
            multiSelected: drag.multiSelected,
            moved: drag.moved,
            shift: ev.shiftKey,
            over,
            from: drag.from,
          })
        : over != null
          ? "select"
          : "keep";
    if (action === "clear") selectOnly(null);
    else if (action === "isolate") selectOnly(drag.from);
    else if (action === "select" && over != null) selectOnly(over);
    return;
  }
  const ok = applyBindingSets(plan.sets, dropLabel(plan.kind, drag.from, over, drag.binding));
  if (ok && over != null) selectOnly(over);
  else if (ok && plan.kind === "clear") selectOnly(drag.from);
}

import { renderBtHelper } from "./bluetooth.js";
import { displayLayerName, layerToken } from "../keymap/keymap.js";
import { findRuntimeObject, parseRuntimeObjectId } from "../connection/runtime-draft.js";
import { CATEGORIES, PALETTE } from "./palette.js";
import { modifiersForOs } from "../core/settings.js";
import { classifyBinding, isHomeRowBinding, isLayerHoldBinding, parseBinding } from "../behaviors/inspect.js";
import { $, state } from "./state.js";
import { setStatus } from "./chrome.js";
import { fillInspectKey, inspectContext } from "./inspect.js";
import { armDrag, currentComboHighlightIndexes } from "./board.js";
import { applyBindingSets } from "./edits.js";
import { addBuilderOutput } from "./combinations.js";
import { updateComboDialogView } from "./combo-dialog.js";
import { fillMacroStepFromPalette } from "./macros.js";
import { fillRuntimeEditorFromPalette } from "./runtime-editor.js";

export function bindingTint(text, index, comboTints) {
  const model = parseBinding(text);
  const ctx = inspectContext();
  const kind = classifyBinding(model, ctx);
  if (kind === "macro") return "kind-macro";
  if (kind === "runtime") {
    const object = findRuntimeObject(state.runtime?.draft, parseRuntimeObjectId(text));
    if (object?.type === "macro") return "kind-macro";
    if (object?.type === "holdTap") return "kind-holdtap";
    if (object?.type === "modMorph" || object?.type === "tapDance") return "kind-other";
  }
  if (isLayerHoldBinding(model) || kind === "layer" || kind === "layer-tap") return "kind-layerhold";
  if (kind === "hold-tap" || isHomeRowBinding(model, ctx)) return "kind-holdtap";
  const custom = (state.behaviors || []).find((b) => !b.deleted && b.id === model.behavior);
  if (custom) return custom.kind === "hold-tap" ? "kind-holdtap" : "kind-other";
  if (index >= 0 && (comboTints || currentComboHighlightIndexes()).has(index)) {
    return "kind-combo";
  }
  return "";
}

// Key categories as a row of tabs (was a drop-down): one click to switch.
export function fillCategorySelect() {
  const row = $("category");
  row.replaceChildren();
  for (const cat of CATEGORIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cat-tab";
    btn.dataset.cat = cat.id;
    btn.setAttribute("role", "tab");
    btn.textContent = cat.label;
    row.appendChild(btn);
  }
  markCategory();
}

export function markCategory() {
  for (const btn of $("category").querySelectorAll("[data-cat]")) {
    const on = btn.dataset.cat === state.category;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  }
}

export function renderPalette() {
  const q = $("search").value.trim().toLowerCase();
  const cat = CATEGORIES.find((c) => c.id === state.category) ?? CATEGORIES[0];
  const extra =
    cat.id === "behaviors"
      ? [
          ...state.behaviors
            .filter((b) => !b.deleted && b.kind !== "other")
            .map((b) => ({
              label: b.id,
              binding: b.kind === "hold-tap" ? `&${b.id} LGUI A` : `&${b.id}`,
              category: "behaviors",
              description:
                b.kind === "hold-tap"
                  ? `Hold-tap ${b.id} (${b.flavor}, ${b.tappingTerm}ms)`
                  : `${b.kind} ${b.id}`,
            })),
          ...state.macros
            .filter((m) => !m.deleted)
            .map((m) => ({
              label: m.id,
              binding: `&${m.id}`,
              category: "behaviors",
              description: `Macro ${m.id}`,
            })),
        ]
      : cat.id === "layers"
        ? [
            { label: "▽", binding: "&trans", category: "layers", description: "Transparent / empty" },
            { label: "∅", binding: "&none", category: "layers", description: "None (no-op)" },
            ...state.layers.flatMap((l) => {
              const tok = layerToken(l.id);
              const name = displayLayerName(l.id);
              return [
                { label: `mo ${name}`, binding: `&mo ${tok}`, category: "layers", description: `Hold for ${name}` },
                { label: `lt ${name}`, binding: `&lt ${tok} SPACE`, category: "layers", description: `Layer-tap ${name}` },
                { label: `sl ${name}`, binding: `&sl ${tok}`, category: "layers", description: `Sticky layer ${name}` },
                { label: `to ${name}`, binding: `&to ${tok}`, category: "layers", description: `Switch to ${name}` },
              ];
            }),
          ]
        : [];
  const stock =
    cat.id === "layers" ? [] : cat.id === "modifiers" ? modifiersForOs(state.settings.os) : PALETTE;
  const items = [...stock, ...extra].filter((it) => {
    if (it.category !== cat.id) return false;
    if (!q) return true;
    return (
      it.label.toLowerCase().includes(q) ||
      it.binding.toLowerCase().includes(q) ||
      (it.description || "").toLowerCase().includes(q)
    );
  });
  const wrap = $("palette");
  wrap.dataset.cols = String(cat.cols);
  wrap.replaceChildren();
  for (const item of items) {
    const sw = document.createElement("div");
    const tint = bindingTint(item.binding, -1);
    sw.className = tint ? `swatch ${tint}` : "swatch";
    sw.textContent = item.label;
    sw.title = item.description ? `${item.description} — ${item.binding}` : item.binding;
    sw.dataset.binding = item.binding;
    sw.setAttribute("role", "button");
    if (paletteIsClickToAdd()) {
      sw.addEventListener("pointerup", (ev) => {
        if (ev.button != null && ev.button !== 0) return;
        ev.preventDefault();
        applyToSelected(item.binding);
      });
    } else {
      sw.addEventListener("pointerdown", (ev) => startPaletteDrag(ev, item));
      sw.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (state.suppressPaletteClick) {
          state.suppressPaletteClick = false;
          return;
        }
        applyToSelected(item.binding);
      });
    }
    wrap.appendChild(sw);
  }
  renderBtHelper();
}

export function paletteIsClickToAdd() {
  return !!(state.combinationDraft || state.comboDraft || state.macroDraft || state.runtimeEditor);
}

function startPaletteDrag(ev, item) {
  if (paletteIsClickToAdd()) return;
  ev.preventDefault();
  ev.currentTarget.setPointerCapture(ev.pointerId);
  state.drag = {
    kind: "palette",
    binding: item.binding,
    label: item.label,
    x: ev.clientX,
    y: ev.clientY,
    cap: ev.currentTarget,
    moved: false,
    ghost: null,
  };
  armDrag();
}

export function applyToSelected(text) {
  if (state.runtimeEditor) {
    fillRuntimeEditorFromPalette(text);
    return;
  }
  if (state.combinationDraft) {
    addBuilderOutput(text);
    return;
  }
  if (state.macroDraft) {
    fillMacroStepFromPalette(text);
    return;
  }
  const focus = document.activeElement;
  if (focus?.dataset?.inspect === "key" && $("inspect")?.contains(focus)) {
    if (fillInspectKey(text)) return;
  }
  if (state.comboDraft && !state.comboDraft.source?.guarded) {
    $("combo-binding").value = text;
    updateComboDialogView();
    return;
  }
  if (state.selected.size === 0) {
    setStatus("Select a key first, or drag the binding onto one.");
    return;
  }
  applyBindingSets(
    [...state.selected].map((i) => ({ index: i, text })),
    state.selected.size === 1 ? `P${[...state.selected][0]} → ${text}` : `Assign ${text}`
  );
}

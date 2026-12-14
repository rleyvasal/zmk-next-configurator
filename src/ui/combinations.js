import {
  bindingLabel,
  comboActiveOnLayer,
  comboTitle,
  displayLayerName,
  findMacroKeySeats,
  layerToken,
} from "../keymap/keymap.js";
import {
  appendOutputKey,
  asBinding,
  classifyCombination,
  combinationSummary,
  defaultModeForBinding,
  describeHoldConflict,
  formatBuilderDefinition,
  holdChoiceFromBinding,
  isBrokenComboBinding,
  keymapStepsFromRuntimeSteps,
  macroStepsFromKeys,
  modifierFromBinding,
  outputKeysFromSteps,
  suggestedName,
  uniqueSlug,
} from "../core/combine.js";
import {
  bindingTextFromAction,
  capabilitySupportsComboSuppression,
  comboLayersFromMask,
  findRuntimeObject,
  nextRuntimeComboId,
  runtimeComboActiveOnLayer,
  stockPositionsToSelectedIndexes,
  upsertRuntimeCombo,
} from "../connection/runtime-draft.js";
import { isHomeRowBehavior } from "../behaviors/inspect.js";
import { comboDeleteLivePlan, extraRuntimeCombinationItems } from "../connection/runtime-display.js";
import { comboLinkedMacroId, importKeymapRuntimeObjects } from "../connection/runtime-import.js";
import { $, state } from "./state.js";
import { kindLabel, macroSummary } from "./kinds.js";
import { setDirty, setStatus } from "./chrome.js";
import { currentBindings, selectLayer, selectOnly } from "./layers.js";
import { inspectContext, setEditingMode } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { holdMods } from "./settings-panel.js";
import { commitRuntimeDraftLive, isUnsafeLiveComboBinding } from "./live.js";
import { assignBinding } from "./edits.js";
import { closeComboDialog, deleteCombo } from "./combo-dialog.js";
import { getLayerPicker, setLayerPicker } from "./layer-picker.js";
import {
  applyBehaviorAssignments,
  closeBehaviorEditor,
  collectAssignments,
  deleteBehavior,
  keyHand,
  openBehaviorEditor,
  parseHoldTapBinding,
  tapGuess,
  visibleOnCurrentLayer,
} from "./behaviors.js";
import { closeMacroEditor, deleteMacro } from "./macros.js";
import {
  clearFlashNotice,
  displayBindingText,
  isFlashRequiredReason,
  showFlashNeeded,
  studioEncodeLayers,
} from "./device-sync.js";
import {
  itemHasRuntimeIssue,
  renderRuntimeChrome,
  runtimeCombinationEntries,
  runtimeEncodeOpts,
} from "./runtime-apply.js";
import { closeRuntimeEditor, deleteRuntimeEditorItem, openRuntimeEditor } from "./runtime-editor.js";

export function comboKeyCaption(index) {
  return bindingLabel(displayBindingText(currentBindings()[index], index)) || `P${index}`;
}

function comboChipLabel(combo) {
  return combo.positions.map(comboKeyCaption).join(" + ");
}

function holdTapAssigns(behavior) {
  return collectAssignments(behavior.id, "hold-tap").filter((a) => !a.removed && a.layer === state.layer);
}

// Tap or hold: the keys it sits on ("A · R · S · T") → what they do when held.
function holdTapKeysTitle(behavior) {
  const assigns = holdTapAssigns(behavior);
  if (!assigns.length) return behavior.label || behavior.id;
  return assigns
    .map((a) => (a.tap && (bindingLabel(`&kp ${a.tap}`) || a.tap)) || comboKeyCaption(a.index) || `P${a.index}`)
    .join(" · ");
}

function holdTapHoldsDetail(behavior) {
  const assigns = holdTapAssigns(behavior);
  if (!assigns.length) return "not on this layer";
  const holds = assigns.map((a) => bindingLabel(`&kp ${a.hold}`) || a.hold).filter(Boolean);
  return holds.length ? `${holds.join(" · ")} when held` : "hold";
}

export function renderCombos() {
  renderCombinations();
}

function combinationFilterMatch(item, filter) {
  if (!filter || filter === "all") return true;
  if (filter === "hold-tap") return item.type === "hold-tap" || item.type === "holdTap";
  return item.type === filter;
}

function keymapCombinationEntries() {
  const draft = state.combinationDraft;
  const draftId = draft?.source?.item?.id;
  const items = [];
  for (const m of state.macros.filter((x) => !x.deleted && visibleOnCurrentLayer(x.id, draft?.source?.type === "macro" ? draftId : null))) {
    items.push({
      type: "macro",
      id: m.id,
      // What is on the key, then what it plays.
      title: bindingLabel(`&${m.id}`) || m.id,
      detail: macroSummary(m.steps),
      tint: "kind-macro",
      source: m,
    });
  }
  const behDraft =
    draft?.source?.type === "hold-tap" || draft?.source?.type === "behavior" ? draftId : null;
  for (const b of state.behaviors.filter((x) => !x.deleted && visibleOnCurrentLayer(x.id, behDraft))) {
    const hold = b.kind === "hold-tap";
    items.push({
      type: hold ? "hold-tap" : "behavior",
      id: b.id,
      title: hold ? holdTapKeysTitle(b) : b.id,
      detail: hold ? holdTapHoldsDetail(b) : b.kind && b.kind !== "other" ? b.kind : "custom behavior",
      tint: isHomeRowBehavior(b, inspectContext()) ? "kind-homerow" : hold ? "kind-holdtap" : "kind-other",
      source: b,
    });
  }
  for (const c of state.combos.filter((x) => !x.deleted && comboActiveOnLayer(x, state.layer))) {
    items.push({
      type: "combo",
      id: c.id,
      title: comboChipLabel(c),
      detail: bindingLabel(c.binding),
      tint: "kind-combo",
      source: c,
      guarded: c.guarded,
    });
  }
  return items;
}

function combinationEntries() {
  const keymapItems = keymapCombinationEntries();
  const runtimeItems = state.runtime ? runtimeCombinationEntries() : [];
  const extras = extraRuntimeCombinationItems(keymapItems, runtimeItems);
  const items = [...keymapItems, ...extras];
  const filter = state.combinationFilter || "all";
  return items.filter((item) => {
    if (!combinationFilterMatch(item, filter)) return false;
    if (item.runtime && item.type === "combo") {
      return runtimeComboActiveOnLayer(item.source, state.layer);
    }
    if (item.runtime && item.type === "macro") {
      const combos = (state.runtime.draft?.combos || []).filter(
        (combo) => combo.output?.runtimeObjectId === item.source?.id
      );
      if (combos.length && combos.every((combo) => !runtimeComboActiveOnLayer(combo, state.layer))) {
        return false;
      }
    }
    return true;
  });
}

export function renderCombinations() {
  renderRuntimeChrome();
  const wrap = $("combinations");
  if (!wrap) return;
  wrap.replaceChildren();
  const items = combinationEntries();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "combo-meta";
    empty.textContent = "No combinations on this layer. Click + New, then pick trigger keys on the layout and an output from the palette.";
    wrap.appendChild(empty);
    return;
  }
  const draftId = state.combinationDraft?.source?.item?.id;
  for (const item of items) {
    const chip = document.createElement("div");
    chip.className = `combo-chip ${item.tint}${item.guarded ? " guarded" : ""}${draftId === item.id ? " active" : ""}${itemHasRuntimeIssue(item) ? " runtime-error" : ""}`;
    chip.title = `${kindLabel(item.type)}: ${item.title} → ${item.detail}`;
    chip.dataset.kind = item.type;
    chip.innerHTML = `<span class="combo-tab"></span><span class="combo-keys">${item.title}</span><span>→</span><span class="combo-out">${item.detail}</span>`;
    if (!item.guarded) {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "combo-x";
      x.setAttribute("aria-label", `Delete ${item.title}`);
      x.textContent = "×";
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteCombinationItem(item);
      });
      chip.appendChild(x);
    }
    chip.addEventListener("click", () => openCombinationItem(item));
    wrap.appendChild(chip);
  }
}

function runtimeComboForCombinationItem(item) {
  if (!item?.runtime) return null;
  if (item.type === "combo") return item.source || null;
  const objectId = item.source?.id;
  if (!objectId) return null;
  return (state.runtime?.draft?.combos || []).find((combo) => combo.output?.runtimeObjectId === objectId) || null;
}

function runtimeObjectForCombinationItem(item) {
  if (!item?.runtime) return null;
  if (item.type === "macro" || item.type === "holdTap") return item.source || null;
  const objectId = item.source?.output?.runtimeObjectId;
  return objectId ? findRuntimeObject(state.runtime?.draft, objectId) : null;
}

function openRuntimeCombinationInBuilder(item) {
  const combo = runtimeComboForCombinationItem(item);
  const object =
    runtimeObjectForCombinationItem(item) ||
    (combo?.output?.runtimeObjectId ? findRuntimeObject(state.runtime?.draft, combo.output.runtimeObjectId) : null);
  if (!combo && !object) return false;
  if (object && object.type !== "macro") return false;
  const positions = combo
    ? stockPositionsToSelectedIndexes(state.runtime.capabilities, combo.keyPositions)
    : [];
  const steps = keymapStepsFromRuntimeSteps(object?.steps || [], (action) =>
    bindingTextFromAction(action, runtimeEncodeOpts())
  );
  const reversed = outputKeysFromSteps(steps);
  const guessed = suggestedName(
    { outputs: reversed.keys, name: "" },
    { kind: object ? "macro" : "combo", needsCombo: positions.length >= 2 }
  );
  const existingCombo =
    positions.length >= 2
      ? state.combos.find((entry) => !entry.deleted && (entry.positions || []).join(",") === positions.join(","))
      : null;
  if (existingCombo) {
    openCombinationBuilder({ type: "combo", item: existingCombo });
    return true;
  }
  const existingMacro = guessed ? state.macros.find((entry) => !entry.deleted && entry.id === guessed) : null;
  const macroItem = existingMacro
    ? { ...existingMacro, steps }
    : { id: guessed || `mac_rt_${object?.id || 1}`, steps, added: true, deleted: false };
  const comboItem = {
    id: `combo_${macroItem.id}`,
    positions,
    binding: `&${macroItem.id}`,
    timeout: combo?.timeoutMs || state.settings.comboTimeout,
    layers: comboLayersFromMask(combo?.layerMask),
    added: true,
    deleted: false,
  };
  openCombinationBuilder({
    type: object ? "macro" : "combo",
    item: object ? macroItem : comboItem,
    combo: object ? comboItem : null,
  });
  return true;
}

export function deleteCombinationItem(item) {
  if (item.runtime) {
    deleteRuntimeEditorItem(item);
    return;
  }
  if (item.type === "combo") deleteCombo(item.source);
  else if (item.type === "macro") deleteMacro(item.source);
  else deleteBehavior(item.source);
}

function openCombinationItem(item) {
  if (item.runtime && (item.type === "combo" || item.type === "macro")) {
    if (openRuntimeCombinationInBuilder(item)) return;
    openRuntimeEditor(item);
    return;
  }
  if (item.runtime) {
    openRuntimeEditor(item);
    return;
  }
  if (item.type === "combo") {
    openCombinationBuilder({ type: "combo", item: item.source });
    return;
  }
  if (item.type === "macro") {
    openCombinationBuilder({ type: "macro", item: item.source });
    return;
  }
  if (item.type === "hold-tap") {
    openCombinationBuilder({ type: "hold-tap", item: item.source });
    return;
  }
  openBehaviorEditor(item.source);
}

function builderLabel(item) {
  if (!item) return "";
  if (item.index != null) return comboKeyCaption(item.index);
  if (item.holdMod && !item.binding) return bindingLabel(`&kp ${item.holdMod}`);
  return bindingLabel(item.binding || "") || item.label || "";
}

function usedCombinationIds() {
  const used = new Set();
  for (const m of state.macros) if (!m.deleted) used.add(m.id);
  for (const b of state.behaviors) if (!b.deleted) used.add(b.id);
  for (const c of state.combos) if (!c.deleted) used.add(c.id);
  const keep = state.combinationDraft?.source?.item?.id;
  if (keep) used.delete(keep);
  return used;
}

function defaultHoldMod() {
  return holdMods().find(([id]) => id === "LCTRL")?.[0] || holdMods()[0]?.[0] || "LCTRL";
}

export function syncBuilderSteps() {
  const draft = state.combinationDraft;
  if (!draft || draft.stepsDirty) return;
  draft.steps = macroStepsFromKeys(draft.outputs);
  draft.stepIndex = 0;
}

export function closeOtherEditors() {
  if (state.runtimeEditor) closeRuntimeEditor();
  if (state.combinationDraft) closeCombinationBuilder();
  if (state.comboDraft) closeComboDialog();
  if (state.macroDraft) closeMacroEditor();
  if (state.behaviorDraft) closeBehaviorEditor();
}

export function openCombinationBuilder(source = null) {
  closeOtherEditors();
  const item = source?.item || null;
  const isNew = !item;
  const draft = {
    source,
    isNew,
    name: "",
    triggers: [],
    outputs: [],
    steps: [],
    stepsDirty: false,
    stepIndex: 0,
    tappingTerm: state.settings.tappingTerm,
    quickTap: 175,
    priorIdle: 150,
    flavor: "balanced",
    timeout: state.settings.comboTimeout,
    layers: "all",
    advanced: false,
    holdChoice: null,
    hrmMode: "set",
    holdCat: "modifiers",
    setKeys: [],
    replaceOk: false,
    step: "trigger",
  };
  if (source?.type === "combo" && item) {
    draft.name = comboTitle(item);
    draft.triggers = item.positions.map((index) => ({
      index,
      mode: "tap",
      binding: currentBindings()[index]?.text || "",
      tap: tapGuess(index),
    }));
    draft.timeout = item.timeout || state.settings.comboTimeout;
    draft.layers = item.layers || "all";
    const macroId = String(item.binding || "")
      .trim()
      .replace(/^&/, "")
      .split(/\s+/)[0];
    const linked = state.macros.find((m) => !m.deleted && m.id === macroId);
    if (linked) {
      source = { type: "macro", item: linked, combo: item };
      draft.source = source;
      draft.name = linked.id;
      const reversed = outputKeysFromSteps(linked.steps);
      draft.outputs = reversed.keys;
      draft.steps = linked.steps.map((s) => ({ ...s }));
      draft.stepsDirty = reversed.advanced;
      draft.advanced = reversed.advanced;
    } else if (isBrokenComboBinding(item.binding)) {
      draft.outputs = [];
      draft.name = "";
      draft.advanced = true;
    } else {
      draft.outputs = item.binding ? [{ binding: item.binding, mode: defaultModeForBinding(item.binding) }] : [];
    }
  } else if (source?.type === "macro" && item) {
    draft.name = item.id;
    const seats = findMacroKeySeats(item.steps, state.layers).filter((s) => s.layer === state.layer);
    const comboSrc =
      source.combo || state.combos.find((c) => !c.deleted && c.binding === `&${item.id}`);
    if (comboSrc) {
      draft.triggers = comboSrc.positions.map((index) => ({
        index,
        mode: "tap",
        binding: currentBindings()[index]?.text || "",
        tap: tapGuess(index),
      }));
    } else if (seats.length) {
      draft.triggers = seats.map((s) => ({
        index: s.index,
        mode: defaultModeForBinding(currentBindings()[s.index]?.text),
        binding: currentBindings()[s.index]?.text || "",
        tap: tapGuess(s.index),
        holdMod: modifierFromBinding(currentBindings()[s.index]?.text) || defaultHoldMod(),
      }));
    }
    const reversed = outputKeysFromSteps(item.steps);
    draft.outputs = reversed.keys;
    draft.steps = item.steps.map((s) => ({ ...s }));
    draft.stepsDirty = reversed.advanced;
    draft.advanced = reversed.advanced;
  } else if (source?.type === "hold-tap" && item) {
    draft.name = item.id;
    draft.tappingTerm = item.tappingTerm || state.settings.tappingTerm;
    draft.quickTap = item.quickTap ?? 175;
    draft.priorIdle = item.priorIdle ?? 150;
    draft.flavor = item.flavor || "balanced";
    const assigns = collectAssignments(item.id, "hold-tap").filter((a) => !a.removed && a.layer === state.layer);
    draft.hrmMode = assigns.length > 1 ? "set" : "single";
    if (assigns[0]) {
      draft.holdChoice = { kind: "modifier", mod: assigns[0].hold, binding: `&kp ${assigns[0].hold}` };
      draft.holdCat = "modifiers";
    }
    draft.triggers = assigns.map((a) => ({
      index: a.index,
      mode: "hold",
      holdMod: a.hold || defaultHoldMod(),
      tap: a.tap || tapGuess(a.index),
      binding: currentBindings()[a.index]?.text || "",
    }));
    draft.setKeys = assigns.map((a) => ({ index: a.index, hold: a.hold, tap: a.tap }));
  }
  syncBuilderSteps();
  draft.step = initialBuilderStep(draft);
  state.combinationDraft = draft;
  state.selected = new Set(draft.triggers.map((t) => t.index));
  $("builder-title").textContent = isNew ? "New combination" : `Edit ${item.id || "combination"}`;
  $("builder-name").value = draft.name;
  $("builder-term").value = String(draft.tappingTerm);
  if ($("builder-quick")) $("builder-quick").value = String(draft.quickTap ?? 175);
  if ($("builder-idle")) $("builder-idle").value = String(draft.priorIdle ?? 150);
  if ($("builder-flavor")) $("builder-flavor").value = draft.flavor || "balanced";
  $("builder-timeout").value = String(draft.timeout);
  setLayerPicker($("builder-layers"), draft.layers, (value) => {
    if (!state.combinationDraft) return;
    state.combinationDraft.layers = value;
    if ($("builder-def")) $("builder-def").textContent = formatBuilderDefinition(state.combinationDraft);
  });
  $("builder-advanced").checked = !!draft.advanced;
  $("builder-delete").hidden = isNew || !!item?.guarded;
  $("builder-save").disabled = !!item?.guarded;
  $("combo-builder").hidden = false;
  $("combo-pick-hint").hidden = false;
  setEditingMode();
  renderBuilder();
  renderKeyboard();
  renderCombinations();
}

export function closeCombinationBuilder() {
  state.combinationDraft = null;
  if ($("builder-conflict")) $("builder-conflict").hidden = true;
  if ($("combo-builder")) $("combo-builder").hidden = true;
  if (!state.comboDraft && !state.behaviorDraft && !state.macroDraft && $("combo-pick-hint")) {
    $("combo-pick-hint").hidden = true;
  }
  setEditingMode();
  renderKeyboard();
  renderCombinations();
}

export function syncSetKeys() {
  const draft = state.combinationDraft;
  if (!draft) return;
  const fallback = draft.holdChoice?.mod || defaultHoldMod();
  draft.setKeys = draft.triggers
    .filter((t) => t.mode === "hold")
    .map((t) => ({
      index: t.index,
      hold: t.holdMod || fallback,
      tap: t.tap || tapGuess(t.index),
    }));
}

function initialBuilderStep(draft) {
  if (!draft.triggers.length) return "trigger";
  const classified = classifyCombination(draft);
  if (
    classified.kind === "hold-tap-set" ||
    classified.kind === "hold-tap" ||
    classified.kind === "layer-hold"
  ) {
    return "trigger";
  }
  const oneHold = draft.triggers.length === 1 && draft.triggers[0].mode === "hold";
  if (oneHold && !draft.holdChoice) return "output";
  if (!oneHold && !draft.outputs.length) return "output";
  return "trigger";
}

export function setBuilderStep(step) {
  const draft = state.combinationDraft;
  if (!draft || (step !== "trigger" && step !== "output")) return;
  if (draft.step === step) return;
  draft.step = step;
  renderBuilder();
}

export function toggleBuilderTrigger(index) {
  const draft = state.combinationDraft;
  if (!draft || draft.source?.item?.guarded) return;
  draft.step = "trigger";
  const at = draft.triggers.findIndex((t) => t.index === index);
  const setMode = draft.hrmMode === "set" && draft.triggers[0]?.mode === "hold" && draft.holdChoice?.kind === "modifier";
  if (at >= 0) {
    draft.triggers.splice(at, 1);
    if (!draft.triggers.length) draft.holdChoice = null;
  } else {
    const binding = currentBindings()[index]?.text || "";
    const parsed = parseHoldTapBinding(binding, binding.trim().split(/\s+/)[0]?.replace(/^&/, "") || "");
    const forceHold = setMode;
    const mode = forceHold || parsed ? "hold" : defaultModeForBinding(binding);
    draft.triggers.push({
      index,
      mode,
      binding,
      tap: parsed?.tap || tapGuess(index),
      holdMod: parsed?.hold || (mode === "hold" ? draft.holdChoice?.mod || "" : ""),
    });
  }
  draft.triggers.sort((a, b) => a.index - b.index);
  state.selected = new Set(draft.triggers.map((t) => t.index));
  syncSetKeys();
  draft.replaceOk = false;
  renderBuilder();
  renderKeyboard();
}

export function addBuilderOutput(text) {
  const draft = state.combinationDraft;
  if (!draft || draft.source?.item?.guarded) return;
  const binding = String(text || "").trim();
  if (!binding) return;
  draft.step = "output";
  if (draft.triggers.length === 1 && draft.triggers[0].mode === "hold") {
    applyHoldChoice(holdChoiceFromBinding(binding));
    return;
  }
  appendOutputKey(draft.outputs, binding);
  draft.stepsDirty = false;
  syncBuilderSteps();
  renderBuilder();
}

function applyHoldChoice(choice) {
  const draft = state.combinationDraft;
  if (!draft || !choice) return;
  draft.step = "output";
  draft.holdChoice = choice;
  draft.holdCat = choice.kind === "layer" ? "layers" : choice.kind === "modifier" ? "modifiers" : "keys";
  if (choice.kind === "modifier") {
    if (!draft.hrmMode) draft.hrmMode = "set";
    if (draft.triggers[0]) draft.triggers[0].holdMod = choice.mod;
    if (draft.triggers.length === 1) draft.triggers[0].mode = "hold";
  }
  syncSetKeys();
  renderBuilder();
  renderKeyboard();
}

function builderKindLabel(classified) {
  if (classified?.kind === "macro" && classified.needsCombo) return "Macro";
  if (classified?.kind === "combo" && classified.needsMacro) return "Combo + macro";
  return (
    {
      "hold-pick": "Hold",
      "layer-hold": "Layer hold",
      "hold-tap": "Home-row",
      "hold-tap-set": "Home-row set",
      remap: "Remap",
      combo: "Combo",
      macro: "Macro",
    }[classified?.kind] || classified?.kind || "Combo"
  );
}

export function renderBuilder() {
  const draft = state.combinationDraft;
  if (!draft) return;
  const classified = classifyCombination(draft);
  const holdish =
    classified.kind === "hold-tap" ||
    classified.kind === "hold-tap-set" ||
    classified.kind === "hold-pick" ||
    classified.kind === "layer-hold";
  const setMode = classified.kind === "hold-tap-set";
  const oneHold = draft.triggers.length === 1 && draft.triggers[0].mode === "hold";
  const step = draft.step === "output" ? "output" : "trigger";
  if ($("builder-kind")) $("builder-kind").textContent = builderKindLabel(classified);
  if ($("builder-output-block")) $("builder-output-block").hidden = holdish;
  if ($("builder-hold-output")) $("builder-hold-output").hidden = !holdish;
  if ($("builder-hold-cats")) $("builder-hold-cats").hidden = setMode;
  if ($("builder-hold-choices")) $("builder-hold-choices").hidden = setMode;
  if ($("builder-hrm-mode")) {
    $("builder-hrm-mode").hidden = !(holdish && (setMode || draft.holdChoice?.kind === "modifier"));
  }
  if ($("builder-hrm-set-hint")) $("builder-hrm-set-hint").hidden = !setMode;
  if ($("builder-summary")) $("builder-summary").textContent = combinationSummary(draft, builderLabel);
  const triggerHint = setMode
    ? "Each key: letter on tap, modifier on hold"
    : "Click keys on the layout";
  const outputHint = holdish
    ? "Pick a layer, a modifier, or another key"
    : "Click keys in the palette";
  if ($("builder-trigger-hint")) $("builder-trigger-hint").textContent = triggerHint;
  if ($("builder-output-hint")) $("builder-output-hint").textContent = outputHint;
  if ($("combo-pick-hint")) {
    $("combo-pick-hint").textContent =
      classified.kind === "hold-tap-set"
        ? "Click more home-row keys and set a modifier for each. They share one behavior."
        : step === "output"
          ? oneHold
            ? "Pick what Hold sends: a layer, a modifier, or another key."
            : "Click keys in the palette"
          : "Click keys on the layout";
  }
  for (const el of document.querySelectorAll("[data-builder-step]")) {
    const on = el.dataset.builderStep === step && !el.hidden;
    el.classList.toggle("step-active", on);
    el.classList.toggle("step-idle", !on);
  }
  document.querySelectorAll("#builder-hold-cats [data-hold-cat]").forEach((btn) => {
    btn.classList.toggle("on", btn.dataset.holdCat === (draft.holdCat || "modifiers"));
  });
  document.querySelectorAll("input[name=hrm-mode]").forEach((el) => {
    el.checked = el.value === (draft.hrmMode || "set");
  });
  renderBuilderKeys("builder-triggers", draft.triggers, "trigger", classified);
  renderBuilderKeys("builder-outputs", draft.outputs, "output", classified);
  renderHoldChoices(draft);
  syncBuilderSteps();
  const adv = $("builder-advanced-panel");
  if (adv) adv.hidden = !$("builder-advanced")?.checked;
  const isCombo = classified.kind === "combo";
  const isMacro = classified.kind === "macro";
  const holdTiming = classified.kind === "hold-tap" || classified.kind === "hold-tap-set";
  if ($("builder-adv-hold")) $("builder-adv-hold").hidden = !holdTiming;
  if ($("builder-adv-combo")) $("builder-adv-combo").hidden = !(isCombo || (isMacro && classified.needsCombo));
  if ($("builder-binding-field")) $("builder-binding-field").hidden = !isCombo;
  if ($("builder-adv-macro")) $("builder-adv-macro").hidden = !isMacro;
  if ($("builder-term-field")) $("builder-term-field").hidden = !holdTiming;
  if ($("builder-timeout-field")) {
    $("builder-timeout-field").hidden = holdish || classified.kind === "remap" || classified.kind === "layer-hold";
  }
  if ($("builder-layers-field")) {
    $("builder-layers-field").hidden = !isCombo && !(isMacro && classified.needsCombo);
  }
  if ($("builder-binding") && document.activeElement !== $("builder-binding")) {
    const bind = classified.output || (draft.outputs[0] ? asBinding(draft.outputs[0].binding) : "");
    $("builder-binding").value = isBrokenComboBinding(bind) ? "" : bind;
  }
  if ($("builder-def")) {
    const text = formatBuilderDefinition(draft, classified);
    $("builder-def").textContent = text;
    $("builder-def").hidden = !text;
  }
  renderBuilderSteps();
}

function renderHoldChoices(draft) {
  const wrap = $("builder-hold-choices");
  if (!wrap) return;
  wrap.replaceChildren();
  const cat = draft.holdCat || "modifiers";
  if (cat === "layers") {
    for (const layer of state.layers) {
      const tok = layerToken(layer.id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = displayLayerName(layer.id);
      btn.classList.toggle("on", draft.holdChoice?.kind === "layer" && draft.holdChoice.layer === tok);
      btn.addEventListener("click", () => applyHoldChoice({ kind: "layer", layer: tok, behavior: "mo", binding: `&mo ${tok}` }));
      wrap.appendChild(btn);
    }
    return;
  }
  if (cat === "modifiers") {
    for (const [id, label] of holdMods()) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.classList.toggle("on", draft.holdChoice?.kind === "modifier" && draft.holdChoice.mod === id);
      btn.addEventListener("click", () => applyHoldChoice({ kind: "modifier", mod: id, binding: `&kp ${id}` }));
      wrap.appendChild(btn);
    }
    return;
  }
  const hint = document.createElement("div");
  hint.className = "field-hint";
  hint.textContent = draft.holdChoice?.kind === "key"
    ? `Selected ${bindingLabel(draft.holdChoice.binding)}`
    : "Pick a key from the palette above.";
  wrap.appendChild(hint);
}

function renderBuilderKeys(id, keys, role, classified) {
  const wrap = $(id);
  if (!wrap) return;
  wrap.replaceChildren();
  const setMode = classified?.kind === "hold-tap-set";
  const holdTap = classified?.kind === "hold-tap";
  keys.forEach((key, i) => {
    const card = document.createElement("div");
    card.className = "builder-key";
    if (role === "trigger" && (setMode || holdTap)) card.classList.add("builder-key-hrm");
    const top = document.createElement("div");
    top.className = "bk-top";
    const lab = document.createElement("span");
    lab.className = "bk-label";
    lab.textContent = key.tap || builderLabel(key) || `P${key.index ?? i}`;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "bk-x";
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      keys.splice(i, 1);
      if (role === "trigger") {
        state.selected = new Set(keys.map((t) => t.index));
        if (!keys.length && state.combinationDraft) state.combinationDraft.holdChoice = null;
        syncSetKeys();
      }
      if (role === "output") {
        state.combinationDraft.stepsDirty = false;
        syncBuilderSteps();
      }
      renderBuilder();
      renderKeyboard();
    });
    top.append(lab, rm);
    card.append(top);
    if (!(role === "trigger" && setMode)) {
      const mode = document.createElement("select");
      mode.setAttribute("aria-label", "Tap or Hold");
      for (const [v, t] of [
        ["tap", "Tap"],
        ["hold", "Hold"],
      ]) {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = t;
        if (v === key.mode) opt.selected = true;
        mode.appendChild(opt);
      }
      mode.addEventListener("change", () => {
        key.mode = mode.value;
        if (key.mode === "hold" && !key.holdMod && state.combinationDraft?.holdChoice?.mod) {
          key.holdMod = state.combinationDraft.holdChoice.mod;
        }
        if (role === "output") {
          state.combinationDraft.stepsDirty = false;
          syncBuilderSteps();
        }
        if (role === "trigger") syncSetKeys();
        renderBuilder();
      });
      card.appendChild(mode);
    }
    if (role === "trigger" && (setMode || (key.mode === "hold" && holdTap))) {
      const tapRow = document.createElement("label");
      tapRow.className = "bk-row";
      const tapName = document.createElement("span");
      tapName.className = "bk-k";
      tapName.textContent = "Tap";
      const tap = document.createElement("input");
      tap.type = "text";
      tap.className = "bk-tap";
      tap.setAttribute("aria-label", "Tap letter");
      tap.value = key.tap || "";
      tap.placeholder = "letter";
      tap.addEventListener("change", () => {
        key.tap = tap.value.trim();
        syncSetKeys();
        renderBuilder();
      });
      tapRow.append(tapName, tap);
      card.appendChild(tapRow);
      const holdRow = document.createElement("label");
      holdRow.className = "bk-row";
      const holdName = document.createElement("span");
      holdName.className = "bk-k";
      holdName.textContent = "Hold";
      const hold = document.createElement("select");
      hold.setAttribute("aria-label", "Hold modifier");
      for (const [hid, label] of holdMods()) {
        const opt = document.createElement("option");
        opt.value = hid;
        opt.textContent = label;
        if (hid === (key.holdMod || defaultHoldMod())) opt.selected = true;
        hold.appendChild(opt);
      }
      hold.addEventListener("change", () => {
        key.holdMod = hold.value;
        if (i === 0 && state.combinationDraft?.holdChoice?.kind === "modifier") {
          state.combinationDraft.holdChoice = { kind: "modifier", mod: hold.value, binding: `&kp ${hold.value}` };
        }
        syncSetKeys();
        renderBuilder();
      });
      holdRow.append(holdName, hold);
      card.appendChild(holdRow);
      const fn = document.createElement("div");
      fn.className = "bk-fn";
      fn.textContent = setMode ? "Home-row" : "Hold-tap";
      card.appendChild(fn);
    }
    wrap.appendChild(card);
  });
}

function renderBuilderSteps() {
  const wrap = $("builder-steps");
  const draft = state.combinationDraft;
  if (!wrap || !draft) return;
  wrap.replaceChildren();
  if (!draft.steps.length) {
    const empty = document.createElement("div");
    empty.className = "field-hint";
    empty.textContent = "Add output keys to generate Press / Tap / Release steps.";
    wrap.appendChild(empty);
    return;
  }
  draft.steps.forEach((step, i) => {
    const row = document.createElement("div");
    row.className = `macro-step${draft.stepIndex === i ? " active" : ""}`;
    const kind = document.createElement("select");
    for (const [k, label] of [
      ["tap", "Tap"],
      ["press", "Press"],
      ["release", "Release"],
      ["pause", "Pause for release"],
      ["wait", "Wait ms"],
    ]) {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = label;
      if (k === step.kind) opt.selected = true;
      kind.appendChild(opt);
    }
    kind.addEventListener("change", () => {
      step.kind = kind.value;
      draft.stepsDirty = true;
      if (step.kind === "pause") step.keys = "";
      if (step.kind === "wait" && !/^\d+$/.test(step.keys)) step.keys = "100";
      renderBuilderSteps();
    });
    const keys = document.createElement("input");
    keys.type = "text";
    keys.value = step.keys || "";
    keys.disabled = step.kind === "pause";
    keys.addEventListener("focus", () => {
      draft.stepIndex = i;
      renderBuilderSteps();
    });
    keys.addEventListener("input", () => {
      step.keys = keys.value;
      draft.stepsDirty = true;
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      draft.steps.splice(i, 1);
      draft.stepsDirty = true;
      renderBuilderSteps();
    });
    row.append(kind, keys, rm);
    wrap.appendChild(row);
  });
}

export function addBuilderStep(kind) {
  const draft = state.combinationDraft;
  if (!draft) return;
  draft.stepsDirty = true;
  draft.steps.push(
    kind === "pause" ? { kind: "pause", keys: "" } : kind === "wait" ? { kind: "wait", keys: "100" } : { kind, keys: "&kp A" }
  );
  draft.stepIndex = draft.steps.length - 1;
  $("builder-advanced").checked = true;
  draft.advanced = true;
  renderBuilder();
}

function dropCombinationSource(source) {
  if (!source?.item) return;
  if (source.type === "combo") source.item.deleted = true;
  else if (source.type === "macro") source.item.deleted = true;
  else if (source.type === "hold-tap" || source.type === "behavior") source.item.deleted = true;
}

function holdBehaviorIds() {
  return state.behaviors.filter((b) => !b.deleted && b.kind === "hold-tap").map((b) => b.id);
}

function builderConflicts(draft) {
  const indexes = new Set();
  for (const t of draft.triggers || []) if (t.index != null) indexes.add(t.index);
  for (const k of draft.setKeys || []) if (k.index != null) indexes.add(k.index);
  const out = [];
  const ids = holdBehaviorIds();
  const srcId = draft.source?.item?.id;
  for (const i of indexes) {
    const text = currentBindings()[i]?.text || "";
    if (srcId && text.includes(`&${srcId}`)) continue;
    const hit = describeHoldConflict(text, ids);
    if (hit) out.push({ index: i, ...hit });
  }
  return out;
}

function showConflictDialog(conflicts) {
  const el = $("builder-conflict");
  const text = $("builder-conflict-text");
  if (!el || !text) {
    const ok = window.confirm(
      `This key is already used as:\n  ${conflicts.map((c) => c.label).join("\n  ")}\n\nReplace it?`
    );
    return ok;
  }
  const lines = conflicts.map((c) => `P${c.index}  ${c.label}`).join("\n");
  text.textContent = `This key is already used as:\n  ${lines}\n\nReplace it?`;
  el.hidden = false;
  return null;
}

function findHomeRowBehavior(hand) {
  const prefer = hand === "right" ? ["hmr", "homerow_mods_right"] : ["hml", "homerow_mods_left"];
  const named = (state.profile?.homeRowBehaviors || []).filter((id) =>
    hand === "right" ? /(^hr|right)/i.test(id) : !/(^hr|right)/i.test(id)
  );
  return (
    state.behaviors.find((b) => !b.deleted && b.kind === "hold-tap" && prefer.includes(b.id)) ||
    state.behaviors.find((b) => !b.deleted && b.kind === "hold-tap" && prefer.includes(b.name)) ||
    state.behaviors.find((b) => !b.deleted && b.kind === "hold-tap" && named.includes(b.id))
  );
}

function builderHoldTiming(draft) {
  return {
    tappingTerm: Number($("builder-term")?.value) || draft.tappingTerm || state.settings.tappingTerm,
    quickTap: Number($("builder-quick")?.value) || draft.quickTap || 0,
    priorIdle: Number($("builder-idle")?.value) || draft.priorIdle || 0,
    flavor: $("builder-flavor")?.value || draft.flavor || "balanced",
  };
}

function saveHoldTapFromBuilder(draft, classified, id) {
  const timing = builderHoldTiming(draft);
  const fields = {
    id,
    name: id,
    kind: "hold-tap",
    compatible: "zmk,behavior-hold-tap",
    tappingTerm: timing.tappingTerm,
    quickTap: timing.quickTap,
    priorIdle: timing.priorIdle,
    flavor: timing.flavor,
    bindings: "<&kp>, <&kp>",
    bindingList: ["&kp", "&kp"],
    mods: [],
    keepMods: [],
    triggerPositions: [],
    holdOnRelease: false,
  };
  let behavior = draft.source?.type === "hold-tap" ? draft.source.item : null;
  if (behavior && !behavior.deleted) {
    Object.assign(behavior, fields);
    if (!behavior.added) behavior.edited = true;
  } else {
    if (draft.source && draft.source.type !== "hold-tap") dropCombinationSource(draft.source);
    behavior = { ...fields, added: true, deleted: false, edited: false };
    state.behaviors.push(behavior);
  }
  const tap = classified.tap || "A";
  const hold = classified.hold;
  applyBehaviorAssignments(id, [
    { layer: state.layer, index: classified.index, hold, tap, zero: false, removed: false },
  ]);
}

function saveComboRecord(fields, sourceCombo) {
  if (sourceCombo && !sourceCombo.deleted) {
    Object.assign(sourceCombo, fields);
    if (!sourceCombo.added) sourceCombo.edited = true;
    return sourceCombo;
  }
  const combo = { ...fields, slowRelease: false, guarded: false, added: true, deleted: false };
  state.combos.push(combo);
  return combo;
}

function saveMacroRecord(fields, sourceMacro) {
  if (sourceMacro && !sourceMacro.deleted) {
    Object.assign(sourceMacro, fields);
    if (!sourceMacro.added) sourceMacro.edited = true;
    return sourceMacro;
  }
  const macro = { ...fields, added: true, deleted: false, edited: false };
  state.macros.push(macro);
  return macro;
}

function saveHoldTapSetFromBuilder(draft, classified, used) {
  const seed = classified.index;
  const hand = keyHand(seed);
  const existing =
    (draft.source?.type === "hold-tap" && draft.source.item && !draft.source.item.deleted
      ? draft.source.item
      : null) || findHomeRowBehavior(hand);
  const prefer = existing?.id || (hand === "right" ? "hmr" : "hml");
  const id = existing && !existing.deleted ? existing.id : uniqueSlug(prefer, used);
  const timing = builderHoldTiming({
    tappingTerm: draft.tappingTerm || existing?.tappingTerm,
    quickTap: draft.quickTap ?? existing?.quickTap,
    priorIdle: draft.priorIdle ?? existing?.priorIdle,
    flavor: draft.flavor || existing?.flavor,
  });
  const fields = {
    id,
    name: existing?.name || id,
    kind: "hold-tap",
    compatible: "zmk,behavior-hold-tap",
    tappingTerm: timing.tappingTerm,
    quickTap: timing.quickTap,
    priorIdle: timing.priorIdle,
    flavor: timing.flavor,
    bindings: "<&kp>, <&kp>",
    bindingList: ["&kp", "&kp"],
    mods: [],
    keepMods: [],
    triggerPositions:
      existing?.triggerPositions?.length
        ? existing.triggerPositions
        : state.keys.map((_, i) => i).filter((i) => keyHand(i) !== hand),
    holdOnRelease: existing?.holdOnRelease ?? true,
  };
  let behavior = existing && !existing.deleted ? existing : null;
  if (behavior) {
    Object.assign(behavior, fields);
    if (!behavior.added) behavior.edited = true;
  } else {
    if (draft.source && draft.source.type !== "hold-tap") dropCombinationSource(draft.source);
    behavior = { ...fields, added: true, deleted: false, edited: false };
    state.behaviors.push(behavior);
  }
  const prev = collectAssignments(id, "hold-tap").filter((a) => a.layer === state.layer);
  const assigns = (classified.setKeys || []).map((k) => ({
    layer: state.layer,
    index: k.index,
    hold: k.hold,
    tap: k.tap || "A",
    zero: false,
    removed: false,
  }));
  for (const a of prev) {
    if (!assigns.some((x) => x.index === a.index)) assigns.push({ ...a, removed: true });
  }
  applyBehaviorAssignments(id, assigns);
  return id;
}

export function rememberRuntimeImportIds(imported, { macros = [], combos = [] } = {}) {
  for (const entry of imported || []) {
    if (entry.kind === "combo") {
      const match = combos.find((c) => c.id === entry.id) || state.combos.find((c) => c.id === entry.id);
      if (match) match.runtimeComboId = entry.runtimeId;
    } else if (entry.kind === "macro") {
      const match = macros.find((m) => m.id === entry.id) || state.macros.find((m) => m.id === entry.id);
      if (match) match.runtimeObjectId = entry.runtimeId;
    }
  }
}

export function addCompiledComboSuppressions(draft, combos) {
  let next = draft;
  const skipped = [];
  for (const combo of combos || []) {
    if (!combo || combo.added || combo.guarded) continue;
    const plan = comboDeleteLivePlan(combo, {
      draft: next,
      capabilities: state.runtime?.capabilities,
    });
    if (!plan.suppress) continue;
    if (!capabilitySupportsComboSuppression(state.runtime?.capabilities)) {
      skipped.push({
        kind: "combo",
        id: combo.id,
        reason: "this firmware cannot replace a compiled combo live; update the firmware or download and flash",
      });
      continue;
    }
    next = upsertRuntimeCombo(
      next,
      {
        id: nextRuntimeComboId(next),
        selectedPositions: combo.positions,
        timeoutMs: Number(combo.timeout) || 50,
        layers: combo.layers,
        output: { suppressCompiled: true },
      },
      state.runtime.capabilities,
      runtimeEncodeOpts()
    );
  }
  return { draft: next, skipped };
}

async function pushSavedCombinationToRuntime({ macros = [], combos = [], behaviors = [] } = {}) {
  if (!state.runtime) return { ok: false };
  const hasItems = macros.length || combos.length || behaviors.length;
  if (!hasItems) return { ok: false };
  let result;
  try {
    result = importKeymapRuntimeObjects({
      snapshot: state.runtime.draft,
      capabilities: state.runtime.capabilities,
      layers: state.layers,
      macros,
      combos,
      behaviors,
      studioBehaviors: state.studio?.behaviors,
      studioLayers: studioEncodeLayers(),
    });
    const suppression = addCompiledComboSuppressions(result.draft, combos);
    result = {
      ...result,
      draft: suppression.draft,
      skipped: [...result.skipped, ...suppression.skipped],
      blocking: suppression.skipped,
    };
  } catch (error) {
    return { ok: false, error };
  }
  if (result.blocking?.length) {
    return { ok: false, imported: result.imported, skipped: result.skipped };
  }
  state.runtime.draft = result.draft;
  renderCombinations();
  if (!result.imported.length) {
    return { ok: false, imported: result.imported, skipped: result.skipped };
  }
  rememberRuntimeImportIds(result.imported, { macros, combos });
  const live = await commitRuntimeDraftLive(state.runtime.draft);
  return { ok: true, imported: result.imported, skipped: result.skipped, live };
}

function liveApplyStatusMessage(label, live) {
  if (live?.ok && !live.pending) return `${label} saved and is now active on the keyboard.`;
  if (live?.pending) {
    return `${label} saved. Lift all keys so the keyboard can activate it.`;
  }
  const reason = live?.error?.message || live?.error;
  return `${label} is staged, but applying it to the keyboard failed${reason ? `: ${reason}` : ""}.`;
}

function combinationCanApplyLive(kind, item) {
  if (kind === "combo") return !item?.guarded && !isUnsafeLiveComboBinding(item?.binding);
  if (kind === "macro") return true;
  if (kind === "hold-tap") return !item?.triggerPositions?.length;
  return false;
}

function combinationLiveLabel(kind, item) {
  if (kind === "macro") return `&${String(item?.id || "macro").replace(/^&/, "")}`;
  return item?.id || kind;
}

function combinationSkipReason(runtime) {
  if (runtime?.error?.message) return runtime.error.message;
  const skipped = runtime?.skipped || [];
  if (!skipped.length) return "";
  return skipped.map((item) => item.reason || `${item.kind} ${item.id}`).join("; ");
}

export async function announceSavedCombination(kind, item, { created } = {}) {
  // A combo whose output is an existing macro needs that macro pushed
  // alongside it - otherwise the combo's action can't be resolved and the
  // whole import is skipped, even though the pairing is fully representable.
  const linkedMacro =
    kind === "combo" && item
      ? state.macros.find((m) => !m.deleted && m.id === comboLinkedMacroId(item, state.macros.filter((x) => !x.deleted).map((x) => x.id)))
      : null;
  const label = combinationLiveLabel(kind, item);
  const liveCapable = combinationCanApplyLive(kind, item);
  const runtime = await pushSavedCombinationToRuntime({
    macros: kind === "macro" && item ? [item] : linkedMacro ? [linkedMacro] : [],
    combos: kind === "combo" && item ? [item] : [],
    behaviors: (kind === "hold-tap" || kind === "behavior") && item ? [item] : [],
  });
  if (runtime.ok) {
    clearFlashNotice();
    setStatus(liveApplyStatusMessage(label, runtime.live));
    return true;
  }
  const reason = combinationSkipReason(runtime);
  if (liveCapable && !state.runtime) {
    clearFlashNotice();
    setStatus(`${label} saved. Connect to apply it live.`);
    return false;
  }
  if (liveCapable && state.runtime) {
    clearFlashNotice();
    setStatus(
      `${label} saved locally, but it was not applied live${reason ? `: ${reason}` : "."}`
    );
    if (reason && isFlashRequiredReason(reason)) {
      showFlashNeeded(kind === "hold-tap" ? "behavior" : kind, item?.id, { created });
    }
    return false;
  }
  if (kind === "combo") showFlashNeeded("combo", item?.id, { created });
  else if (kind === "macro") showFlashNeeded("macro", item?.id, { created });
  else if (kind === "hold-tap" || kind === "behavior") showFlashNeeded("behavior", item?.id, { created });
  else showFlashNeeded("params", item?.id || kind, { created: false });
  return false;
}

export async function saveCombinationBuilder() {
  const draft = state.combinationDraft;
  if (!draft || draft.source?.item?.guarded) {
    closeCombinationBuilder();
    return;
  }
  const classified = classifyCombination(draft);
  if (classified.kind === "hold-pick") {
    setStatus("Pick what Hold should send: a layer, a modifier, or another key.");
    return;
  }
  if (classified.kind === "remap" && !classified.binding) {
    setStatus("Pick the remapped output from the palette.");
    return;
  }
  if (!draft.replaceOk) {
    const conflicts = builderConflicts(draft);
    if (conflicts.length) {
      const instant = showConflictDialog(conflicts);
      if (instant === false) return;
      if (instant == null) return;
      draft.replaceOk = true;
    }
  }
  const typed = $("builder-name").value.trim();
  draft.name = typed;
  const used = usedCombinationIds();
  const id = uniqueSlug(suggestedName({ ...draft, name: typed }, classified), used);
  const layers = getLayerPicker($("builder-layers"));
  const timeout = Number($("builder-timeout").value) || draft.timeout || state.settings.comboTimeout;
  const steps = draft.stepsDirty ? draft.steps.map((s) => ({ ...s })) : macroStepsFromKeys(draft.outputs);

  if (classified.kind === "layer-hold") {
    const target = state.layers.findIndex((l) => layerToken(l.id) === classified.layer);
    let host = state.layer;
    if (target >= 0 && host === target) host = target === 0 ? 1 : 0;
    if (host < 0 || host >= state.layers.length) host = 0;
    state.layer = host;
    assignBinding(classified.index, classified.binding);
    closeCombinationBuilder();
    selectLayer(host);
    selectOnly(classified.index);
    const hostName = displayLayerName(state.layers[host]?.id);
    setStatus(`Hold P${classified.index} on ${hostName} opens ${classified.layer}.`);
    if (!state.layers.some((l) => layerToken(l.id) === classified.layer && !l.added)) {
      showFlashNeeded("layer", classified.layer);
    }
    return;
  }

  if (classified.kind === "remap") {
    assignBinding(classified.index, classified.binding);
    closeCombinationBuilder();
    setStatus(`P${classified.index} → ${classified.binding}`);
    return;
  }

  if (classified.kind === "hold-tap-set") {
    if (!classified.setKeys?.length) {
      setStatus("Add at least one home-row key.");
      return;
    }
    const saved = saveHoldTapSetFromBuilder(draft, classified, used);
    setDirty(true);
    closeCombinationBuilder();
    renderPalette();
    const beh = state.behaviors.find((b) => !b.deleted && b.id === saved);
    await announceSavedCombination("hold-tap", beh, { created: !!beh?.added });
    return;
  }

  if (classified.kind === "hold-tap") {
    if (classified.index == null || !classified.hold) {
      setStatus("Pick one layout key and what Hold should send.");
      return;
    }
    saveHoldTapFromBuilder(draft, classified, id);
    setDirty(true);
    closeCombinationBuilder();
    renderPalette();
    const beh = state.behaviors.find((b) => !b.deleted && b.id === id);
    await announceSavedCombination("hold-tap", beh, { created: !!beh?.added });
    return;
  }

  if (classified.kind === "combo" && !classified.needsMacro) {
    if (classified.positions.length < 2) {
      setStatus("A combo needs at least two trigger keys.");
      return;
    }
    if (!classified.output) {
      setStatus("Pick an output key from the palette.");
      return;
    }
    // Editing a combo whose output was a macro (e.g. an older "hold Cmd+Ctrl,
    // tap Q" macro that is now a plain &kp LG(LC(Q))): keep the same combo
    // record so its live slot is reused, and retire the macro.
    const sourceCombo =
      draft.source?.type === "combo" ? draft.source.item : draft.source?.combo || null;
    if (draft.source && draft.source.type !== "combo") dropCombinationSource(draft.source);
    const comboId = sourceCombo && !sourceCombo.deleted ? sourceCombo.id : id;
    const linkedMacro = comboLinkedMacroId(
      { id: comboId, binding: classified.output },
      state.macros.filter((item) => !item.deleted).map((item) => item.id)
    );
    const saved = saveComboRecord(
      {
        id: comboId,
        positions: classified.positions,
        binding: linkedMacro ? `&${linkedMacro}` : classified.output,
        layers,
        timeout,
      },
      sourceCombo
    );
    setDirty(true);
    closeCombinationBuilder();
    await announceSavedCombination("combo", saved, { created: !!saved?.added });
    return;
  }

  if (!steps.length) {
    setStatus("Add output keys, or open advanced and add steps.");
    return;
  }
  const keepCombo = !!(classified.needsCombo || classified.kind === "combo");
  if (draft.source && draft.source.type !== "macro" && !(keepCombo && draft.source.type === "combo")) {
    dropCombinationSource(draft.source);
  }
  saveMacroRecord(
    { id, name: id, waitMs: null, steps },
    draft.source?.type === "macro" ? draft.source.item : null
  );
  if (keepCombo) {
    const positions = (classified.positions || (draft.triggers || []).map((t) => t.index)).filter((n) => n != null);
    if (positions.length >= 2) {
      const existing =
        draft.source?.combo ||
        (draft.source?.type === "combo" ? draft.source.item : null) ||
        state.combos.find((c) => !c.deleted && c.binding === `&${id}`);
      const comboId = existing?.id || uniqueSlug(`combo_${id}`, usedCombinationIds());
      saveComboRecord(
        { id: comboId, positions, binding: `&${id}`, layers, timeout },
        existing || null
      );
    }
  } else if (classified.bindIndex != null) {
    assignBinding(classified.bindIndex, `&${id}`, { quiet: true });
  }
  setDirty(true);
  closeCombinationBuilder();
  renderPalette();
  const mac = state.macros.find((m) => !m.deleted && m.id === id);
  const comboWrap = state.combos.find((c) => !c.deleted && c.binding === `&${id}`);
  if (comboWrap) {
    await announceSavedCombination("combo", comboWrap, { created: !!comboWrap.added });
    return;
  }
  if (mac) {
    await announceSavedCombination("macro", mac, { created: !!mac.added });
    return;
  }
  showFlashNeeded("params", `&${id}`, { created: false });
}

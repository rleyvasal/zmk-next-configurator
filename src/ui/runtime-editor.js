import {
  bindingTextFromAction,
  deleteRuntimeCombo,
  deleteRuntimeObject,
  findRuntimeCombo,
  findRuntimeObject,
  nextRuntimeComboId,
  nextRuntimeObjectId,
  replaceDraftKeymapOverrides,
  RUNTIME_MODIFIERS,
  runtimeBindingText,
  runtimeObjectReferences,
  stockPositionsToSelectedIndexes,
  stockToSelectedIndex,
  supportedRuntimeEditorTypes,
  upsertRuntimeCombo,
  upsertRuntimeObject,
} from "../connection/runtime-draft.js";
import {
  applyRuntimeDocument,
  encodeRuntimeDocument,
  parseRuntimeDocument,
  stringifyRuntimeDocument,
} from "../connection/runtime-document.js";
import { encodeRuntimeSnapshot, HOLD_TAP_FLAVOR } from "../connection/runtime-config.js";
import { formatRuntimeImportSummary, importKeymapRuntimeObjects } from "../connection/runtime-import.js";
import { $, state } from "./state.js";
import { setDirty, setStatus } from "./chrome.js";
import { renderInspect, runtimeObjectShortLabel, setEditingMode } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { applyBindingSets, assignBinding } from "./edits.js";
import { closeOtherEditors, comboKeyCaption, renderCombinations } from "./combinations.js";
import { studioEncodeLayers, studioLayerIndex } from "./device-sync.js";
import { runtimeEditorLayers } from "./connection.js";
import { hasKeymapRuntimeSources, runtimeEncodeOpts } from "./runtime-apply.js";
import { downloadText } from "./files.js";

export function exportRuntimeDocumentFile() {
  if (!state.runtime?.draft) {
    setStatus("Connect a Running Configuration keyboard before exporting a snapshot.");
    return;
  }
  let snapshot = state.runtime.draft;
  try {
    const { editorLayers, deviceLayerIds } = runtimeEditorLayers();
    if (editorLayers.length) {
      snapshot = replaceDraftKeymapOverrides({
        snapshot,
        capabilities: state.runtime.capabilities,
        editorLayers,
        deviceLayerIds,
        behaviors: state.studio?.behaviors,
        studioLayers: studioEncodeLayers(),
      });
    }
  } catch (error) {
    setStatus(`${error.message} Exporting runtime objects without a complete keymap overlay.`);
  }
  const document = encodeRuntimeDocument({
    snapshot,
    capabilities: state.runtime.capabilities,
    profile: state.profile,
    behaviors: state.studio?.behaviors,
    studioLayers: studioEncodeLayers(),
  });
  const name = `${state.profile?.id || "keyboard"}-runtime.json`;
  downloadText(name, stringifyRuntimeDocument(document), "application/json");
  setStatus(`Downloaded ${name}. This is an editor document, not firmware Settings data.`);
}

export function importRuntimeDocumentText(text) {
  if (!state.runtime?.snapshot) {
    throw new Error("Connect a Running Configuration keyboard before importing a runtime document.");
  }
  const document = parseRuntimeDocument(text);
  const result = applyRuntimeDocument({
    document,
    snapshot: state.runtime.snapshot,
    capabilities: state.runtime.capabilities,
    behaviors: state.studio?.behaviors,
    studioLayers: studioEncodeLayers(),
  });
  const skipped = result.skipped.map((item) => `${item.kind} ${item.id}: ${item.reason}`).join("\n");
  const prompt = [
    `Replace the local Running Configuration draft with this document (${result.imported.length} imported${result.skipped.length ? `, ${result.skipped.length} skipped` : ""})?`,
    result.warnings.join("\n"),
    skipped,
    "Nothing is written to the keyboard until Apply.",
  ]
    .filter(Boolean)
    .join("\n\n");
  if (!window.confirm(prompt)) {
    setStatus("Runtime document import cancelled.");
    return;
  }
  state.runtime.draft = result.draft;
  state.runtimeIssues = [];
  let rewritten = 0;
  for (const entry of result.keymap) {
    const layerIndex = state.layers.findIndex((_, index) => {
      const mapped = studioLayerIndex(index);
      return mapped != null && state.studio?.layers?.[mapped]?.id === entry.layerId;
    });
    const selected = stockToSelectedIndex(state.runtime.capabilities, entry.stockPosition);
    const binding = state.layers[layerIndex]?.bindings?.[selected];
    if (binding && selected >= 0) {
      binding.text = entry.binding;
      rewritten++;
    }
  }
  setDirty(true);
  renderKeyboard();
  renderInspect();
  renderCombinations();
  setStatus(
    `Loaded runtime document into the local draft` +
      (rewritten ? `, rewrote ${rewritten} key${rewritten === 1 ? "" : "s"}.` : ".") +
      (result.skipped.length ? ` Skipped ${result.skipped.length}.` : "") +
      " Apply to save on the keyboard."
  );
}

export function importKeymapToRuntimeDraft() {
  if (!state.runtime?.draft) {
    setStatus("Connect a Running Configuration keyboard before importing keymap objects.");
    return;
  }
  if (!hasKeymapRuntimeSources()) {
    setStatus("This keymap has no macros, combos, or behaviors to import.");
    return;
  }
  const preview = importKeymapRuntimeObjects({
    snapshot: state.runtime.draft,
    capabilities: state.runtime.capabilities,
    layers: state.layers,
    macros: state.macros,
    combos: state.combos,
    behaviors: state.behaviors,
    studioBehaviors: state.studio?.behaviors,
    studioLayers: studioEncodeLayers(),
  });
  const summary = formatRuntimeImportSummary(preview);
  if (!preview.imported.length) {
    window.alert(summary);
    setStatus("No keymap definitions could be imported into Running Configuration.");
    return;
  }
  if (!window.confirm(summary)) {
    setStatus("Import cancelled.");
    return;
  }
  state.runtime.draft = preview.draft;
  let rewritten = 0;
  for (const rewrite of preview.rewrites) {
    const binding = state.layers[rewrite.layerIndex]?.bindings?.[rewrite.keyIndex];
    if (binding && binding.text === rewrite.from) {
      binding.text = rewrite.to;
      rewritten++;
    }
  }
  setDirty(true);
  renderKeyboard();
  renderInspect();
  renderCombinations();
  setStatus(
    `Imported ${preview.imported.length} definition${preview.imported.length === 1 ? "" : "s"} into the local draft` +
      (rewritten ? `, rewrote ${rewritten} key${rewritten === 1 ? "" : "s"} to &rt.` : ".") +
      (preview.skipped.length ? ` Skipped ${preview.skipped.length}.` : "") +
      " Apply to save on the keyboard."
  );
}

export function openRuntimeCreator() {
  const types = supportedRuntimeEditorTypes(state.runtime?.capabilities);
  if (!types.length) {
    setStatus("This firmware does not advertise any runtime object types.");
    return;
  }
  const preferred = types.includes("modMorph")
    ? "modMorph"
    : types.includes("tapDance")
      ? "tapDance"
      : types[0];
  openRuntimeEditor({ type: preferred, isNew: true });
}

export function openRuntimeEditor(item = null) {
  if (!state.runtime) {
    setStatus("Connect a Running Configuration keyboard to edit live objects.");
    return;
  }
  closeOtherEditors();
  closeRuntimeEditor();
  const type = item?.type || supportedRuntimeEditorTypes(state.runtime.capabilities)[0] || "holdTap";
  const source = item?.source || item?.object || null;
  const isNew = !source;
  state.runtimeEditor = {
    type,
    isNew,
    id: source?.id || (type === "combo" ? nextRuntimeComboId(state.runtime.draft) : nextRuntimeObjectId(state.runtime.draft)),
    source,
    triggers:
      type === "combo" && source
        ? stockPositionsToSelectedIndexes(state.runtime.capabilities, source.keyPositions)
        : [],
    steps:
      type === "macro"
        ? (source?.steps || [{ type: "tap", binding: "&kp A" }]).map((step) => ({
            type: step.type,
            binding: step.binding || bindingTextFromAction(step.action, runtimeEncodeOpts()),
            ms: step.ms || 0,
          }))
        : [{ type: "tap", binding: "&kp A" }],
    danceActions:
      type === "tapDance"
        ? (source?.actions || [{ tapBinding: "&kp A", holdBinding: "&trans" }]).map((action) => ({
            tapBinding: action.tapBinding || bindingTextFromAction(action.tapAction, runtimeEncodeOpts()) || "&kp A",
            holdBinding: action.holdBinding || bindingTextFromAction(action.holdAction, runtimeEncodeOpts()) || "&trans",
          }))
        : [{ tapBinding: "&kp A", holdBinding: "&trans" }],
    focus: type === "combo" ? "output" : "tap",
  };
  const editor = $("runtime-editor");
  if (editor) editor.hidden = false;
  fillRuntimeTypeSelect(type, isNew);
  if ($("runtime-title")) {
    $("runtime-title").textContent = isNew ? "New runtime object" : `Edit ${type === "combo" ? "combo" : runtimeObjectShortLabel(source)}`;
  }
  if ($("runtime-delete")) $("runtime-delete").hidden = isNew;
  if ($("runtime-assign")) $("runtime-assign").hidden = type === "combo";
  if ($("runtime-assign-hint")) $("runtime-assign-hint").hidden = type === "combo";
  if ($("combo-pick-hint")) {
    $("combo-pick-hint").hidden = false;
    $("combo-pick-hint").textContent =
      type === "combo" ? "Click keys on the layout to add or remove combo triggers." : "Click a key to assign this object after it is saved.";
  }
  hydrateRuntimeEditorFields(source);
  renderRuntimeEditor();
  setEditingMode();
  renderKeyboard();
}

export function closeRuntimeEditor() {
  state.runtimeEditor = null;
  if ($("runtime-editor")) $("runtime-editor").hidden = true;
  if ($("combo-pick-hint") && !state.comboDraft && !state.behaviorDraft && !state.macroDraft && !state.combinationDraft) {
    $("combo-pick-hint").hidden = true;
  }
  setEditingMode();
  renderKeyboard();
}

function fillRuntimeTypeSelect(selected, isNew) {
  const sel = $("runtime-type");
  if (!sel) return;
  const types = supportedRuntimeEditorTypes(state.runtime?.capabilities);
  sel.replaceChildren();
  for (const type of types) {
    const opt = document.createElement("option");
    opt.value = type;
    opt.textContent = { holdTap: "Hold-tap", macro: "Macro", combo: "Combo", modMorph: "Mod-morph", tapDance: "Tap-dance" }[type] || type;
    if (type === selected) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.disabled = !isNew;
}

function hydrateRuntimeEditorFields(source) {
  const opts = runtimeEncodeOpts();
  if ($("runtime-combo-output")) {
    $("runtime-combo-output").value = source?.output ? bindingTextFromAction(source.output, opts) : "&kp ESC";
  }
  if ($("runtime-combo-timeout")) $("runtime-combo-timeout").value = source?.timeoutMs || state.settings.comboTimeout || 50;
  if ($("runtime-combo-idle")) $("runtime-combo-idle").value = source?.requirePriorIdleMs || 0;
  if ($("runtime-combo-slow")) $("runtime-combo-slow").checked = !!source?.slowRelease;
  if ($("runtime-ht-tap")) $("runtime-ht-tap").value = source?.tapAction ? bindingTextFromAction(source.tapAction, opts) : "&kp A";
  if ($("runtime-ht-hold")) $("runtime-ht-hold").value = source?.holdAction ? bindingTextFromAction(source.holdAction, opts) : "&mo NAV";
  if ($("runtime-ht-flavor")) $("runtime-ht-flavor").value = String(source?.flavor || HOLD_TAP_FLAVOR.BALANCED);
  if ($("runtime-ht-term")) $("runtime-ht-term").value = source?.tappingTermMs || state.settings.tappingTerm || 280;
  if ($("runtime-ht-quick")) $("runtime-ht-quick").value = source?.quickTapMs ?? 175;
  if ($("runtime-ht-idle")) $("runtime-ht-idle").value = source?.requirePriorIdleMs ?? 150;
  if ($("runtime-morph-normal")) {
    $("runtime-morph-normal").value = source?.normalAction ? bindingTextFromAction(source.normalAction, opts) : "&kp DOT";
  }
  if ($("runtime-morph-held")) {
    $("runtime-morph-held").value = source?.morphedAction ? bindingTextFromAction(source.morphedAction, opts) : "&kp COMMA";
  }
  if ($("runtime-dance-term")) $("runtime-dance-term").value = source?.tappingTermMs || 200;
  fillRuntimeMorphMods(source?.modifiers || 0x02);
}

function fillRuntimeMorphMods(mask) {
  const wrap = $("runtime-morph-mods");
  if (!wrap) return;
  wrap.replaceChildren();
  for (const [id, bit, label] of RUNTIME_MODIFIERS) {
    const lab = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = String(bit);
    box.checked = !!(Number(mask) & bit);
    lab.append(box, document.createTextNode(` ${label}`));
    wrap.appendChild(lab);
  }
}

function runtimeMorphMask() {
  let mask = 0;
  for (const box of document.querySelectorAll("#runtime-morph-mods input[type=checkbox]")) {
    if (box.checked) mask |= Number(box.value);
  }
  return mask;
}

export function renderRuntimeEditor() {
  const editor = state.runtimeEditor;
  if (!editor) return;
  const type = $("runtime-type")?.value || editor.type;
  editor.type = type;
  for (const [id, show] of [
    ["runtime-combo-fields", type === "combo"],
    ["runtime-macro-fields", type === "macro"],
    ["runtime-holdtap-fields", type === "holdTap"],
    ["runtime-morph-fields", type === "modMorph"],
    ["runtime-dance-fields", type === "tapDance"],
  ]) {
    if ($(id)) $(id).hidden = !show;
  }
  if ($("runtime-assign")) $("runtime-assign").hidden = type === "combo";
  if ($("runtime-pill")) {
    $("runtime-pill").textContent = type === "combo" ? `keys: ${editor.triggers.length || "—"}` : `id ${editor.id}`;
  }
  renderRuntimeTriggers();
  renderRuntimeSteps();
  renderRuntimeDanceActions();
}

function renderRuntimeTriggers() {
  const wrap = $("runtime-triggers");
  const editor = state.runtimeEditor;
  if (!wrap || !editor) return;
  wrap.replaceChildren();
  if (!editor.triggers.length) {
    const empty = document.createElement("div");
    empty.className = "field-hint";
    empty.textContent = "Click keys on the layout.";
    wrap.appendChild(empty);
    return;
  }
  for (const index of editor.triggers) {
    const chip = document.createElement("span");
    chip.className = "builder-key";
    chip.textContent = comboKeyCaption(index);
    wrap.appendChild(chip);
  }
}

function renderRuntimeSteps() {
  const wrap = $("runtime-steps");
  const editor = state.runtimeEditor;
  if (!wrap || !editor) return;
  wrap.replaceChildren();
  editor.steps.forEach((step, i) => {
    const row = document.createElement("div");
    row.className = `macro-step${editor.focus === `step:${i}` ? " active" : ""}`;
    const kind = document.createElement("select");
    for (const [value, label] of [
      ["tap", "Tap"],
      ["press", "Press"],
      ["release", "Release"],
      ["pauseUntilRelease", "Pause for release"],
      ["wait", "Wait ms"],
    ]) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      if (value === step.type) opt.selected = true;
      kind.appendChild(opt);
    }
    kind.addEventListener("change", () => {
      step.type = kind.value;
      if (step.type === "wait" && !step.ms) step.ms = 100;
      renderRuntimeSteps();
    });
    const input = document.createElement("input");
    input.type = step.type === "wait" ? "number" : "text";
    input.value = step.type === "wait" ? step.ms || 0 : step.type === "pauseUntilRelease" ? "" : step.binding || "";
    input.disabled = step.type === "pauseUntilRelease";
    input.addEventListener("focus", () => {
      editor.focus = `step:${i}`;
      renderRuntimeSteps();
    });
    input.addEventListener("input", () => {
      if (step.type === "wait") step.ms = Number(input.value) || 0;
      else step.binding = input.value;
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      editor.steps.splice(i, 1);
      renderRuntimeSteps();
    });
    row.append(kind, input, rm);
    wrap.appendChild(row);
  });
}

export function renderRuntimeDanceActions() {
  const wrap = $("runtime-dance-actions");
  const editor = state.runtimeEditor;
  if (!wrap || !editor) return;
  wrap.replaceChildren();
  editor.danceActions.forEach((action, i) => {
    const row = document.createElement("div");
    row.className = "macro-step";
    const label = document.createElement("span");
    label.textContent = `${i + 1}×`;
    const tap = document.createElement("input");
    tap.type = "text";
    tap.value = action.tapBinding || "";
    tap.placeholder = "&kp A";
    tap.addEventListener("focus", () => {
      editor.focus = `dance:${i}:tap`;
    });
    tap.addEventListener("input", () => {
      action.tapBinding = tap.value;
    });
    const hold = document.createElement("input");
    hold.type = "text";
    hold.value = action.holdBinding || "";
    hold.placeholder = "&trans";
    hold.addEventListener("focus", () => {
      editor.focus = `dance:${i}:hold`;
    });
    hold.addEventListener("input", () => {
      action.holdBinding = hold.value;
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      if (editor.danceActions.length === 1) return;
      editor.danceActions.splice(i, 1);
      renderRuntimeDanceActions();
    });
    row.append(label, tap, hold, rm);
    wrap.appendChild(row);
  });
}

export function handleRuntimeEditorKey(index) {
  const editor = state.runtimeEditor;
  if (!editor) return;
  if (editor.type === "combo" || $("runtime-type")?.value === "combo") {
    const at = editor.triggers.indexOf(index);
    if (at >= 0) editor.triggers.splice(at, 1);
    else editor.triggers.push(index);
    renderRuntimeEditor();
    renderKeyboard();
    return;
  }
  if (!editor.isNew && editor.id) {
    assignBinding(index, runtimeBindingText(editor.id));
    setStatus(`P${index} → ${runtimeBindingText(editor.id)}. Apply to save this snapshot.`);
  } else {
    setStatus("Save the runtime object to the draft before assigning it to a key.");
  }
}

export function fillRuntimeEditorFromPalette(text) {
  const editor = state.runtimeEditor;
  if (!editor) return;
  const type = $("runtime-type")?.value || editor.type;
  const focus = editor.focus;
  if (type === "combo") $("runtime-combo-output").value = text;
  else if (type === "holdTap" && (focus === "hold" || document.activeElement === $("runtime-ht-hold"))) {
    $("runtime-ht-hold").value = text;
  } else if (type === "holdTap") $("runtime-ht-tap").value = text;
  else if (type === "modMorph" && (focus === "morphed" || document.activeElement === $("runtime-morph-held"))) {
    $("runtime-morph-held").value = text;
  } else if (type === "modMorph") $("runtime-morph-normal").value = text;
  else if (type === "macro" && /^step:/.test(focus || "")) {
    const index = Number(focus.split(":")[1]);
    if (editor.steps[index] && editor.steps[index].type !== "wait" && editor.steps[index].type !== "pauseUntilRelease") {
      editor.steps[index].binding = text;
      renderRuntimeSteps();
    }
  } else if (type === "tapDance" && /^dance:/.test(focus || "")) {
    const [, index, which] = focus.split(":");
    if (editor.danceActions[index]) {
      editor.danceActions[index][which === "hold" ? "holdBinding" : "tapBinding"] = text;
      renderRuntimeDanceActions();
    }
  } else {
    setStatus(`Palette: ${text}`);
  }
}

function readRuntimeEditorForm() {
  const editor = state.runtimeEditor;
  const type = $("runtime-type")?.value || editor.type;
  if (type === "combo") {
    return {
      id: editor.id,
      selectedPositions: editor.triggers.slice(),
      timeoutMs: Number($("runtime-combo-timeout").value),
      requirePriorIdleMs: Number($("runtime-combo-idle").value),
      slowRelease: $("runtime-combo-slow").checked,
      outputBinding: $("runtime-combo-output").value.trim(),
    };
  }
  if (type === "macro") {
    return { id: editor.id, type, steps: editor.steps.map((step) => ({ ...step })) };
  }
  if (type === "holdTap") {
    return {
      id: editor.id,
      type,
      tapBinding: $("runtime-ht-tap").value.trim(),
      holdBinding: $("runtime-ht-hold").value.trim(),
      flavor: Number($("runtime-ht-flavor").value),
      tappingTermMs: Number($("runtime-ht-term").value),
      quickTapMs: Number($("runtime-ht-quick").value),
      requirePriorIdleMs: Number($("runtime-ht-idle").value),
    };
  }
  if (type === "modMorph") {
    return {
      id: editor.id,
      type,
      modifiers: runtimeMorphMask(),
      normalBinding: $("runtime-morph-normal").value.trim(),
      morphedBinding: $("runtime-morph-held").value.trim(),
    };
  }
  return {
    id: editor.id,
    type: "tapDance",
    tappingTermMs: Number($("runtime-dance-term").value),
    actions: editor.danceActions.map((action) => ({ ...action })),
  };
}

export function saveRuntimeEditor() {
  if (!state.runtime?.draft || !state.runtimeEditor) return;
  const type = $("runtime-type")?.value || state.runtimeEditor.type;
  const form = readRuntimeEditorForm();
  try {
    const next =
      type === "combo"
        ? upsertRuntimeCombo(state.runtime.draft, form, state.runtime.capabilities, runtimeEncodeOpts())
        : upsertRuntimeObject(state.runtime.draft, form, state.runtime.capabilities, runtimeEncodeOpts());
    encodeRuntimeSnapshot(next);
    state.runtime.draft = next;
    state.runtimeEditor.isNew = false;
    state.runtimeEditor.source = type === "combo" ? findRuntimeCombo(next, form.id) : findRuntimeObject(next, form.id);
    if ($("runtime-delete")) $("runtime-delete").hidden = false;
    setDirty(true);
    renderCombinations();
    renderInspect();
    setStatus(`${type === "combo" ? "Combo" : "Runtime object"} ${form.id} saved in the local draft. Apply loaded config to keyboard to persist it.`);
  } catch (error) {
    setStatus(error.message);
  }
}

export function deleteRuntimeEditorItem(item) {
  if (!state.runtime?.draft) return;
  try {
    if (item.type === "combo") {
      state.runtime.draft = deleteRuntimeCombo(state.runtime.draft, item.id);
    } else {
      const refs = runtimeObjectReferences(state.runtime.draft, item.id, state.runtime.capabilities);
      if (refs.keys.length || refs.combos.length) {
        const where = [
          ...refs.keys.map((key) => `P${key.selectedIndex >= 0 ? key.selectedIndex : key.keyPosition}`),
          ...refs.combos.map((combo) => `combo ${combo.id}`),
        ].join(", ");
        if (!window.confirm(`Runtime object ${item.id} is still used by ${where}. Remove those references first, or delete anyway and fail Apply?`)) {
          setStatus("Delete cancelled.");
          return;
        }
      }
      state.runtime.draft = deleteRuntimeObject(state.runtime.draft, item.id, { force: true, capabilities: state.runtime.capabilities });
    }
    if (state.runtimeEditor?.id === item.id) closeRuntimeEditor();
    setDirty(true);
    renderCombinations();
    renderKeyboard();
    setStatus(`${item.type === "combo" ? "Combo" : "Runtime object"} ${item.id} removed from the local draft. Apply loaded config to keyboard to persist.`);
  } catch (error) {
    setStatus(error.message);
  }
}

export function deleteCurrentRuntimeEditor() {
  const editor = state.runtimeEditor;
  if (!editor || editor.isNew) {
    closeRuntimeEditor();
    return;
  }
  deleteRuntimeEditorItem({ type: editor.type, id: editor.id, source: editor.source, runtime: true });
}

export function assignRuntimeObjectToSelected() {
  const editor = state.runtimeEditor;
  if (!editor || editor.type === "combo") return;
  if (editor.isNew) {
    setStatus("Save the runtime object to the draft first.");
    return;
  }
  if (!state.selected.size) {
    setStatus("Select a key first.");
    return;
  }
  const text = runtimeBindingText(editor.id);
  applyBindingSets(
    [...state.selected].map((index) => ({ index, text })),
    `Assign ${text}`
  );
}

export function addRuntimeMacroStep(kind) {
  const editor = state.runtimeEditor;
  if (!editor) return;
  const step =
    kind === "wait"
      ? { type: "wait", ms: 100 }
      : kind === "pause"
        ? { type: "pauseUntilRelease" }
        : { type: kind, binding: "&kp A" };
  editor.steps.push(step);
  editor.focus = `step:${editor.steps.length - 1}`;
  renderRuntimeSteps();
}

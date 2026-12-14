import { bindingLabel, comboActiveOnLayer, comboTitle, displayLayerName } from "../keymap/keymap.js";
import { setDrawerTab } from "./stack.js";
import { renderBtHelper } from "./bluetooth.js";
import { findRuntimeObject, parseRuntimeObjectId, runtimeBindingText } from "../connection/runtime-draft.js";
import { PALETTE } from "./palette.js";
import {
  BT_COMMANDS,
  classifyBinding,
  convertBinding,
  formatBinding,
  keycodeFromBinding,
  MOUSE_PARAMS,
  parseBinding,
} from "../behaviors/inspect.js";
import { $, state } from "./state.js";
import { setStatus } from "./chrome.js";
import { currentActivators, currentBindings, currentProtection, selectOnly } from "./layers.js";
import {
  clearTransientUi,
  keyIndexFromPoint,
  locallyEditedPositionsOnCurrentLayer,
  overriddenPositionsOnCurrentLayer,
  renderKeyboard,
} from "./board.js";
import { paletteIsClickToAdd, renderPalette } from "./palette-panel.js";
import { emptyBinding, holdMods, inspectMods } from "./settings-panel.js";
import { applyBindingSets, assignBinding } from "./edits.js";
import { openBehaviorEditor } from "./behaviors.js";
import { openMacroEditor } from "./macros.js";
import { displayBindingText, fillEditorHolesFromKeymapFile } from "./device-sync.js";
import { openRuntimeEditor } from "./runtime-editor.js";

export function runtimeObjectShortLabel(object) {
  const prefix = { holdTap: "HT", macro: "M", modMorph: "MM", tapDance: "TD" }[object?.type] || "RT";
  return object ? `${prefix}${object.id}` : "RT";
}

export function prettyBindingLabel(text) {
  const object = findRuntimeObject(state.runtime?.draft, parseRuntimeObjectId(text));
  return object ? runtimeObjectShortLabel(object) : bindingLabel(text);
}

function inspectBehaviorValue(model) {
  if (model?.behavior === "rt") return `rt:${model.args?.[0] || model.key || ""}`;
  return model?.behavior;
}

export function inspectContext() {
  return {
    macros: state.macros,
    behaviors: state.behaviors,
    defaultLayer: layerNameOf(state.layer),
    homeRowBehaviors: state.profile?.homeRowBehaviors || [],
  };
}

export function keyCount() {
  return state.profile?.keyCount || state.keys.length || 0;
}

function layerNameOf(index) {
  return (state.layers[index]?.id || "").replace(/_layer$/, "").toUpperCase() || "BASE";
}

function inspectBehaviorChoices() {
  const groups = [
    [
      "Key",
      [
        ["kp", "Key press"],
        ["sk", "Sticky key"],
        ["trans", "Transparent"],
        ["none", "None"],
      ],
    ],
    [
      "Layer",
      [
        ["lt", "Layer-tap"],
        ["mo", "Momentary"],
        ["to", "To layer"],
        ["tog", "Toggle layer"],
      ],
    ],
    [
      "Hold-tap",
      state.behaviors.filter((b) => !b.deleted && b.kind === "hold-tap").map((b) => [b.id, `&${b.id}`]),
    ],
    [
      "Runtime objects",
      (state.runtime?.draft?.runtimeObjects || []).map((object) => [
        `rt:${object.id}`,
        `${runtimeObjectShortLabel(object)} · &rt ${object.id}`,
      ]),
    ],
    ["Macros", state.macros.filter((m) => !m.deleted).map((m) => [m.id, `&${m.id}`])],
    [
      "Mouse",
      [
        ["mmv", "Mouse move"],
        ["msc", "Scroll"],
        ["mkp", "Click"],
      ],
    ],
    [
      "System",
      [
        ["bt", "Bluetooth"],
        ["sys_reset", "Soft reset"],
        ...state.behaviors
          .filter((b) => !b.deleted && b.kind !== "hold-tap")
          .map((b) => [b.id, `&${b.id}`]),
      ],
    ],
  ];
  return groups.filter(([, items]) => items.length);
}

function fillSelect(sel, items, value) {
  sel.replaceChildren();
  for (const [id, label] of items) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = label;
    if (id === value) opt.selected = true;
    sel.appendChild(opt);
  }
  if (value && !items.some(([id]) => id === value)) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = `&${value}`;
    opt.selected = true;
    sel.appendChild(opt);
  }
}

function keycodeList() {
  const seen = new Set();
  const out = [];
  for (const item of PALETTE) {
    const code = keycodeFromBinding(item.binding);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

export function renderLegend() {
  // The legend is intentionally stable: selection never hides key types.
}

export function renderInspect(force = false) {
  fillEditorHolesFromKeymapFile();
  renderLegend();
  renderBtHelper();
  const el = $("inspect");
  if (!el) return;
  const activators = currentActivators();
  const holdNote = activators
    .map((a) => `Hold P${a.index} (${a.text}) to open this layer.`)
    .join(" ");

  if (state.selected.size === 0) {
    el.dataset.view = "";
    if (state.pendingLayerActivation) {
      const layerName = displayLayerName(state.pendingLayerActivation.layerId);
      const baseName = displayLayerName(state.layers[0]?.id);
      el.innerHTML = `
        <div class="inspect-empty"><strong>Pick a hold key for ${layerName}.</strong> Click a key on ${baseName} to bind it as a layer-tap that opens ${layerName} on hold. Click empty space to cancel.</div>
      `;
      return;
    }
    el.innerHTML = `
      <div class="inspect-empty">Click a key to edit it. Click it again or click empty space to deselect. Drag to <strong>move</strong>, Alt-drag to <strong>swap</strong>, ⌘/Ctrl-drag to <strong>copy</strong>. Drag off the board to clear.${state.studio ? " Connected: supported edits go to the board immediately." : ""}</div>
      ${holdNote ? `<div>${holdNote}</div>` : ""}
    `;
    return;
  }

  const idx = [...state.selected][0];
  const text = displayBindingText(currentBindings()[idx], idx) || "&trans";
  const model = parseBinding(text);
  const view = `${state.layer}:${[...state.selected].join(",")}:${model.behavior}`;
  if (!force && el.dataset.view === view && el.contains(document.activeElement)) {
    const raw = $("inspect-raw");
    if (raw) raw.textContent = text;
    const pretty = $("inspect-pretty");
    if (pretty) pretty.textContent = bindingLabel(text);
    const liveValue = $("inspect-override-live");
    if (liveValue) liveValue.textContent = text;
    const editValue = $("inspect-edit-current");
    if (editValue) editValue.textContent = text;
    return;
  }
  el.dataset.view = view;

  const kind = classifyBinding(model, inspectContext());
  const prot = currentProtection(idx);
  const act = activators.find((a) => a.index === idx);
  const layerLabel = (state.layers[state.layer]?.id || "").replace(/_layer$/, "");
  const combosHere = state.combos.filter(
    (c) => !c.deleted && c.positions.includes(idx) && comboActiveOnLayer(c, state.layer)
  );

  el.replaceChildren();
  const form = document.createElement("form");
  form.id = "inspect-form";
  form.addEventListener("submit", (ev) => ev.preventDefault());

  const head = document.createElement("div");
  head.className = "inspect-head";
  const left = document.createElement("div");
  left.innerHTML = `<span class="inspect-pos">P${idx}</span><span class="inspect-layer">${layerLabel}</span><span class="inspect-pretty" id="inspect-pretty">${prettyBindingLabel(text)}</span>${state.selected.size > 1 ? ` <span class="inspect-layer">+${state.selected.size - 1}</span>` : ""}`;
  const raw = document.createElement("code");
  raw.id = "inspect-raw";
  raw.className = "inspect-raw";
  raw.textContent = text;
  head.append(left, raw);
  form.appendChild(head);

  const override = overriddenPositionsOnCurrentLayer().get(idx);
  if (override) {
    const box = document.createElement("div");
    box.className = "inspect-override";
    box.innerHTML = `
      <div class="inspect-override-row">
        <span class="inspect-override-label">Firmware</span>
        <code class="inspect-override-value">${override.firmwareText}</code>
      </div>
      <div class="inspect-override-row live">
        <span class="inspect-override-label">Running Configuration · live</span>
        <code id="inspect-override-live" class="inspect-override-value">${override.liveText}</code>
      </div>
    `;
    form.appendChild(box);
  }

  const edit = locallyEditedPositionsOnCurrentLayer().get(idx);
  if (edit) {
    const box = document.createElement("div");
    box.className = "inspect-override";
    box.innerHTML = `
      <div class="inspect-override-row">
        <span class="inspect-override-label">Loaded</span>
        <code class="inspect-override-value">${edit.loadedText}</code>
      </div>
      <div class="inspect-override-row edited">
        <span class="inspect-override-label">Current · edited</span>
        <code id="inspect-edit-current" class="inspect-override-value">${edit.currentText}</code>
      </div>
    `;
    form.appendChild(box);
  }

  const row = document.createElement("div");
  row.className = "inspect-fields";

  const behField = document.createElement("label");
  behField.className = "field field-wide";
  behField.innerHTML = "<span>Behavior</span>";
  const beh = document.createElement("select");
  beh.id = "inspect-behavior";
  for (const [group, items] of inspectBehaviorChoices()) {
    const og = document.createElement("optgroup");
    og.label = group;
    for (const [id, label] of items) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = label;
      if (id === inspectBehaviorValue(model)) opt.selected = true;
      og.appendChild(opt);
    }
    beh.appendChild(og);
  }
  if (![...beh.options].some((o) => o.value === inspectBehaviorValue(model))) {
    const opt = document.createElement("option");
    opt.value = inspectBehaviorValue(model);
    opt.textContent = `&${model.behavior}${model.behavior === "rt" ? ` ${model.args?.[0] || model.key || ""}` : ""}`;
    opt.selected = true;
    beh.appendChild(opt);
  }
  beh.addEventListener("change", onInspectBehaviorChange);
  behField.appendChild(beh);
  row.appendChild(behField);

  const showLayer = kind === "layer" || kind === "layer-tap";
  const showHold = kind === "hold-tap";
  const showBt = kind === "bt";
  const showMouse = kind === "mouse";
  const showKey = kind === "keypress" || kind === "layer-tap" || kind === "hold-tap" || kind === "sticky";
  const showMods = showKey;

  if (showLayer) {
    const f = document.createElement("label");
    f.className = "field";
    f.innerHTML = "<span>Layer</span>";
    const sel = document.createElement("select");
    sel.id = "inspect-layer";
    fillSelect(
      sel,
      state.layers.map((l, i) => [layerNameOf(i), (l.id || "").replace(/_layer$/, "")]),
      model.layer
    );
    sel.addEventListener("change", commitInspect);
    f.appendChild(sel);
    row.appendChild(f);
  }

  if (showHold) {
    const f = document.createElement("label");
    f.className = "field";
    f.innerHTML = "<span>Hold</span>";
    const sel = document.createElement("select");
    sel.id = "inspect-hold";
    fillSelect(sel, holdMods(), model.hold);
    sel.addEventListener("change", commitInspect);
    f.appendChild(sel);
    row.appendChild(f);
  }

  if (showBt) {
    const f = document.createElement("label");
    f.className = "field";
    f.innerHTML = "<span>Command</span>";
    const sel = document.createElement("select");
    sel.id = "inspect-bt-cmd";
    fillSelect(
      sel,
      BT_COMMANDS.map((c) => [c, c]),
      model.btCmd
    );
    sel.addEventListener("change", () => {
      commitInspect();
      renderInspect(true);
    });
    f.appendChild(sel);
    row.appendChild(f);
    if (model.btCmd === "BT_SEL" || model.btCmd === "BT_DISC") {
      const p = document.createElement("label");
      p.className = "field";
      p.innerHTML = "<span>Profile</span>";
      const num = document.createElement("input");
      num.id = "inspect-bt-profile";
      num.type = "number";
      num.min = "0";
      num.max = "4";
      num.value = model.btProfile || "0";
      num.addEventListener("input", commitInspect);
      p.appendChild(num);
      row.appendChild(p);
    }
  }

  if (showMouse) {
    const f = document.createElement("label");
    f.className = "field";
    f.innerHTML = "<span>Param</span>";
    const sel = document.createElement("select");
    sel.id = "inspect-key";
    const allowed = (MOUSE_PARAMS[model.behavior] || []).map((c) => [c, c]);
    fillSelect(sel, allowed, model.key);
    sel.addEventListener("change", commitInspect);
    f.appendChild(sel);
    row.appendChild(f);
  } else if (showKey) {
    const f = document.createElement("label");
    f.className = "field";
    f.innerHTML = `<span>${kind === "layer-tap" || kind === "hold-tap" ? "Tap" : "Key"}</span>`;
    if (kind === "sticky") {
      const sel = document.createElement("select");
      sel.id = "inspect-key";
      fillSelect(sel, holdMods(), model.key);
      sel.addEventListener("change", commitInspect);
      f.appendChild(sel);
    } else {
      const inp = document.createElement("input");
      inp.id = "inspect-key";
      inp.type = "text";
      inp.setAttribute("list", "inspect-codes");
      inp.autocomplete = "off";
      inp.spellcheck = false;
      inp.dataset.inspect = "key";
      inp.value = model.key;
      inp.placeholder = "Q";
      inp.addEventListener("input", commitInspect);
      const list = document.createElement("datalist");
      list.id = "inspect-codes";
      for (const code of keycodeList()) {
        const opt = document.createElement("option");
        opt.value = code;
        list.appendChild(opt);
      }
      f.append(inp, list);
    }
    row.appendChild(f);
  }

  if (kind === "raw") {
    const f = document.createElement("label");
    f.className = "field field-wide";
    f.innerHTML = "<span>Binding</span>";
    const inp = document.createElement("input");
    inp.id = "inspect-raw-edit";
    inp.type = "text";
    inp.value = text;
    inp.addEventListener("change", () => {
      for (const i of state.selected) assignBinding(i, inp.value.trim(), { quiet: true, skipInspect: true });
      renderInspect(true);
    });
    f.appendChild(inp);
    row.appendChild(f);
  }

  form.appendChild(row);

  if (showMods) {
    const mods = document.createElement("div");
    mods.id = "inspect-mods";
    mods.className = "inspect-mods";
    for (const [id, label] of inspectMods()) {
      const lab = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = id;
      box.checked = model.mods.includes(id);
      box.addEventListener("change", commitInspect);
      lab.append(box, document.createTextNode(` ${label}`));
      mods.appendChild(lab);
    }
    form.appendChild(mods);
  }

  const actions = document.createElement("div");
  actions.className = "inspect-actions";
  const macro = state.macros.find((m) => !m.deleted && m.id === model.behavior);
  const behavior = state.behaviors.find((b) => !b.deleted && b.id === model.behavior);
  if (macro) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = `Edit &${macro.id}`;
    btn.addEventListener("click", () => openMacroEditor(macro));
    actions.appendChild(btn);
  }
  if (behavior) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = `Edit &${behavior.id}`;
    btn.addEventListener("click", () => openBehaviorEditor(behavior));
    actions.appendChild(btn);
  }
  const runtimeId = parseRuntimeObjectId(text);
  const runtimeObject = runtimeId ? findRuntimeObject(state.runtime?.draft, runtimeId) : null;
  if (runtimeObject) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = `Edit ${runtimeObjectShortLabel(runtimeObject)}`;
    btn.addEventListener("click", () => openRuntimeEditor({ type: runtimeObject.type, object: runtimeObject }));
    actions.appendChild(btn);
  }
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "Clear";
  clear.addEventListener("click", () => {
    applyBindingSets(
      [...state.selected].map((i) => ({ index: i, text: emptyBinding() })),
      "Clear"
    );
  });
  actions.appendChild(clear);
  form.appendChild(actions);

  if (kind === "layer-tap" && model.layer) {
    const note = document.createElement("div");
    note.className = "field-hint";
    note.textContent = `Hold opens ${model.layer}; tap sends ${model.key || "—"}.`;
    form.appendChild(note);
  } else if (kind === "layer" && model.layer) {
    const note = document.createElement("div");
    note.className = "field-hint";
    const verb = model.behavior === "mo" ? "Hold for" : model.behavior === "to" ? "Switch to" : "Toggle";
    note.textContent = `${verb} ${model.layer}.`;
    form.appendChild(note);
  } else if (act) {
    const note = document.createElement("div");
    note.className = "field-hint";
    note.textContent = `On another layer this position is ${act.text}, which opens ${layerLabel}.`;
    form.appendChild(note);
  }
  if (combosHere.length) {
    const note = document.createElement("div");
    note.className = "field-hint";
    note.textContent = `Combos: ${combosHere.map((c) => `${comboTitle(c)} → ${bindingLabel(c.binding)}`).join(" · ")}`;
    form.appendChild(note);
  }
  if (prot) {
    const warn = document.createElement("div");
    warn.className = "warn";
    warn.textContent = `Combo / recovery: ${prot}. Changing this key can break that combo.`;
    form.appendChild(warn);
  }
  const runtimeKeyIssues = (state.runtimeIssues || []).filter(
    (issue) => issue.kind === "key" && (issue.selectedIndex === idx || issue.text === text)
  );
  const runtimeObjectId = parseRuntimeObjectId(text);
  const runtimeObjectIssues = runtimeObjectId
    ? (state.runtimeIssues || []).filter((issue) => issue.kind === "object" && issue.id === runtimeObjectId)
    : [];
  for (const issue of [...runtimeKeyIssues, ...runtimeObjectIssues]) {
    const warn = document.createElement("div");
    warn.className = "warn";
    warn.textContent = issue.fieldPath ? `${issue.message} (${issue.fieldPath})` : issue.message;
    form.appendChild(warn);
  }

  el.appendChild(form);
}

function onInspectBehaviorChange() {
  const idx = [...state.selected][0];
  if (idx == null) return;
  const nextBehavior = $("inspect-behavior").value;
  if (nextBehavior.startsWith("rt:")) {
    const text = runtimeBindingText(nextBehavior.slice(3));
    for (const i of state.selected) assignBinding(i, text, { quiet: true, skipInspect: true });
    renderInspect(true);
    return;
  }
  const next = convertBinding(parseBinding(currentBindings()[idx]?.text || "&trans"), nextBehavior, inspectContext());
  for (const i of state.selected) assignBinding(i, next, { quiet: true, skipInspect: true });
  renderInspect(true);
}

function readInspectForm() {
  const idx = [...state.selected][0];
  const model = parseBinding(currentBindings()[idx]?.text || "&trans");
  const beh = $("inspect-behavior")?.value;
  if (beh) model.behavior = beh;
  if ($("inspect-layer")) model.layer = $("inspect-layer").value;
  if ($("inspect-key")) model.key = $("inspect-key").value.trim();
  if ($("inspect-hold")) model.hold = $("inspect-hold").value;
  if ($("inspect-bt-cmd")) model.btCmd = $("inspect-bt-cmd").value;
  if ($("inspect-bt-profile")) model.btProfile = $("inspect-bt-profile").value;
  const boxes = document.querySelectorAll("#inspect-mods input[type=checkbox]");
  if (boxes.length) model.mods = [...boxes].filter((el) => el.checked).map((el) => el.value);
  return model;
}

function commitInspect() {
  if (!state.selected.size) return;
  const model = readInspectForm();
  const kind = classifyBinding(model, inspectContext());
  if ((kind === "keypress" || kind === "layer-tap" || kind === "hold-tap") && !model.key) return;
  const text = formatBinding(model);
  applyBindingSets(
    [...state.selected].map((i) => ({ index: i, text })),
    `P${[...state.selected][0]} → ${text}`,
    { quiet: true, skipInspect: true, silent: true, noUndo: true }
  );
  const raw = $("inspect-raw");
  if (raw) raw.textContent = text;
  const pretty = $("inspect-pretty");
  if (pretty) pretty.textContent = bindingLabel(text);
  setStatus(`P${[...state.selected][0]} → ${text}`);
}

export function fillInspectKey(text) {
  const key = keycodeFromBinding(text);
  const field = $("inspect-key");
  if (!field || !key) return false;
  field.value = key;
  commitInspect();
  return true;
}

export function bindBoardDeselect() {
  const wrap = document.querySelector(".kb-wrap");
  if (!wrap) return;
  wrap.addEventListener("pointerdown", (ev) => {
    if (state.comboDraft || state.behaviorDraft || state.macroDraft || state.combinationDraft || state.runtimeEditor) return;
    if (ev.button != null && ev.button !== 0) return;
    if (keyIndexFromPoint(ev.clientX, ev.clientY) != null) return;
    state.bgClick = { x: ev.clientX, y: ev.clientY };
  });
  wrap.addEventListener("pointerup", (ev) => {
    const bg = state.bgClick;
    state.bgClick = null;
    if (!bg || state.drag) return;
    if (Math.hypot(ev.clientX - bg.x, ev.clientY - bg.y) >= 6) return;
    if (keyIndexFromPoint(ev.clientX, ev.clientY) != null) return;
    clearTransientUi();
    if (state.pendingLayerActivation) {
      state.pendingLayerActivation = null;
      setStatus("Layer hold-key assignment cancelled.");
      renderKeyboard();
      renderInspect();
      return;
    }
    if (state.selected.size) selectOnly(null);
  });
}

export function setEditingMode() {
  const on = !!(state.comboDraft || state.behaviorDraft || state.macroDraft || state.combinationDraft || state.runtimeEditor);
  const board = document.querySelector(".board");
  board?.classList.toggle("editing", on);
  board?.classList.toggle("click-palette", paletteIsClickToAdd());
  $("session")?.classList.toggle("editing", on);
  // Editors take their keys from the palette, so bring the Keys tab forward.
  if (on) setDrawerTab("keys");
  renderPalette();
}

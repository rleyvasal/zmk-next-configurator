import { layersUsingId } from "../keymap/keymap.js";
import { isHomeRowBehavior } from "../behaviors/inspect.js";
import { $, state } from "./state.js";
import { setDirty, setStatus } from "./chrome.js";
import { currentBindings } from "./layers.js";
import { inspectContext, renderInspect, setEditingMode } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { holdMods } from "./settings-panel.js";
import { closeCombinationBuilder, openCombinationBuilder, renderCombinations } from "./combinations.js";
import { closeComboDialog } from "./combo-dialog.js";
import { closeMacroEditor } from "./macros.js";
import { showFlashNeeded } from "./device-sync.js";

function usedOnCurrentLayer(id) {
  return layersUsingId(state.layers, id).includes(state.layer);
}

function unusedOnBoard(id) {
  return layersUsingId(state.layers, id).length === 0;
}

export function visibleOnCurrentLayer(id, draftId) {
  if (draftId && draftId === id) return true;
  if (usedOnCurrentLayer(id)) return true;
  return unusedOnBoard(id);
}

export function renderBehaviors() {
  renderCombinations();
}

export function keyHand(index) {
  return state.keys[index]?.hand === "right" ? "right" : "left";
}

export function draftIsHomeRow() {
  const draft = state.behaviorDraft;
  if (!draft) return false;
  return isHomeRowBehavior(
    {
      id: $("behavior-id")?.value || draft.source?.id || "",
      name: $("behavior-name")?.value || draft.source?.name || "",
      kind: currentBehaviorKind() || draft.source?.kind || "hold-tap",
      triggerPositions: draft.triggerPositions,
    },
    inspectContext()
  );
}

export function holdAssignHint() {
  const using = draftIsHomeRow()
    ? "Indigo = keys using this home-row mod"
    : "Blue = keys using this hold-tap";
  return `Gold = opposite hand. ${using}.`;
}

function behaviorHomeHand(draft) {
  const assigns = (draft?.assignments || []).filter((a) => !a.removed);
  if (assigns.length) {
    const left = assigns.filter((a) => keyHand(a.index) === "left").length;
    return left >= assigns.length / 2 ? "left" : "right";
  }
  const id = $("behavior-id")?.value || draft?.source?.id || "";
  if (/(^hr|right)/i.test(id)) return "right";
  return "left";
}

export function isOppositeTrigger(draft, index) {
  return keyHand(index) !== behaviorHomeHand(draft);
}

export function behaviorClickMode() {
  return document.querySelector('input[name="behavior-mode"]:checked')?.value || "triggers";
}

export function parseHoldTapBinding(text, id) {
  const parts = String(text || "").trim().split(/\s+/);
  if (parts[0] !== `&${id}` || parts.length < 3) return null;
  return { hold: parts[1], tap: parts.slice(2).join(" ") };
}

export function collectAssignments(id, kind = "hold-tap") {
  const out = [];
  if (!id) return out;
  state.layers.forEach((layer, li) => {
    layer.bindings.forEach((b, i) => {
      const text = b.text.trim();
      if (kind === "hold-tap") {
        const parsed = parseHoldTapBinding(text, id);
        if (!parsed) return;
        out.push({ layer: li, index: i, hold: parsed.hold, tap: parsed.tap, removed: false });
        return;
      }
      if (text === `&${id}`) {
        out.push({ layer: li, index: i, hold: "", tap: "", zero: true, removed: false });
      }
    });
  });
  return out;
}

const MORPH_MODS = ["LSFT", "RSFT", "LCTL", "RCTL", "LALT", "RALT", "LGUI", "RGUI"];

function fillMorphMods(selected = ["LSFT"]) {
  const wrap = $("morph-mods");
  if (!wrap) return;
  wrap.replaceChildren();
  for (const name of MORPH_MODS) {
    const lab = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = name;
    box.checked = selected.includes(name);
    lab.append(box, document.createTextNode(` ${name}`));
    wrap.appendChild(lab);
  }
}

function selectedMorphMods() {
  return [...document.querySelectorAll("#morph-mods input:checked")].map((el) => el.value);
}

export function currentBehaviorKind() {
  return $("behavior-type")?.value || "hold-tap";
}

export function syncBehaviorTypeUI() {
  const kind = currentBehaviorKind();
  $("bh-holdtap").hidden = kind !== "hold-tap";
  $("bh-morph").hidden = kind !== "mod-morph";
  $("bh-dance").hidden = kind !== "tap-dance";
  $("behavior-mode").hidden = kind !== "hold-tap";
  $("behavior-keys-pill").hidden = kind !== "hold-tap";
  if (kind !== "hold-tap" && state.behaviorDraft) state.behaviorDraft.placing = true;
}

export function tapGuess(index) {
  const text = currentBindings()[index]?.text ?? "";
  const parts = text.trim().split(/\s+/);
  if (parts[0] === "&trans" || parts[0] === "&none" || !parts[0]) return "";
  if (parts[0] === "&kp" && parts[1]) return parts[1];
  if (parts.length >= 3) return parts[parts.length - 1];
  return "";
}

export function updateBehaviorView() {
  const draft = state.behaviorDraft;
  if (!draft) return;
  $("behavior-keys-pill").textContent =
    behaviorClickMode() === "mods"
      ? `homerow: ${draft.assignments.filter((a) => !a.removed && a.layer === state.layer).length} on this layer`
      : draft.triggerPositions.length
        ? `triggers: ${draft.triggerPositions.length} keys`
        : "triggers: click the board";
  renderBehaviorAssignments();
}

function renderBehaviorAssignments() {
  const wrap = $("behavior-assigns");
  const draft = state.behaviorDraft;
  if (!wrap || !draft) return;
  wrap.replaceChildren();
  const allLayers = $("behavior-all-layers")?.checked;
  const rows = draft.assignments.filter((a) => !a.removed && (allLayers || a.layer === state.layer));
  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "assign-empty";
    empty.textContent = "None on this layer. Use Add below, then click the key on the board.";
    wrap.appendChild(empty);
  }
  for (const a of rows) {
    const row = document.createElement("div");
    row.className = "assign-row";
    const layerName = state.layers[a.layer]?.id.replace(/_layer$/, "") || a.layer;
    const pos = document.createElement("div");
    pos.className = "pos";
    pos.textContent = allLayers ? `${layerName} P${a.index}` : `P${a.index}`;
    const hold = document.createElement("select");
    for (const [id, label] of holdMods()) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = label;
      if (id === a.hold) opt.selected = true;
      hold.appendChild(opt);
    }
    if (!holdMods().some(([id]) => id === a.hold)) {
      const opt = document.createElement("option");
      opt.value = a.hold;
      opt.textContent = a.hold;
      opt.selected = true;
      hold.appendChild(opt);
    }
    hold.addEventListener("change", () => {
      a.hold = hold.value;
    });
    const tap = document.createElement("input");
    tap.type = "text";
    tap.value = a.tap;
    tap.addEventListener("input", () => {
      a.tap = tap.value.trim();
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      a.removed = true;
      updateBehaviorView();
      renderKeyboard();
    });
    row.append(pos, hold, tap, rm);
    wrap.appendChild(row);
  }
}

export function openBehaviorEditor(behavior) {
  if (!behavior) {
    openCombinationBuilder(null);
    return;
  }
  if (state.comboDraft) closeComboDialog();
  if (state.macroDraft) closeMacroEditor();
  if (state.combinationDraft) closeCombinationBuilder();
  const isNew = !behavior;
  const id = isNew ? "" : behavior.id;
  state.behaviorDraft = {
    source: behavior || null,
    isNew,
    clickMode: "triggers",
    placing: false,
    triggerPositions: isNew ? [] : [...(behavior.triggerPositions || [])],
    assignments: collectAssignments(id, isNew ? "hold-tap" : behavior.kind),
  };
  state.behaviorDraft.triggerPositions = state.behaviorDraft.triggerPositions.filter((i) =>
    isOppositeTrigger(state.behaviorDraft, i)
  );
  $("behavior-title").textContent = isNew ? "New behavior" : `Edit &${behavior.id}`;
  $("behavior-type").value = isNew ? "hold-tap" : behavior.kind === "other" ? "hold-tap" : behavior.kind;
  $("behavior-type").disabled = !isNew && behavior.kind === "other";
  $("behavior-id").value = id;
  $("behavior-id").disabled = !isNew && behavior.kind === "other";
  $("behavior-name").value = isNew ? "" : behavior.name;
  $("morph-default").value = isNew ? "&kp DOT" : behavior.bindingList?.[0] || "&kp DOT";
  $("morph-held").value = isNew ? "&kp COMMA" : behavior.bindingList?.[1] || "&kp COMMA";
  $("dance-1").value = isNew ? "&kp N1" : behavior.bindingList?.[0] || "&kp N1";
  $("dance-2").value = isNew ? "&kp N2" : behavior.bindingList?.[1] || "&kp N2";
  $("dance-term").value = String(isNew ? 200 : behavior.tappingTerm || 200);
  fillMorphMods(isNew ? ["LSFT"] : behavior.mods?.length ? behavior.mods : ["LSFT"]);
  $("morph-mask").checked = isNew ? true : !(behavior.keepMods && behavior.keepMods.length);
  syncBehaviorTypeUI();
  $("behavior-flavor").value = isNew ? "balanced" : behavior.flavor || "balanced";
  $("behavior-term").value = String(isNew ? state.settings.tappingTerm : behavior.tappingTerm || state.settings.tappingTerm);
  $("behavior-quick").value = String(isNew ? 175 : behavior.quickTap ?? 175);
  $("behavior-idle").value = String(isNew ? 150 : behavior.priorIdle ?? 150);
  $("behavior-on-release").checked = isNew ? true : !!behavior.holdOnRelease;
  $("behavior-delete").hidden = isNew;
  const triggerRadio = document.querySelector('input[name="behavior-mode"][value="triggers"]');
  if (triggerRadio) triggerRadio.checked = true;
  if ($("behavior-all-layers")) $("behavior-all-layers").checked = false;
  state.behaviorDraft.placing = false;
  $("behavior-place")?.closest(".add-row")?.classList.remove("placing");
  $("behavior-editor").hidden = false;
  $("combo-pick-hint").hidden = false;
  $("combo-pick-hint").textContent = holdAssignHint();
  if ($("behavior-add-tap")) $("behavior-add-tap").value = "";
  setEditingMode();
  state.selected = new Set();
  updateBehaviorView();
  renderKeyboard();
  renderBehaviors();
}

export function closeBehaviorEditor() {
  state.behaviorDraft = null;
  $("behavior-editor").hidden = true;
  if (!state.comboDraft && !state.macroDraft) {
    $("combo-pick-hint").hidden = true;
  }
  setEditingMode();
  renderKeyboard();
  renderBehaviors();
}

export function slugBehaviorId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^&/, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function saveBehaviorEditor() {
  const draft = state.behaviorDraft;
  if (!draft) return;
  const id = slugBehaviorId($("behavior-id").value);
  if (!id) {
    setStatus("Behavior needs a label, e.g. hml.");
    return;
  }
  if (draft.isNew && state.behaviors.some((b) => !b.deleted && b.id === id)) {
    setStatus(`&${id} already exists.`);
    return;
  }
  const kind = currentBehaviorKind();
  const mods = selectedMorphMods();
  const fields = {
    id,
    name: slugBehaviorId($("behavior-name").value) || id,
    kind,
    compatible:
      kind === "mod-morph"
        ? "zmk,behavior-mod-morph"
        : kind === "tap-dance"
          ? "zmk,behavior-tap-dance"
          : "zmk,behavior-hold-tap",
    tappingTerm: Number(kind === "tap-dance" ? $("dance-term").value : $("behavior-term").value) || (kind === "tap-dance" ? 200 : state.settings.tappingTerm),
    quickTap: Number($("behavior-quick").value) || 0,
    priorIdle: Number($("behavior-idle").value) || 0,
    flavor: $("behavior-flavor").value || "balanced",
    bindings: "<&kp>, <&kp>",
    bindingList:
      kind === "mod-morph"
        ? [$("morph-default").value.trim() || "&kp DOT", $("morph-held").value.trim() || "&kp COMMA"]
        : kind === "tap-dance"
          ? [$("dance-1").value.trim() || "&kp N1", $("dance-2").value.trim() || "&kp N2"]
          : ["&kp", "&kp"],
    mods,
    keepMods: $("morph-mask").checked ? [] : mods,
    triggerPositions: [...draft.triggerPositions].sort((a, b) => a - b),
    holdOnRelease: $("behavior-on-release").checked,
  };
  if (draft.isNew) {
    state.behaviors.push({ ...fields, added: true, deleted: false, edited: false });
  } else {
    Object.assign(draft.source, fields);
    if (!draft.source.added) draft.source.edited = true;
  }
  applyBehaviorAssignments(id, draft.assignments);
  setDirty(true);
  closeBehaviorEditor();
  renderPalette();
  showFlashNeeded("behavior", id, { created: !!draft.isNew });
}

export function applyBehaviorAssignments(id, assignments) {
  for (const a of assignments) {
    const layer = state.layers[a.layer]?.bindings;
    if (!layer?.[a.index]) continue;
    if (a.removed) {
      if (a.zero) {
        if (layer[a.index].text.trim() === `&${id}`) layer[a.index].text = "&trans";
      } else {
        const cur = parseHoldTapBinding(layer[a.index].text, id);
        if (cur) layer[a.index].text = `&kp ${a.tap || cur.tap}`;
      }
      continue;
    }
    if (a.zero) {
      layer[a.index].text = `&${id}`;
      continue;
    }
    if (!a.hold || !a.tap) continue;
    layer[a.index].text = `&${id} ${a.hold} ${a.tap}`;
  }
}

export function deleteBehavior(behavior) {
  if (!behavior) return;
  const used = state.layers.some((layer) =>
    layer.bindings.some((b) => b.text.trim().startsWith(`&${behavior.id} `) || b.text.trim() === `&${behavior.id}`)
  );
  if (used && !window.confirm(`&${behavior.id} is used on the keymap. Delete it anyway?`)) return;
  behavior.deleted = true;
  setDirty(true);
  // Marking the behavior deleted doesn't touch the keys that reference it -
  // without this, &id (or &id HOLD TAP) stays literally bound, so the
  // hold-tap tint and the orphaned reference both survive (and come right
  // back on reload, since nothing about the keymap actually changed).
  for (const layer of state.layers) {
    for (const binding of layer.bindings) {
      const text = binding.text.trim();
      if (text === `&${behavior.id}`) {
        binding.text = "&trans";
        continue;
      }
      const parsed = parseHoldTapBinding(text, behavior.id);
      if (parsed) binding.text = `&kp ${parsed.tap}`;
    }
  }
  if (state.combinationDraft?.source?.item === behavior) closeCombinationBuilder();
  else closeBehaviorEditor();
  renderPalette();
  renderKeyboard();
  renderInspect();
  renderCombinations();
  showFlashNeeded("params", `&${behavior.id}`, { created: false });
}

function addAssignmentOnKey(index, hold, tap) {
  const draft = state.behaviorDraft;
  if (!draft) return;
  const existing = draft.assignments.find((a) => a.layer === state.layer && a.index === index);
  const zero = !hold && !tap;
  if (existing) {
    existing.removed = false;
    existing.hold = hold;
    existing.tap = tap;
    existing.zero = zero;
  } else {
    draft.assignments.push({ layer: state.layer, index, hold, tap, zero, removed: false });
  }
  draft.placing = false;
  $("behavior-place")?.closest(".add-row")?.classList.remove("placing");
  if ($("behavior-add-tap")) $("behavior-add-tap").value = tap;
  $("behavior-place-hint").textContent = `Added ${hold} + ${tap} on P${index}. Save behavior to keep it.`;
  updateBehaviorView();
  renderKeyboard();
}

export function toggleBehaviorKey(index) {
  const draft = state.behaviorDraft;
  if (!draft) return;
  const kind = currentBehaviorKind();
  if (kind === "mod-morph" || kind === "tap-dance") {
    addAssignmentOnKey(index, "", "");
    const row = draft.assignments.find((a) => a.layer === state.layer && a.index === index);
    if (row) row.zero = true;
    return;
  }
  if (draft.placing || behaviorClickMode() === "mods") {
    if (draft.placing) {
      const hold = $("behavior-add-hold")?.value || "LGUI";
      const typed = $("behavior-add-tap")?.value.trim();
      const tap = typed || tapGuess(index);
      addAssignmentOnKey(index, hold, tap);
      return;
    }
    const existing = draft.assignments.find((a) => a.layer === state.layer && a.index === index && !a.removed);
    if (existing) existing.removed = true;
    else {
      const hold = $("behavior-add-hold")?.value || "LGUI";
      addAssignmentOnKey(index, hold, tapGuess(index));
      return;
    }
    state.selected = new Set(
      draft.assignments.filter((a) => !a.removed && a.layer === state.layer).map((a) => a.index)
    );
    updateBehaviorView();
    renderKeyboard();
    return;
  }
  if (!isOppositeTrigger(draft, index)) {
    setStatus("That key is on the same hand as the mods. Use Place on key to assign a hold, or click the opposite hand for triggers.");
    return;
  }
  const pos = draft.triggerPositions;
  const at = pos.indexOf(index);
  if (at >= 0) pos.splice(at, 1);
  else pos.push(index);
  pos.sort((a, b) => a - b);
  updateBehaviorView();
  renderKeyboard();
}

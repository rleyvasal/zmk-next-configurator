import { bindingLabel, comboTitle } from "../keymap/keymap.js";
import {
  capabilitySupportsComboSuppression,
  deleteRuntimeCombo,
  nextRuntimeComboId,
  upsertRuntimeCombo,
} from "../connection/runtime-draft.js";
import { comboDeleteLivePlan } from "../connection/runtime-display.js";
import { $, state } from "./state.js";
import { setDirty, setStatus } from "./chrome.js";
import { renderInspect, setEditingMode } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { commitRuntimeDraftLive, isUnsafeLiveComboBinding } from "./live.js";
import {
  announceSavedCombination,
  closeCombinationBuilder,
  comboKeyCaption,
  deleteCombinationItem,
  openCombinationBuilder,
  renderCombos,
} from "./combinations.js";
import { closeBehaviorEditor } from "./behaviors.js";
import { closeMacroEditor } from "./macros.js";
import { clearFlashNotice, showFlashNeeded } from "./device-sync.js";
import { runtimeEncodeOpts } from "./runtime-apply.js";
import { getLayerPicker, setLayerPicker } from "./layer-picker.js";

export function deleteCurrentCombination() {
  const source = state.combinationDraft?.source;
  if (!source?.item) {
    closeCombinationBuilder();
    return;
  }
  deleteCombinationItem({ type: source.type, source: source.item, title: source.item.id });
  closeCombinationBuilder();
}

function slugComboId(name, positions) {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  if (slug) return slug.startsWith("combo_") ? slug : `combo_${slug}`;
  return `combo_${positions.join("_")}`;
}

export function updateComboDialogView() {
  const draft = state.comboDraft;
  if (!draft) return;
  const labels = draft.positions.map(comboKeyCaption);
  $("combo-keys-pill").textContent = draft.positions.length
    ? `keys: ${labels.join(" + ")}`
    : "keys: click the board";
  $("combo-output-preview").textContent = bindingLabel($("combo-binding").value || "");
}

export function openComboDialog(combo) {
  openCombinationBuilder(combo ? { type: "combo", item: combo } : null);
}

function openComboDialogLegacy(combo) {
  if (state.behaviorDraft) closeBehaviorEditor();
  if (state.macroDraft) closeMacroEditor();
  const isNew = !combo;
  const positions = isNew ? [...state.selected].sort((a, b) => a - b) : [...combo.positions];
  state.comboDraft = {
    source: combo || null,
    isNew,
    positions,
  };
  $("combo-dialog-title").textContent = isNew ? "New combo" : "Edit combo";
  $("combo-name").value = isNew ? "" : comboTitle(combo);
  $("combo-binding").value = isNew ? "&kp ESC" : combo.binding;
  $("combo-timeout").value = String(isNew ? state.settings.comboTimeout : combo.timeout || state.settings.comboTimeout);
  setLayerPicker($("combo-layers"), isNew ? [state.layer] : combo.layers, () => updateComboDialogView());
  $("combo-delete").hidden = isNew || !!combo.guarded;
  $("combo-save").disabled = !!combo?.guarded;
  $("combo-name").disabled = !!combo?.guarded;
  $("combo-binding").disabled = !!combo?.guarded;
  $("combo-editor").hidden = false;
  $("combo-pick-hint").hidden = false;
  $("combo-pick-hint").textContent = "Click keys on the board to add or remove them from this combo.";
  setEditingMode();
  updateComboDialogView();
  state.selected = new Set(positions);
  renderKeyboard();
  renderCombos();
}

export function closeComboDialog() {
  state.comboDraft = null;
  $("combo-editor").hidden = true;
  $("combo-pick-hint").hidden = true;
  setEditingMode();
  renderKeyboard();
  renderCombos();
}

export async function saveComboDialog() {
  const draft = state.comboDraft;
  if (!draft || draft.source?.guarded) {
    closeComboDialog();
    return;
  }
  const positions = [...new Set(draft.positions)].sort((a, b) => a - b);
  if (positions.length < 2) {
    setStatus("A combo needs at least two keys. Click them on the board.");
    return;
  }
  const binding = $("combo-binding").value.trim();
  if (!binding.startsWith("&")) {
    setStatus("Output must be a binding, e.g. &kp ESC.");
    return;
  }
  const layers = getLayerPicker($("combo-layers"));
  const timeout = Number($("combo-timeout").value) || state.settings.comboTimeout;
  const name = $("combo-name").value.trim();
  if (draft.isNew) {
    state.combos.push({
      id: slugComboId(name, positions),
      positions,
      binding,
      layers,
      timeout,
      slowRelease: false,
      guarded: false,
      added: true,
      deleted: false,
    });
  } else {
    const c = draft.source;
    if (name) c.id = slugComboId(name, positions);
    c.positions = positions;
    c.binding = binding;
    c.layers = layers;
    c.timeout = timeout;
    if (!c.added) c.edited = true;
  }
  setDirty(true);
  closeComboDialog();
  const saved = state.combos.find((c) => !c.deleted && c.id === slugComboId(name, positions));
  await announceSavedCombination("combo", saved, { created: !!draft.isNew });
}

// Recovery combos are deliberately position-only with no dependency on
// runtime state, so they still work if the keyboard wedges. Deleting one
// live removes that safety net until "Restore stock" or a reflash brings it
// back - worth a stronger warning than an ordinary stock combo like the log
// dump, which just deletes like any other combo.
function isRecoveryComboBinding(text) {
  return /sys_reset|bootloader|&rst\b|&reset\b/i.test(String(text || ""));
}

export async function deleteCombo(combo) {
  if (!combo || combo.guarded) return;
  const unsafe = isUnsafeLiveComboBinding(combo.binding);
  if (state.runtime && unsafe && isRecoveryComboBinding(combo.binding)) {
    if (
      !window.confirm(
        `${comboTitle(combo)} is a last-resort recovery combo with no dependency on runtime state, so it still works if the keyboard wedges. Deleting it live removes that safety net until you use "Restore stock" or reflash. This only affects whatever combo actually occupies these positions in your currently loaded file - if that doesn't match what's flashed, nothing will happen. Delete anyway?`
      )
    ) {
      setStatus("Delete cancelled.");
      return;
    }
  }
  combo.deleted = true;
  setDirty(true);
  if (state.combinationDraft?.source?.item === combo) closeCombinationBuilder();
  else if (state.comboDraft) closeComboDialog();
  else {
    renderKeyboard();
    renderCombos();
    renderInspect();
  }
  if (!state.runtime) {
    clearFlashNotice();
    setStatus(`${comboTitle(combo)} deleted. Connect to remove it from the keyboard.`);
    return;
  }
  const live = await applyComboDeletionLive(combo);
  if (live.skipped === "unsupported-suppress") {
    showFlashNeeded("params", comboTitle(combo), { created: false });
    return;
  }
  if (live.error && !live.changed) {
    setStatus(live.error);
    return;
  }
  if (live.pending) {
    setStatus(`${comboTitle(combo)} saved. Lift all keys so the keyboard can drop it.`);
    return;
  }
  setStatus(
    live.ok
      ? `${comboTitle(combo)} deleted and is no longer active on the keyboard.`
      : live.changed
        ? `${comboTitle(combo)} deleted locally, but removing it from the keyboard failed${live.error ? `: ${live.error}` : ""}.`
        : `${comboTitle(combo)} deleted.`
  );
}

async function applyComboDeletionLive(combo) {
  const plan = comboDeleteLivePlan(combo, {
    draft: state.runtime.draft,
    capabilities: state.runtime.capabilities,
  });
  let draft = state.runtime.draft;
  let changed = false;
  for (const overlayId of plan.overlayIds || (plan.overlayId != null ? [plan.overlayId] : [])) {
    try {
      draft = deleteRuntimeCombo(draft, overlayId);
      changed = true;
    } catch {
      // Already gone from the draft - still try suppress if needed.
    }
  }
  if (plan.suppress) {
    if (!capabilitySupportsComboSuppression(state.runtime.capabilities)) {
      state.runtime.draft = draft;
      return { ok: false, changed, skipped: "unsupported-suppress" };
    }
    try {
      draft = upsertRuntimeCombo(
        draft,
        {
          id: nextRuntimeComboId(draft),
          selectedPositions: combo.positions,
          timeoutMs: Number(combo.timeout) || 50,
          layers: combo.layers,
          output: { suppressCompiled: true },
        },
        state.runtime.capabilities,
        runtimeEncodeOpts()
      );
      changed = true;
    } catch (error) {
      return { ok: false, changed, error: error.message };
    }
  }
  state.runtime.draft = draft;
  if (!changed) return { ok: true, changed: false };
  const live = await commitRuntimeDraftLive(draft);
  return {
    ok: !!live.ok,
    pending: !!live.pending,
    changed: true,
    error: live.ok ? "" : live.error?.message || String(live.error || ""),
  };
}

export function toggleComboKey(index) {
  if (!state.comboDraft || state.comboDraft.source?.guarded) return;
  const pos = state.comboDraft.positions;
  const at = pos.indexOf(index);
  if (at >= 0) pos.splice(at, 1);
  else pos.push(index);
  pos.sort((a, b) => a - b);
  state.selected = new Set(pos);
  updateComboDialogView();
  renderKeyboard();
}

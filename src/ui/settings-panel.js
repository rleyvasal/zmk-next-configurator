import { setLabelOs } from "../keymap/keymap.js";
import { EMPTY_BINDING } from "./palette.js";
import { holdModChoices, inspectModChoices, saveSettings } from "../core/settings.js";
import { $, state } from "./state.js";
import { renderInspect } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { renderCombos } from "./combinations.js";
import { renderBehaviors } from "./behaviors.js";
import { renderMacros } from "./macros.js";

export function emptyBinding() {
  return state.settings?.emptyBinding || state.emptyBinding || EMPTY_BINDING;
}

export function holdMods() {
  return holdModChoices(state.settings.os);
}

export function inspectMods() {
  return inspectModChoices(state.settings.os);
}

export function applySettingsToUi() {
  setLabelOs(state.settings.os);
  state.emptyBinding = state.settings.emptyBinding;
  document.body.classList.toggle("hide-positions", !state.settings.showPositions);
  document.body.classList.toggle("hide-colors", !state.settings.showColors);
  document.body.classList.toggle("hide-combo-pairs", !state.settings.showComboPairs);
  if ($("color-legend")) $("color-legend").hidden = !state.settings.showColors;
  syncSettingsForm();
}

function syncSettingsForm() {
  const s = state.settings;
  if ($("set-os")) $("set-os").value = s.os;
  if ($("set-empty")) $("set-empty").value = s.emptyBinding;
  if ($("set-positions")) $("set-positions").checked = !!s.showPositions;
  if ($("set-colors")) $("set-colors").checked = !!s.showColors;
  if ($("set-combo-pairs")) $("set-combo-pairs").checked = !!s.showComboPairs;
  if ($("set-tapping")) $("set-tapping").value = String(s.tappingTerm);
  if ($("set-combo-timeout")) $("set-combo-timeout").value = String(s.comboTimeout);
  if ($("set-confirm-apply")) $("set-confirm-apply").checked = !!s.confirmApply;
}

export function commitSettings(partial) {
  state.settings = saveSettings({ ...state.settings, ...partial });
  applySettingsToUi();
  fillHoldSelects();
  renderPalette();
  renderKeyboard();
  renderInspect(true);
  renderBehaviors();
  renderMacros();
  renderCombos();
}

// Settings for the whole keyboard: a pop-up under the header gear. (The
// drawer at the bottom is for keys.)
export function settingsOpen() {
  return !!$("settings") && !$("settings").hidden;
}

export function openSettings() {
  syncSettingsForm();
  $("settings").hidden = false;
  $("settings-open")?.setAttribute("aria-expanded", "true");
}

export function closeSettings() {
  if ($("settings")) $("settings").hidden = true;
  $("settings-open")?.setAttribute("aria-expanded", "false");
}

export function fillHoldSelects() {
  const sel = $("behavior-add-hold");
  if (!sel) return;
  const prev = sel.value;
  sel.replaceChildren();
  for (const [id, label] of holdMods()) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = label;
    sel.appendChild(opt);
  }
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  else sel.value = holdMods()[0][0];
}

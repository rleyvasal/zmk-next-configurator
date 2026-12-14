import { extractMacroTapTokens, prettyMacroToken } from "../keymap/keymap.js";
import { deleteRuntimeObject, runtimeObjectReferences } from "../connection/runtime-draft.js";
import { $, state } from "./state.js";
import { setDirty, setStatus } from "./chrome.js";
import { setEditingMode } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { commitRuntimeDraftLive } from "./live.js";
import { assignBinding } from "./edits.js";
import {
  announceSavedCombination,
  closeCombinationBuilder,
  openCombinationBuilder,
  renderCombinations,
} from "./combinations.js";
import { slugBehaviorId } from "./behaviors.js";
import { showFlashNeeded } from "./device-sync.js";

export function renderMacros() {
  renderCombinations();
}

function renderMacroSteps() {
  const wrap = $("macro-steps");
  const draft = state.macroDraft;
  if (!wrap || !draft) return;
  wrap.replaceChildren();
  $("macro-pill").textContent = `${draft.steps.length} step${draft.steps.length === 1 ? "" : "s"}`;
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
      if (step.kind === "pause") step.keys = "";
      if (step.kind === "wait" && !/^\d+$/.test(step.keys)) step.keys = "100";
      renderMacroSteps();
    });
    const keys = document.createElement("input");
    keys.type = "text";
    keys.placeholder = step.kind === "pause" ? "—" : step.kind === "wait" ? "100" : "&kp LGUI";
    keys.value = step.keys || "";
    keys.disabled = step.kind === "pause";
    keys.addEventListener("focus", () => {
      draft.stepIndex = i;
      renderMacroSteps();
    });
    keys.addEventListener("input", () => {
      step.keys = keys.value;
      updateMacroHint();
      renderKeyboard();
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      draft.steps.splice(i, 1);
      if (draft.stepIndex >= draft.steps.length) draft.stepIndex = Math.max(0, draft.steps.length - 1);
      renderMacroSteps();
    });
    row.append(kind, keys, rm);
    wrap.appendChild(row);
  });
  updateMacroHint();
  renderKeyboard();
}

function updateMacroHint() {
  const hint = $("combo-pick-hint");
  if (!hint || !state.macroDraft) return;
  const tokens = extractMacroTapTokens(state.macroDraft.steps).map(prettyMacroToken);
  const mid = slugBehaviorId($("macro-id")?.value || "") || state.macroDraft.source?.id;
  const bind = mid ? `&${mid}` : "this macro";
  hint.textContent = tokens.length
    ? `Light blue = ${tokens.join(", ")} — the key this macro types. Click a key to bind ${bind} there.`
    : `Click a key on the board to bind ${bind} there. Palette fills the selected step.`;
}

export function openMacroEditor(macro) {
  openCombinationBuilder(macro ? { type: "macro", item: macro } : null);
}

export function closeMacroEditor() {
  state.macroDraft = null;
  $("macro-editor").hidden = true;
  if (!state.comboDraft && !state.behaviorDraft) {
    $("combo-pick-hint").hidden = true;
  }
  setEditingMode();
  renderMacros();
  renderKeyboard();
}

export function addMacroStep(kind) {
  const draft = state.macroDraft;
  if (!draft) return;
  const step =
    kind === "pause"
      ? { kind: "pause", keys: "" }
      : kind === "wait"
        ? { kind: "wait", keys: "100" }
        : { kind, keys: "&kp A" };
  draft.steps.push(step);
  draft.stepIndex = draft.steps.length - 1;
  renderMacroSteps();
  renderKeyboard();
}

export async function saveMacroEditor() {
  const draft = state.macroDraft;
  if (!draft) return;
  const id = slugBehaviorId($("macro-id").value);
  if (!id) {
    setStatus("Macro needs a label, e.g. mac_lock.");
    return;
  }
  if (draft.isNew && state.macros.some((m) => !m.deleted && m.id === id)) {
    setStatus(`&${id} already exists.`);
    return;
  }
  const waitRaw = $("macro-wait").value.trim();
  const fields = {
    id,
    name: slugBehaviorId($("macro-name").value) || id,
    waitMs: waitRaw === "" ? null : Number(waitRaw),
    steps: draft.steps.map((s) => ({ kind: s.kind, keys: s.keys })),
  };
  if (draft.isNew) state.macros.push({ ...fields, added: true, deleted: false, edited: false });
  else {
    Object.assign(draft.source, fields);
    if (!draft.source.added) draft.source.edited = true;
  }
  setDirty(true);
  closeMacroEditor();
  renderPalette();
  const saved = state.macros.find((m) => !m.deleted && m.id === id);
  await announceSavedCombination("macro", saved, { created: !!draft.isNew });
}

export async function deleteMacro(macro) {
  if (!macro) return;
  const used = state.layers.some((layer) =>
    layer.bindings.some((b) => b.text.trim() === `&${macro.id}`)
  );
  if (used && !window.confirm(`&${macro.id} is used on the keymap. Delete it anyway?`)) return;
  macro.deleted = true;
  setDirty(true);
  if (state.combinationDraft?.source?.item === macro) closeCombinationBuilder();
  else closeMacroEditor();
  renderPalette();
  // Only a macro created fresh via Runtime Config (macro.added) can actually
  // be removed live by omitting it from the next snapshot - a stock macro
  // compiled into the original keymap source can't be un-compiled either way.
  if (state.runtime && macro.added) {
    if (macro.runtimeObjectId != null) {
      const refs = runtimeObjectReferences(state.runtime.draft, macro.runtimeObjectId, state.runtime.capabilities);
      if (refs.combos.length) {
        setStatus(
          `&${macro.id} deleted locally, but combo ${refs.combos.map((c) => c.id).join(", ")} still uses it on the keyboard. Delete that combo first, then remove &${macro.id}.`
        );
        return;
      }
      try {
        state.runtime.draft = deleteRuntimeObject(state.runtime.draft, macro.runtimeObjectId, {
          capabilities: state.runtime.capabilities,
        });
      } catch {
        // Already gone from the draft - nothing left to push.
      }
      const live = await commitRuntimeDraftLive(state.runtime.draft);
      setStatus(
        live.ok
          ? `&${macro.id} deleted and removed from the keyboard.`
          : `&${macro.id} deleted locally, but removing it from the keyboard failed${live.error?.message ? `: ${live.error.message}` : ""}.`
      );
    } else {
      setStatus(`&${macro.id} deleted.`);
    }
  } else {
    showFlashNeeded("params", `&${macro.id}`, { created: false });
  }
}

export function placeMacroOnKey(index) {
  const id = slugBehaviorId($("macro-id").value) || state.macroDraft?.source?.id;
  if (!id) {
    setStatus("Set a macro label first, then click a key.");
    return;
  }
  assignBinding(index, `&${id}`);
}

export function fillMacroStepFromPalette(text) {
  const draft = state.macroDraft;
  if (!draft?.steps.length) return;
  const i = Math.min(draft.stepIndex || 0, draft.steps.length - 1);
  const step = draft.steps[i];
  if (step.kind === "pause") return;
  if (step.kind === "wait") {
    step.keys = text.replace(/\D/g, "") || step.keys;
  } else {
    step.keys = step.keys ? `${step.keys} ${text}` : text;
  }
  renderMacroSteps();
  renderKeyboard();
}

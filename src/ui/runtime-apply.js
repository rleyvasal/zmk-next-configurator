import { KINDS } from "./kinds.js";
import {
  bindingTextFromAction,
  capabilitySupportsComboSuppression,
  createRuntimeDraft,
  findRuntimeObject,
  nextRuntimeComboId,
  replaceDraftKeymapOverrides,
  RuntimeDraftError,
  runtimeIssuesFromDraftError,
  runtimeResourceOverLimit,
  runtimeResourceRows,
  runtimeResourceUsage,
  stockPositionsToSelectedIndexes,
  supportedRuntimeEditorTypes,
  upsertRuntimeCombo,
} from "../connection/runtime-draft.js";
import {
  comboDeleteLivePlan,
  isLiveRuntimeCombo,
  runtimeOverlayCounts,
} from "../connection/runtime-display.js";
import { encodeRuntimeSnapshot, RuntimeValidationError } from "../connection/runtime-config.js";
import { importKeymapRuntimeObjects } from "../connection/runtime-import.js";
import { runtimeOverlayIsLive, waitForRuntimeStatus } from "../connection/runtime-activation.js";
import { $, state } from "./state.js";
import { setStatus, setStudioLabel, updateStudioButtons } from "./chrome.js";
import { selectLayer, selectOnly } from "./layers.js";
import { prettyBindingLabel, renderInspect } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import {
  commitRuntimeDraftLive,
  enqueueRuntimeWrite,
  liveComboImports,
  startRuntimeIdleWatch,
  stopRuntimeIdleWatch,
} from "./live.js";
import {
  addCompiledComboSuppressions,
  comboKeyCaption,
  rememberRuntimeImportIds,
  renderCombinations,
} from "./combinations.js";
import {
  applyActiveRuntimeToEditor,
  isFlashRequiredReason,
  showFlashNeededForBinding,
  studioEncodeLayers,
  studioLayerIndex,
  updateFlashBanner,
} from "./device-sync.js";
import {
  compiledBindingTextsForDeviceLayers,
  rememberStockBindings,
  runtimeEditorLayers,
} from "./connection.js";

export async function applyRuntimeAll() {
  if (!state.studio || !state.runtime) return;
  if (!state.stockBindingTexts.size) rememberStockBindings();
  const { editorLayers, deviceLayerIds, skipped } = runtimeEditorLayers();
  if (!editorLayers.length) {
    setStatus("No editor layers are present in this firmware. Download the keymap and flash to add them.");
    return;
  }

  let draft;
  let comboImportSkipped = [];
  try {
    draft = replaceDraftKeymapOverrides({
      snapshot: state.runtime.snapshot,
      capabilities: state.runtime.capabilities,
      editorLayers,
      deviceLayerIds,
      behaviors: state.studio.behaviors,
      studioLayers: studioEncodeLayers(),
      compiledBindingTexts: compiledBindingTextsForDeviceLayers(deviceLayerIds),
    });
    const live = liveComboImports();
    if (live.macros.length || live.combos.length) {
      const imported = importKeymapRuntimeObjects({
        snapshot: draft,
        capabilities: state.runtime.capabilities,
        macros: live.macros,
        combos: live.combos,
        behaviors: [],
        studioBehaviors: state.studio.behaviors,
        studioLayers: studioEncodeLayers(),
      });
      if (imported.skipped.length && !imported.imported.length) {
        throw new RuntimeDraftError(
          imported.skipped.map((item) => `${item.kind} ${item.id}: ${item.reason}`).join("; "),
          imported.skipped
        );
      }
      // A partial skip (some items imported, some not) doesn't throw above,
      // so without capturing this it would otherwise vanish silently once
      // `imported` goes out of scope - the exact way the combo/macro bug got
      // missed after a fully "successful" Apply.
      const suppression = addCompiledComboSuppressions(imported.draft, live.combos);
      comboImportSkipped = [...(imported.skipped || []), ...suppression.skipped];
      if (suppression.skipped.length) {
        throw new RuntimeDraftError(
          suppression.skipped.map((item) => `${item.kind} ${item.id}: ${item.reason}`).join("; "),
          suppression.skipped
        );
      }
      draft = suppression.draft;
      rememberRuntimeImportIds(imported.imported, { macros: live.macros, combos: live.combos });
    }
    const local = state.runtime.draft;
    for (const object of local?.runtimeObjects || []) {
      if (!draft.runtimeObjects.some((item) => item.id === object.id)) {
        draft.runtimeObjects.push(object);
      }
    }
    for (const combo of local?.combos || []) {
      const objectId = combo.output?.runtimeObjectId;
      if (objectId && !findRuntimeObject(draft, objectId)) continue;
      if (draft.combos.some((item) => item.id === combo.id)) continue;
      draft.combos.push(combo);
    }
    if (capabilitySupportsComboSuppression(state.runtime.capabilities)) {
      for (const combo of state.combos) {
        if (!combo.deleted || combo.added || combo.guarded) continue;
        const plan = comboDeleteLivePlan(combo, {
          draft,
          capabilities: state.runtime.capabilities,
        });
        if (!plan.suppress) continue;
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
      }
    }
    for (const combo of draft.combos) {
      const objectId = combo.output?.runtimeObjectId;
      if (objectId && !findRuntimeObject(draft, objectId)) {
        throw new RuntimeDraftError(`Combo ${combo.id} output runtime object ${objectId} is not in this snapshot`);
      }
      if (
        !combo.output?.runtimeObjectId &&
        !combo.output?.compiledBehavior &&
        !combo.output?.suppressCompiled
      ) {
        throw new RuntimeDraftError(`Combo ${combo.id} has no output action`);
      }
    }
    encodeRuntimeSnapshot({ ...draft, generation: 0 });
    state.runtime.draft = createRuntimeDraft(draft);
  } catch (error) {
    if (error instanceof RuntimeDraftError) {
      const first = error.issues?.[0];
      if (first?.text && isFlashRequiredReason(first.reason)) {
        showFlashNeededForBinding(first.text, first.reason);
      }
      presentRuntimeIssues(runtimeIssuesFromDraftError(error), error.message);
      return;
    }
    throw error;
  }
  const skippedBindings = draft.skippedBindings || [];
  if (!draft.keymapOverrides.length && !draft.runtimeObjects.length && !draft.combos.length) {
    setStatus(
      state.dirty
        ? "That edit did not produce a Running Configuration overlay (it still matches the compiled keymap, or it cannot be encoded live). Change a normal key, then Apply immediately — do not Connect first."
        : "Nothing to save: every key already matches the compiled keymap. Click a key, assign a different letter from the palette, then Apply. Do not Connect until after you see generation 1."
    );
    renderCombinations();
    return;
  }

  const usage = runtimeResourceUsage(draft);
  const over = runtimeResourceOverLimit(usage, state.runtime.capabilities);
  const rows = runtimeResourceRows(usage, state.runtime.capabilities)
    .map((row) => `${row.label} ${row.used}${row.limit == null ? "" : `/${row.limit}`}`)
    .join(", ");
  const prompt =
    "Save one complete Running Configuration snapshot to the keyboard? It will persist through reboot and activate only when the keyboard is idle." +
    `\n\nResource use: ${rows}.` +
    (over ? `\n\nThis draft exceeds firmware limits: ${over}` : "") +
    (skipped.length
      ? `\n\n${skipped.join(", ")} cannot be added live and will remain editor-only. Download and flash to add ${skipped.length === 1 ? "it" : "them"}.`
      : "") +
    (skippedBindings.length
      ? `\n\n${skippedBindings.length} key${skippedBindings.length === 1 ? "" : "s"} stay firmware-compiled because Studio cannot encode them live (mouse-move/scroll, custom behaviors such as &host_log_dump, …).`
      : "") +
    (comboImportSkipped.length
      ? `\n\n${comboImportSkipped.length} combo/macro item${comboImportSkipped.length === 1 ? "" : "s"} could not be added: ${comboImportSkipped.map((item) => `${item.kind} ${item.id} (${item.reason})`).join("; ")}.`
      : "");
  if (
    (state.settings.confirmApply || skipped.length || skippedBindings.length || comboImportSkipped.length || over) &&
    !window.confirm(prompt)
  ) {
    setStatus("Apply cancelled.");
    return;
  }
  if (over) {
    presentRuntimeIssues([{ kind: "generic", message: `Running Configuration needs ${over}` }], `Cannot apply: ${over}`);
    return;
  }

  state.runtimeIssues = [];
  setStatus(`Saving Running Configuration (${draft.keymapOverrides.length} key overlay(s))…`);
  const live = await commitRuntimeDraftLive(draft, { progress: setStatus, clearDirtyKeys: true });
  if (!live.ok) {
    if (!live.error) return;
    if (live.pending) setStatus(live.error.message);
    else if (!(live.error instanceof RuntimeValidationError)) setStatus(live.error.message || String(live.error));
    return;
  }
  const firmwareUsage = live.validation?.resourceUsage;
  const usageNote = firmwareUsage
    ? ` ${runtimeResourceRows(
        {
          runtimeObjects: firmwareUsage.runtimeObjects?.used,
          combos: firmwareUsage.combos?.used,
          macroSteps: firmwareUsage.macroSteps?.used,
          tapDanceActions: firmwareUsage.tapDanceActions?.used,
          keymapOverrides: firmwareUsage.keymapOverrides?.used,
        },
        {
          limits: {
            maxRuntimeObjects: firmwareUsage.runtimeObjects?.limit,
            maxCombos: firmwareUsage.combos?.limit,
            maxMacroSteps: firmwareUsage.macroSteps?.limit,
            maxTapDanceActions: firmwareUsage.tapDanceActions?.limit,
            maxKeymapOverrides: firmwareUsage.keymapOverrides?.limit,
          },
        }
      )
        .map((row) => `${row.label} ${row.used}/${row.limit ?? "?"}`)
        .join(", ")}.`
    : "";
  setStatus(
    `Running Configuration generation ${live.commit.generation} is now active.` + usageNote
  );
}

export async function restoreRuntimeStock() {
  if (!state.studio || !state.runtime) return;
  if (
    !window.confirm(
      "Restore the compiled stock configuration? This clears saved Studio keymap edits and saves an empty Running Configuration generation. The previous valid Running Configuration generation remains available for on-device recovery."
    )
  ) {
    setStatus("Restore stock cancelled.");
    return;
  }
  return enqueueRuntimeWrite(() => restoreRuntimeStockNow());
}

async function restoreRuntimeStockNow() {
  setRestoreProgress(true);
  try {
    return await restoreRuntimeStockNowImpl();
  } finally {
    setRestoreProgress(false);
  }
}

function setRestoreProgress(active) {
  const overlay = $("restore-progress");
  if (overlay) overlay.hidden = !active;
}

async function restoreRuntimeStockNowImpl() {
  setStatus("Saving stock Running Configuration generation…");
  const expectedActiveGeneration =
    state.runtime.status?.activeGeneration ?? state.runtime.snapshot?.generation ?? 0;
  const reset = await state.studio.resetRuntimeConfig({ expectedActiveGeneration });
  const empty = createRuntimeDraft(
    state.studio.runtimeSnapshot || {
      persistenceSchemaVersion: state.runtime.capabilities.persistenceSchemaVersion,
      generation: reset.generation,
      capabilityFingerprint: state.runtime.capabilities.capabilityFingerprint,
      keymapOverrides: [],
      layers: [],
      runtimeObjects: [],
      combos: [],
    }
  );
  state.runtime = {
    ...state.runtime,
    snapshot: empty,
    draft: createRuntimeDraft(empty),
    status: reset.status || state.studio.runtimeStatus,
  };
  state.flashNotice = null;
  updateFlashBanner();
  updateStudioButtons();
  if (!runtimeOverlayIsLive(state.runtime.status, reset.generation)) {
    setStudioLabel("Connected · stock saved, waiting for idle", "on");
    setStatus(`Generation ${reset.generation} saved. Lift all keys so stock configuration can activate.`);
    const waited = await waitForRuntimeStatus(
      () => state.studio.getRuntimeConfigStatus({ timeoutMs: 2000 }),
      {
        wantedGeneration: reset.generation,
        onWaiting: (status) => {
          if (state.runtime && status) state.runtime.status = status;
          renderRuntimeChrome();
        },
      }
    );
    if (waited.status) state.runtime.status = waited.status;
    if (!waited.ok) {
      startRuntimeIdleWatch(reset.generation);
      renderCombinations();
      setStatus("Stock overlay is saved, but the keyboard is still waiting for idle. Lift all keys.");
      return;
    }
  }
  stopRuntimeIdleWatch();
  setStatus("Running Configuration cleared. Restoring the compiled Studio keymap…");
  try {
    await state.studio.resetKeymapSettings();
  } catch (error) {
    setStudioLabel("Connected · Running Configuration cleared; keymap restore failed", "err");
    setStatus(
      `Running Configuration generation ${reset.generation} is stock, but restoring the compiled Studio keymap failed: ${error.message}`
    );
    return;
  }
  setStudioLabel("Connected · stock configuration active", "on");
  const restored = await applyActiveRuntimeToEditor();
  setStatus(
    restored.error
      ? `Stock configuration generation ${reset.generation} is active, but reloading keys failed: ${restored.error}`
      : `Stock configuration generation ${reset.generation} is now active. Key assignments restored from the keyboard.`
  );
}

export function runtimeEncodeOpts() {
  return {
    behaviors: state.studio?.behaviors,
    studioLayers: studioEncodeLayers(),
  };
}

export function runtimeCombinationEntries() {
  const draft = state.runtime?.draft;
  if (!draft) return [];
  const caps = state.runtime.capabilities;
  const items = [];
  for (const object of draft.runtimeObjects) {
    items.push({
      runtime: true,
      type: object.type,
      id: object.id,
      title: `${RUNTIME_TITLE[object.type] || "Item"} #${object.id}`,
      detail: runtimeObjectDetail(object),
      tint:
        object.type === "macro"
          ? "kind-macro"
          : object.type === "holdTap"
            ? "kind-holdtap"
            : object.type === "combo"
              ? "kind-combo"
              : "kind-other",
      source: object,
    });
  }
  for (const combo of draft.combos) {
    // A suppress-compiled marker is bookkeeping, not something to manage as
    // its own item - it disappears the same way it appeared (delete on the
    // stock combo it targets), or all at once via "Restore stock".
    if (!isLiveRuntimeCombo(combo)) continue;
    const selected = stockPositionsToSelectedIndexes(caps, combo.keyPositions);
    items.push({
      runtime: true,
      type: "combo",
      id: combo.id,
      positions: selected,
      title: selected.map((index) => comboKeyCaption(index)).join(" + ") || `Combo ${combo.id}`,
      detail: prettyBindingLabel(bindingTextFromAction(combo.output, runtimeEncodeOpts())) || `combo ${combo.id}`,
      tint: "kind-combo",
      source: combo,
    });
  }
  return items;
}

// Plain words; the ZMK names stay out of the list.
const RUNTIME_TITLE = { macro: "Sequence", holdTap: "Tap or hold", modMorph: "Modifier switch", tapDance: "Tap count", combo: "Press together" };

function runtimeObjectDetail(object) {
  if (object.type === "macro") {
    const n = object.steps?.length || 0;
    return `${n} step${n === 1 ? "" : "s"}`;
  }
  if (object.type === "holdTap") return `hold after ${object.tappingTermMs} ms`;
  if (object.type === "modMorph") return "changes with a modifier";
  if (object.type === "tapDance") return `${object.actions?.length || 0} tap counts`;
  return object.type;
}

function runtimeGenerationStatus() {
  const status = state.runtime?.status || {};
  const snap = state.runtime?.snapshot || {};
  return {
    active: Number(status.activeGeneration ?? snap.generation ?? 0),
    pending: Number(status.pendingGeneration ?? 0),
  };
}

export function runtimeOverlaySummary() {
  if (!state.runtime) return "";
  const { active, pending } = runtimeGenerationStatus();
  const snap = state.runtime.snapshot || {};
  const counts = runtimeOverlayCounts(snap);
  const parts = [];
  if (counts.keyOverrides) {
    parts.push(`${counts.keyOverrides} key${counts.keyOverrides === 1 ? "" : "s"} overwritten`);
  }
  if (counts.comboKeys) {
    parts.push(`${counts.comboKeys} key${counts.comboKeys === 1 ? "" : "s"} overwritten`);
  }
  if (counts.liveCombos) {
    parts.push(`${counts.liveCombos} combo${counts.liveCombos === 1 ? "" : "s"}`);
  }
  if (counts.suppressedCombos) {
    parts.push(`${counts.suppressedCombos} stock combo${counts.suppressedCombos === 1 ? "" : "s"} disabled`);
  }
  if (counts.runtimeObjects) {
    parts.push(`${counts.runtimeObjects} object${counts.runtimeObjects === 1 ? "" : "s"}`);
  }
  const contents = parts.length ? parts.join(", ") : "stock keymap only";
  return pending && pending !== active ? `${contents} — saved, waiting for idle to activate` : contents;
}

// Generation is a persisted on-device commit counter - real, but meaningless
// to a GUI user. Kept out of headline text and surfaced only as hover detail
// (the banner's "Debug info" affordance).
export function runtimeGenerationDebugText() {
  if (!state.runtime) return "";
  const { active, pending } = runtimeGenerationStatus();
  const genLine = pending && pending !== active
    ? `Debug: generation ${pending} saved, waiting for idle. Active generation ${active || "stock"}.`
    : `Debug: active generation ${active}, persisted on-device commit counter.`;
  const overrides = state.runtime.snapshot?.keymapOverrides || [];
  if (!overrides.length) return genLine;
  const opts = runtimeEncodeOpts();
  const layerIds = (state.studio?.layers || []).map((l) => l.id).join(", ");
  const rows = overrides.map(
    (o) => `  layerId=${o.layerId} keyPosition=${o.keyPosition} -> ${bindingTextFromAction(o.action, opts) || "(undecoded)"}`
  );
  return `${genLine}\nkeymapOverrides (${overrides.length}), raw:\n${rows.join("\n")}\nstudio layer ids in order: ${layerIds}`;
}

function renderRuntimeBanner() {
  const label = $("runtime-banner-label");
  const summary = $("runtime-banner-summary");
  const restore = $("runtime-banner-restore");
  const debug = $("runtime-banner-debug");
  if (!label || !summary || !restore || !debug) return;
  const on = !!state.runtime;
  const counts = runtimeOverlayCounts(state.runtime?.snapshot || {});
  const hasOverwrittenKeys = counts.keyOverrides || counts.comboKeys;
  label.hidden = !on;
  // A disconnect hides the summary; show it again on reconnect.
  summary.hidden = !on;
  summary.textContent = on ? runtimeOverlaySummary() : "";
  summary.classList.toggle("overwritten", Boolean(on && hasOverwrittenKeys));
  restore.hidden = !on;
  restore.disabled = !state.studio;
  debug.hidden = !on;
  debug.title = runtimeGenerationDebugText();
}

export function renderRuntimeChrome() {
  const title = $("combinations-title");
  const usage = $("runtime-usage");
  const filters = $("combo-filters");
  const importBtn = $("runtime-import");
  const exportBtn = $("runtime-export");
  const advancedBtn = $("runtime-advanced");
  const errors = $("runtime-errors");
  if (title) title.textContent = "Combinations";
  if (importBtn) importBtn.hidden = !state.runtime || !hasKeymapRuntimeSources();
  if (exportBtn) exportBtn.hidden = !state.runtime;
  if (advancedBtn) advancedBtn.hidden = !state.runtime;
  renderRuntimeBanner();
  if (usage) {
    usage.hidden = !state.runtime;
    usage.replaceChildren();
    if (state.runtime) {
      const gen = document.createElement("span");
      gen.className = "runtime-meter";
      gen.textContent = runtimeOverlaySummary();
      usage.appendChild(gen);
      const used = runtimeResourceUsage(
        state.source === "keyboard" ? state.runtime.snapshot : state.runtime.draft
      );
      for (const row of runtimeResourceRows(used, state.runtime.capabilities)) {
        const span = document.createElement("span");
        span.className = row.over ? "runtime-meter over" : "runtime-meter";
        span.textContent = row.limit == null ? `${row.label} ${row.used}` : `${row.label} ${row.used}/${row.limit}`;
        usage.appendChild(span);
      }
    }
  }
  if (errors) {
    const issues = state.runtimeIssues || [];
    errors.hidden = !issues.length;
    errors.replaceChildren();
    for (const issue of issues.slice(0, 6)) {
      const line = document.createElement("div");
      line.textContent = runtimeIssueLabel(issue);
      errors.appendChild(line);
    }
    if (issues.length > 6) {
      const more = document.createElement("div");
      more.textContent = `${issues.length - 6} more…`;
      errors.appendChild(more);
    }
  }
  if (!filters) return;
  const current = state.combinationFilter || "all";
  const buttons = [["all", "All", ""]];
  const extra = state.runtime ? supportedRuntimeEditorTypes(state.runtime.capabilities) : [];
  for (const kind of KINDS) {
    if (kind.runtimeOnly && !extra.includes(kind.filter)) continue;
    buttons.push([kind.filter, kind.label, kind.tint]);
  }
  if ([...filters.querySelectorAll("[data-filter]")].map((btn) => btn.dataset.filter).join() !== buttons.map(([id]) => id).join()) {
    filters.replaceChildren();
    for (const [id, label, tint] of buttons) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.filter = id;
      if (tint) {
        const dot = document.createElement("span");
        dot.className = `kind-dot ${tint}`;
        btn.appendChild(dot);
      }
      btn.append(label);
      if (id === current) btn.classList.add("on");
      filters.appendChild(btn);
    }
    if (!buttons.some(([id]) => id === current)) state.combinationFilter = "all";
  }
}

function runtimeIssueLabel(issue) {
  if (issue.kind === "object") return `Object ${issue.id}: ${issue.message}`;
  if (issue.kind === "combo") return `Combo ${issue.id}: ${issue.message}`;
  if (issue.kind === "key") {
    const where = issue.selectedIndex != null ? `P${issue.selectedIndex}` : `stock ${issue.stockPosition}`;
    return `${where}: ${issue.message}`;
  }
  return issue.message;
}

function currentDeviceLayerId() {
  const mapped = studioLayerIndex(state.layer);
  return mapped == null ? null : state.studio?.layers?.[mapped]?.id;
}

export function keyHasRuntimeIssue(index) {
  const layerId = currentDeviceLayerId();
  return (state.runtimeIssues || []).some((issue) => {
    if (issue.kind !== "key") return false;
    if (issue.selectedIndex !== index) return false;
    if (issue.layerIndex != null) return issue.layerIndex === state.layer;
    if (issue.layerId != null) return issue.layerId === layerId;
    return true;
  });
}

export function itemHasRuntimeIssue(item) {
  const kind = item.type === "combo" ? "combo" : "object";
  return (state.runtimeIssues || []).some((issue) => issue.kind === kind && issue.id === item.id);
}

export function presentRuntimeIssues(issues, message) {
  state.runtimeIssues = issues || [];
  renderKeyboard();
  renderInspect();
  renderCombinations();
  setStatus(message);
  const firstKey = state.runtimeIssues.find((issue) => issue.kind === "key" && issue.selectedIndex != null);
  if (firstKey) {
    if (firstKey.layerIndex != null) selectLayer(firstKey.layerIndex);
    selectOnly(firstKey.selectedIndex);
  }
}

export function hasKeymapRuntimeSources() {
  return (
    state.macros.some((item) => !item.deleted) ||
    state.combos.some((item) => !item.deleted) ||
    state.behaviors.some((item) => !item.deleted)
  );
}

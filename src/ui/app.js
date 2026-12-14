import { applyTheme } from "./theme.js";
import {
  asBinding,
  defaultModeForBinding,
  formatBuilderDefinition,
  isBrokenComboBinding,
} from "../core/combine.js";
import { nextRuntimeComboId, nextRuntimeObjectId } from "../connection/runtime-draft.js";
import { $, state } from "./state.js";
import { setStatus, updateHistoryButtons, updateStudioButtons } from "./chrome.js";
import { createLayer, renderLayers } from "./layers.js";
import { bindBoardDeselect, renderLegend } from "./inspect.js";
import { clearDragGhosts, clearTransientUi, renderKeyboard } from "./board.js";
import { fillCategorySelect, markCategory, renderPalette } from "./palette-panel.js";
import {
  applySettingsToUi,
  commitSettings,
  closeSettings,
  fillHoldSelects,
  openSettings,
  settingsOpen,
} from "./settings-panel.js";
import { applyLiveAll } from "./live.js";
import { redoBindings, typingInField, undoBindings } from "./edits.js";
import {
  addBuilderStep,
  closeCombinationBuilder,
  openCombinationBuilder,
  renderBuilder,
  renderCombinations,
  saveCombinationBuilder,
  setBuilderStep,
  syncBuilderSteps,
  syncSetKeys,
} from "./combinations.js";
import {
  closeComboDialog,
  deleteCombo,
  deleteCurrentCombination,
  openComboDialog,
  saveComboDialog,
  updateComboDialogView,
} from "./combo-dialog.js";
import {
  behaviorClickMode,
  closeBehaviorEditor,
  currentBehaviorKind,
  deleteBehavior,
  holdAssignHint,
  openBehaviorEditor,
  saveBehaviorEditor,
  syncBehaviorTypeUI,
  updateBehaviorView,
} from "./behaviors.js";
import { addMacroStep, closeMacroEditor, deleteMacro, openMacroEditor, saveMacroEditor } from "./macros.js";
import {
  kbLogIsOpen,
  setKbLogLive,
  setKbLogOpen,
  setKbLogStatus,
  showKbLogButtons,
  watchKbLogSilence,
} from "./keyboard-log.js";
import { connectToKeyboard, tryAutoConnectOnLoad, watchSerialPlugging } from "./connection.js";
import { initStack } from "./stack.js";
import { initBtHelper } from "./bluetooth.js";
import { restoreRuntimeStock, runtimeGenerationDebugText } from "./runtime-apply.js";
import {
  addRuntimeMacroStep,
  assignRuntimeObjectToSelected,
  closeRuntimeEditor,
  deleteCurrentRuntimeEditor,
  exportRuntimeDocumentFile,
  importKeymapToRuntimeDraft,
  openRuntimeCreator,
  renderRuntimeDanceActions,
  renderRuntimeEditor,
  saveRuntimeEditor,
} from "./runtime-editor.js";
import {
  applyDiscoveredRepo,
  closeRepoDiscover,
  downloadText,
  FIRST_RUN_HINT,
  loadDroppedRepo,
  loadFromGitHub,
  loadPickedKeymapFile,
  saveKeymap,
  showRepoDiscoverPickers,
  svgMarkup,
  updateRepoDiscoverSummary,
} from "./files.js";

applyTheme();

// Debug hook - inspect live state.studio.layers / state.layers from devtools
// while diagnosing the layer-matching issue.
window.__zmkDebugState = state;

function darkReaderActive() {
  const root = document.documentElement;
  return !!(
    root.dataset.darkreaderMode ||
    root.dataset.darkreaderScheme ||
    document.querySelector("style.darkreader, style[class*='darkreader']")
  );
}

function maybeWarnDarkReader() {
  const el = $("theme-notice");
  if (!el) return;
  if (sessionStorage.getItem("hide-theme-notice")) return;
  const show = () => {
    if (darkReaderActive()) el.hidden = false;
  };
  show();
  setTimeout(show, 400);
  $("theme-notice-x")?.addEventListener("click", () => {
    el.hidden = true;
    sessionStorage.setItem("hide-theme-notice", "1");
  });
}

function boot() {
  try {
    maybeWarnDarkReader();
    fillCategorySelect();
    $("category").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-cat]");
      if (!btn) return;
      state.category = btn.dataset.cat;
      $("search").value = "";
      markCategory();
      renderPalette();
    });
    $("search").addEventListener("input", renderPalette);
    $("load-keyboard")?.addEventListener("click", () => {
      connectToKeyboard().catch((err) => setStatus(err.message));
    });
    setKbLogOpen(kbLogIsOpen());
    initStack();
    initBtHelper();
    watchSerialPlugging();
    $("kb-log-toggle")?.addEventListener("click", () => {
      setKbLogOpen(!kbLogIsOpen());
    });
    $("kb-log-clear")?.addEventListener("click", () => {
      const lines = $("kb-log-lines");
      if (lines) lines.replaceChildren();
    });
    $("kb-log-on")?.addEventListener("click", () => {
      const client = state.studio;
      if (!client?.setUsbLog) return;
      client.setUsbLog(true).then(() => {
        state.kbLogOn = true;
        setKbLogStatus("USB log on. Disable if typing gets jumpy.");
        watchKbLogSilence();
        showKbLogButtons({ enable: false, disable: true, retained: true, clear: true });
        setKbLogLive(true);
        setKbLogOpen(true);
      }).catch((err) => setStatus(err.message));
    });
    $("kb-log-off")?.addEventListener("click", () => {
      const client = state.studio;
      if (!client?.setUsbLog) return;
      client.setUsbLog(false).then(() => {
        state.kbLogOn = false;
        clearTimeout(state.kbLogSilenceTimer);
        setKbLogStatus("USB log off. Remap still works.");
        showKbLogButtons({ enable: true, disable: false, retained: true, clear: true });
        setKbLogLive(false);
      }).catch((err) => setStatus(err.message));
    });
    $("kb-log-retained")?.addEventListener("click", () => {
      const client = state.studio;
      if (!client?.requestDiagnosticDump) return;
      client.requestDiagnosticDump().then(() => {
        state.kbLogOn = true;
        setKbLogStatus("Loading retained diagnostic log…");
        showKbLogButtons({ enable: false, disable: true, retained: true, clear: true });
        setKbLogLive(true);
        setKbLogOpen(true);
      }).catch((err) => setStatus(err.message));
    });
    $("load-github")?.addEventListener("click", () => {
      loadFromGitHub().catch((err) => setStatus(err.message));
    });
    $("repo-discover-use")?.addEventListener("click", () => {
      applyDiscoveredRepo().catch((err) => setStatus(err.message));
    });
    $("repo-discover-cancel")?.addEventListener("click", closeRepoDiscover);
    $("repo-discover-x")?.addEventListener("click", closeRepoDiscover);
    $("repo-discover-pick")?.addEventListener("click", showRepoDiscoverPickers);
    $("repo-keymap")?.addEventListener("change", updateRepoDiscoverSummary);
    $("repo-layout")?.addEventListener("change", updateRepoDiscoverSummary);
    $("repo-discover")?.addEventListener("click", (ev) => {
      if (ev.target.id === "repo-discover") closeRepoDiscover();
    });
    $("studio-apply")?.addEventListener("click", () => {
      applyLiveAll().catch((err) => setStatus(err.message));
    });
    $("runtime-banner-restore")?.addEventListener("click", () => {
      restoreRuntimeStock().catch((err) => setStatus(err.message));
    });
    $("runtime-banner-debug")?.addEventListener("click", () => {
      // Same text as the hover tooltip, also logged so it's easy to copy out
      // of devtools instead of screenshotting a native title tooltip.
      console.log(runtimeGenerationDebugText());
    });
    $("combo-new")?.addEventListener("click", () => {
      openCombinationBuilder(null);
    });
    $("runtime-advanced")?.addEventListener("click", () => {
      openRuntimeCreator();
    });
    $("runtime-import")?.addEventListener("click", () => importKeymapToRuntimeDraft());
    $("runtime-export")?.addEventListener("click", () => exportRuntimeDocumentFile());
    $("runtime-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      saveRuntimeEditor();
    });
    $("runtime-cancel")?.addEventListener("click", closeRuntimeEditor);
    $("runtime-x")?.addEventListener("click", closeRuntimeEditor);
    $("runtime-delete")?.addEventListener("click", deleteCurrentRuntimeEditor);
    $("runtime-assign")?.addEventListener("click", assignRuntimeObjectToSelected);
    $("runtime-type")?.addEventListener("change", () => {
      if (!state.runtimeEditor) return;
      state.runtimeEditor.type = $("runtime-type").value;
      if (state.runtimeEditor.type === "combo") {
        state.runtimeEditor.id = nextRuntimeComboId(state.runtime.draft);
      } else if (state.runtimeEditor.isNew) {
        state.runtimeEditor.id = nextRuntimeObjectId(state.runtime.draft);
      }
      renderRuntimeEditor();
    });
    document.querySelectorAll("[data-runtime-add]").forEach((btn) => {
      btn.addEventListener("click", () => addRuntimeMacroStep(btn.dataset.runtimeAdd));
    });
    $("runtime-dance-add")?.addEventListener("click", () => {
      if (!state.runtimeEditor) return;
      state.runtimeEditor.danceActions.push({ tapBinding: "&kp A", holdBinding: "&trans" });
      renderRuntimeDanceActions();
    });
    $("runtime-ht-tap")?.addEventListener("focus", () => {
      if (state.runtimeEditor) state.runtimeEditor.focus = "tap";
    });
    $("runtime-ht-hold")?.addEventListener("focus", () => {
      if (state.runtimeEditor) state.runtimeEditor.focus = "hold";
    });
    $("runtime-morph-normal")?.addEventListener("focus", () => {
      if (state.runtimeEditor) state.runtimeEditor.focus = "normal";
    });
    $("runtime-morph-held")?.addEventListener("focus", () => {
      if (state.runtimeEditor) state.runtimeEditor.focus = "morphed";
    });
    $("runtime-combo-output")?.addEventListener("focus", () => {
      if (state.runtimeEditor) state.runtimeEditor.focus = "output";
    });
    document.querySelectorAll("[data-builder-step]").forEach((el) => {
      el.addEventListener("click", () => setBuilderStep(el.dataset.builderStep));
    });
    $("combo-filters")?.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-filter]");
      if (!btn) return;
      state.combinationFilter = btn.dataset.filter;
      $("combo-filters").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
      renderCombinations();
    });
    $("builder-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      saveCombinationBuilder();
    });
    $("builder-cancel")?.addEventListener("click", closeCombinationBuilder);
    $("builder-x")?.addEventListener("click", closeCombinationBuilder);
    $("builder-delete")?.addEventListener("click", deleteCurrentCombination);
    $("builder-advanced")?.addEventListener("change", () => {
      if (state.combinationDraft) state.combinationDraft.advanced = $("builder-advanced").checked;
      renderBuilder();
    });
    $("builder-binding")?.addEventListener("input", () => {
      const draft = state.combinationDraft;
      if (!draft || draft.source?.item?.guarded) return;
      const binding = $("builder-binding").value.trim();
      if (!binding || isBrokenComboBinding(binding)) {
        draft.outputs = [];
      } else {
        draft.outputs = [{ binding: asBinding(binding), mode: defaultModeForBinding(binding) }];
      }
      draft.stepsDirty = false;
      syncBuilderSteps();
      if ($("builder-def")) $("builder-def").textContent = formatBuilderDefinition(draft);
    });
    $("builder-term")?.addEventListener("input", () => {
      if (state.combinationDraft) {
        state.combinationDraft.tappingTerm = Number($("builder-term").value) || state.combinationDraft.tappingTerm;
      }
    });
    $("builder-quick")?.addEventListener("input", () => {
      if (state.combinationDraft) state.combinationDraft.quickTap = Number($("builder-quick").value) || 0;
    });
    $("builder-idle")?.addEventListener("input", () => {
      if (state.combinationDraft) state.combinationDraft.priorIdle = Number($("builder-idle").value) || 0;
    });
    $("builder-flavor")?.addEventListener("change", () => {
      if (state.combinationDraft) state.combinationDraft.flavor = $("builder-flavor").value;
    });
    $("builder-timeout")?.addEventListener("input", () => {
      if (state.combinationDraft) state.combinationDraft.timeout = Number($("builder-timeout").value) || state.combinationDraft.timeout;
      if (state.combinationDraft && $("builder-def")) {
        $("builder-def").textContent = formatBuilderDefinition(state.combinationDraft);
      }
    });
    $("builder-hold-cats")?.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-hold-cat]");
      if (!btn || !state.combinationDraft) return;
      state.combinationDraft.holdCat = btn.dataset.holdCat;
      renderBuilder();
    });
    document.querySelectorAll("input[name=hrm-mode]").forEach((el) => {
      el.addEventListener("change", () => {
        if (!state.combinationDraft) return;
        state.combinationDraft.hrmMode = el.value;
        if (el.value === "single" && state.combinationDraft.triggers.length > 1) {
          state.combinationDraft.triggers = state.combinationDraft.triggers.slice(0, 1);
          state.selected = new Set(state.combinationDraft.triggers.map((t) => t.index));
        }
        syncSetKeys();
        renderBuilder();
        renderKeyboard();
      });
    });
    $("builder-conflict-cancel")?.addEventListener("click", () => {
      if ($("builder-conflict")) $("builder-conflict").hidden = true;
    });
    $("builder-conflict-replace")?.addEventListener("click", () => {
      if ($("builder-conflict")) $("builder-conflict").hidden = true;
      if (state.combinationDraft) {
        state.combinationDraft.replaceOk = true;
        saveCombinationBuilder();
      }
    });
    document.querySelectorAll("[data-builder-add]").forEach((btn) => {
      btn.addEventListener("click", () => addBuilderStep(btn.dataset.builderAdd));
    });
    $("combo-add")?.addEventListener("click", () => openComboDialog(null));
    $("combo-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      saveComboDialog();
    });
    $("combo-cancel")?.addEventListener("click", () => closeComboDialog());
    $("combo-delete")?.addEventListener("click", () => {
      if (state.comboDraft?.source) deleteCombo(state.comboDraft.source);
    });
    $("combo-binding")?.addEventListener("input", updateComboDialogView);
    $("macro-add")?.addEventListener("click", () => openMacroEditor(null));
    $("macro-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      saveMacroEditor();
    });
    $("macro-cancel").addEventListener("click", () => closeMacroEditor());
    $("macro-delete").addEventListener("click", () => {
      if (state.macroDraft?.source) deleteMacro(state.macroDraft.source);
    });
    document.querySelectorAll("[data-macro-add]").forEach((btn) => {
      btn.addEventListener("click", () => addMacroStep(btn.dataset.macroAdd));
    });
    $("behavior-add")?.addEventListener("click", () => openBehaviorEditor(null));
    $("behavior-type").addEventListener("change", () => {
      syncBehaviorTypeUI();
      $("combo-pick-hint").textContent =
        currentBehaviorKind() === "hold-tap"
          ? holdAssignHint()
          : "Click a key on the board to bind this behavior there.";
    });
    $("behavior-form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      saveBehaviorEditor();
    });
    $("behavior-cancel").addEventListener("click", () => closeBehaviorEditor());
    $("behavior-delete").addEventListener("click", () => {
      if (state.behaviorDraft?.source) deleteBehavior(state.behaviorDraft.source);
    });
    $("behavior-mode").addEventListener("change", () => {
      if (!state.behaviorDraft) return;
      if (behaviorClickMode() === "mods") {
        $("combo-pick-hint").textContent = "Click a home-row key, then set Ctrl / Shift / Alt / GUI for that finger.";
        state.selected = new Set(
          state.behaviorDraft.assignments.filter((a) => !a.removed && a.layer === state.layer).map((a) => a.index)
        );
      } else {
        $("combo-pick-hint").textContent = "Click opposite-hand keys that may complete the hold.";
        state.selected = new Set(state.behaviorDraft.triggerPositions);
      }
      updateBehaviorView();
      renderKeyboard();
    });
    $("behavior-all-layers").addEventListener("change", () => updateBehaviorView());
    fillHoldSelects();
    $("behavior-place").addEventListener("click", () => {
      if (!state.behaviorDraft) return;
      state.behaviorDraft.placing = !state.behaviorDraft.placing;
      $("behavior-place").closest(".add-row")?.classList.toggle("placing", state.behaviorDraft.placing);
      const hold = $("behavior-add-hold").value;
      $("behavior-add-tap").value = "";
      $("behavior-place-hint").textContent = state.behaviorDraft.placing
        ? `Click the key on the board. Hold will be ${hold}; tap comes from that key.`
        : "Choose hold, then Place on key and click the key on the board.";
      $("combo-pick-hint").textContent = state.behaviorDraft.placing
        ? `Click the key that should hold ${hold}. The tap letter fills in from that key.`
        : holdAssignHint();
    });
    $("download").addEventListener("click", saveKeymap);
    $("layer-offline-download")?.addEventListener("click", saveKeymap);
    $("svg").addEventListener("click", () => downloadText("zmk-next-configurator.svg", svgMarkup(), "image/svg+xml"));
    $("undo").addEventListener("click", () => undoBindings());
    $("redo").addEventListener("click", () => redoBindings());
    $("open-file")?.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = "";
      if (!file) return;
      try {
        await loadPickedKeymapFile(file);
      } catch (err) {
        setStatus(err.message);
      }
    });
    document.querySelector(".file-btn")?.addEventListener("click", () => {
      let opened = false;
      const markOpen = () => {
        opened = true;
      };
      window.addEventListener("blur", markOpen, { once: true });
      $("open-file")?.addEventListener("cancel", markOpen, { once: true });
      window.setTimeout(() => {
        window.removeEventListener("blur", markOpen);
        if (!opened && document.hasFocus()) {
          setStatus(
            "File picker blocked by browser. Try Chrome/Firefox or check Helium settings. You can also drop a .keymap onto this window."
          );
        }
      }, 800);
    });
    window.addEventListener("dragover", (ev) => {
      if (![...ev.dataTransfer.types].includes("Files")) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "copy";
    });
    window.addEventListener("drop", async (ev) => {
      if (![...ev.dataTransfer.types].includes("Files")) return;
      ev.preventDefault();
      try {
        await loadDroppedRepo(ev.dataTransfer);
      } catch (err) {
        setStatus(err.message);
      }
    });
    const serialHint = "Web Serial. Pick your keyboard's serial port. Close zmk.studio first.";
    if ($("load-keyboard")) $("load-keyboard").title = serialHint;
    if (!("serial" in navigator)) {
      if ($("load-keyboard")) $("load-keyboard").disabled = true;
      if ($("studio-apply")) $("studio-apply").disabled = true;
      setStatus("Web Serial not available in this browser. Connect requires Chrome, Edge, or another Web Serial browser.");
    }
    $("settings-open")?.addEventListener("click", () => (settingsOpen() ? closeSettings() : openSettings()));
    $("settings-close")?.addEventListener("click", closeSettings);
    document.addEventListener("pointerdown", (ev) => {
      if (settingsOpen() && !ev.target.closest?.("#settings, #settings-open")) closeSettings();
    });
    $("settings-form")?.addEventListener("change", () => {
      commitSettings({
        os: $("set-os").value,
        emptyBinding: $("set-empty").value,
        showPositions: $("set-positions").checked,
        showColors: $("set-colors").checked,
        showComboPairs: $("set-combo-pairs").checked,
        tappingTerm: $("set-tapping").value,
        comboTimeout: $("set-combo-timeout").value,
        confirmApply: $("set-confirm-apply").checked,
      });
    });
    applySettingsToUi();
    document.addEventListener("pointerdown", (ev) => {
      if (state.drag) return;
      if (!document.querySelector(".ghost")) return;
      if (ev.target.closest?.("[data-zmk-ghost]")) return;
      clearDragGhosts();
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") clearTransientUi();
      if (ev.key === "Escape" && $("repo-discover") && !$("repo-discover").hidden) {
        ev.preventDefault();
        closeRepoDiscover();
        return;
      }
      if (ev.key === "Escape" && settingsOpen()) {
        ev.preventDefault();
        closeSettings();
        return;
      }
      if (ev.key === "Escape" && $("builder-conflict") && !$("builder-conflict").hidden) {
        ev.preventDefault();
        $("builder-conflict").hidden = true;
        return;
      }
      if (ev.key === "Escape" && state.combinationDraft) {
        ev.preventDefault();
        closeCombinationBuilder();
        return;
      }
      if (typingInField(ev.target)) return;
      if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && ev.key.toLowerCase() === "n") {
        ev.preventDefault();
        createLayer(state.layers.length - 1);
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "y" && !ev.shiftKey) {
        ev.preventDefault();
        redoBindings();
        return;
      }
      if (!(ev.metaKey || ev.ctrlKey) || ev.key.toLowerCase() !== "z") return;
      ev.preventDefault();
      if (ev.shiftKey) redoBindings();
      else undoBindings();
    });
    document.addEventListener("click", () => {
      if (state.layerMenu == null) return;
      state.layerMenu = null;
      renderLayers();
    });
    bindBoardDeselect();
    updateStudioButtons();
    updateHistoryButtons();
    renderPalette();
    renderLegend();
    $("board-empty-connect")?.addEventListener("click", () => $("load-keyboard")?.click());
    $("board-empty-open")?.addEventListener("click", () => $("open-file")?.click());
    $("board-empty-github")?.addEventListener("click", () => $("load-github")?.click());
    renderKeyboard();
    setStatus(FIRST_RUN_HINT);
    tryAutoConnectOnLoad().catch((err) => console.error(err));
  } catch (err) {
    setStatus(`Editor failed to start: ${err.message}`);
    console.error(err);
  }
}

boot();

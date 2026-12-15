import { displayLayerName } from "../keymap/keymap.js";
import {
  createRuntimeDraft,
  patchDraftKeymapOverrides,
  runtimeIssuesFromDiagnostics,
} from "../connection/runtime-draft.js";
import { RuntimeValidationError, encodeRuntimeSnapshot } from "../connection/runtime-config.js";
import { comboLinkedMacroId } from "../connection/runtime-import.js";
import { runtimeOverlayIsLive, waitForRuntimeStatus } from "../connection/runtime-activation.js";
import { bindingToCells } from "../connection/studio-bind.js";
import { state } from "./state.js";
import {
  liveBlocked,
  setStatus,
  setStudioLabel,
  setSync,
  updateChrome,
  updateStudioButtons,
} from "./chrome.js";
import { renderLayers } from "./layers.js";
import { renderInspect } from "./inspect.js";
import { renderKeyboard } from "./board.js";
import { renderCombinations } from "./combinations.js";
import {
  allFileBindings,
  applyActiveRuntimeToEditor,
  extraEditorLayers,
  isFlashRequiredReason,
  isStockRuntimeSnapshot,
  rememberDeviceLayers,
  showFlashNeeded,
  showFlashNeededForBinding,
  studioEncodeLayers,
  studioLayerIndex,
  updateFlashBanner,
} from "./device-sync.js";
import { applyRuntimeAll, presentRuntimeIssues, renderRuntimeChrome } from "./runtime-apply.js";

const liveQueue = [];
let liveBusy = false;
let runtimeIdleWatch = 0;
let runtimeWriteQueue = Promise.resolve();
let runtimeKeyWriteQueued = false;
let runtimeKeyWriteFollowup = false;

/**
 * Edits the keyboard does not have yet, so a disconnect must not clear them:
 * key writes still queued or in flight, layers only in the editor, and a
 * Running Configuration draft that was never committed. Call it while the
 * keyboard is still known (before state.studio is cleared).
 */
export function unwrittenKeyboardChanges() {
  const out = [];
  if (liveQueue.length || liveBusy || layerLiveQueue.length || layerLiveBusy) out.push("key edits still being written");
  if (runtimeKeyWriteQueued || state.runtimeDirtyKeys?.size) out.push("key edits not yet in Running Configuration");
  if (extraEditorLayers().length) out.push("layers that are only in the editor");
  const runtime = state.runtime;
  if (runtime?.draft && runtime?.snapshot) {
    try {
      const a = encodeRuntimeSnapshot(runtime.draft);
      const b = encodeRuntimeSnapshot(runtime.snapshot);
      if (a.length !== b.length || a.some((byte, i) => byte !== b[i])) out.push("Running Configuration changes not applied");
    } catch {
      out.push("Running Configuration changes not applied");
    }
  }
  return out;
}

export function enqueueRuntimeWrite(task) {
  const next = runtimeWriteQueue.then(task, task);
  runtimeWriteQueue = next.then(
    () => {},
    () => {}
  );
  return next;
}

// Layer structure changes (add/move/remove/rename) go through the stock
// Studio Keymap RPC subsystem - a separate wire subsystem from per-key
// bindings above, so this is an independent queue/lock pair rather than
// reusing liveQueue/liveBusy.
const layerLiveQueue = [];
let layerLiveBusy = false;

export function queueLiveLayerOp(job) {
  if (!state.studio || liveBlocked()) return;
  layerLiveQueue.push(job);
  pumpLayerLive();
}

async function pumpLayerLive() {
  if (layerLiveBusy || !state.studio) return;
  layerLiveBusy = true;
  while (layerLiveQueue.length && state.studio) {
    const job = layerLiveQueue.shift();
    try {
      switch (job.kind) {
        case "add": {
          console.log("[layer-live add] availableLayers before:", state.studio.availableLayers, "job:", job);
          if ((state.studio.availableLayers ?? 1) <= 0) {
            showFlashNeeded("layer", job.name, {
              line: "This keyboard has no free layer slot — add reserved layers in firmware for headroom.",
            });
            break;
          }
          const added = await state.studio.addLayer();
          console.log("[layer-live add] addLayer() result:", added, "layers after:", JSON.stringify(state.studio.layers));
          if (!added.ok) {
            showFlashNeeded("layer", job.name, {
              line:
                added.reason === "no-space"
                  ? "This keyboard has no free layer slot — download the keymap and flash to add more."
                  : `Live add failed (${added.reason}) — download the keymap and flash.`,
            });
            break;
          }
          const propsResult = await state.studio.setLayerProps(added.layerId, job.name);
          console.log("[layer-live add] setLayerProps() result:", propsResult, "layers after:", JSON.stringify(state.studio.layers));
          await state.studio.save();
          renderLayers();
          updateFlashBanner();
          setStatus(`${job.name} added live and written to the board.`);
          break;
        }
        case "rename": {
          const result = await state.studio.setLayerProps(job.studioLayerId, job.name);
          if (!result.ok) {
            setStatus(`On-board rename failed: ${result.reason}.`);
            break;
          }
          await state.studio.save();
          setStatus(`Renamed live: ${job.name}.`);
          break;
        }
        case "move": {
          const result = await state.studio.moveLayer(job.studioFrom, job.studioTo);
          if (!result.ok) {
            setStatus(
              `On-board move failed (${result.reason}) — editor and device order now differ; download and flash to resync.`
            );
            break;
          }
          await state.studio.save();
          renderLayers();
          updateFlashBanner();
          setStatus(`Moved ${job.name} live.`);
          break;
        }
        case "remove": {
          const result = await state.studio.removeLayer(job.studioIdx);
          if (!result.ok) {
            showFlashNeeded("layer-delete", job.name, {
              line: `Live remove failed (${result.reason}) — download the keymap and flash.`,
            });
            break;
          }
          // removeLayer() shifts every later device layer index down by one -
          // adjust the pre-computed neutralized positions to match before
          // pushing them, or they'd land on the wrong (now-shifted) layer.
          for (const n of job.neutralized || []) {
            const idx = n.studioLayerIdx > job.studioIdx ? n.studioLayerIdx - 1 : n.studioLayerIdx;
            const layer = state.studio.layers[idx];
            if (!layer) continue;
            const write = await state.studio.setBinding(idx, n.index, "&trans", studioEncodeLayers());
            if (!write.ok) {
              setStatus(`${job.name} removed, but couldn't clear a dangling reference to it (${write.reason}).`);
            }
          }
          await state.studio.save();
          renderLayers();
          updateFlashBanner();
          setStatus(`${job.name} removed live and written to the board.`);
          break;
        }
      }
    } catch (err) {
      setStatus(err.message);
    }
  }
  layerLiveBusy = false;
}

export function stopRuntimeIdleWatch() {
  if (runtimeIdleWatch) {
    clearInterval(runtimeIdleWatch);
    runtimeIdleWatch = 0;
  }
}

export function startRuntimeIdleWatch(expectedGeneration) {
  stopRuntimeIdleWatch();
  const wanted = Number(expectedGeneration) || 0;
  if (!wanted) return;
  const started = Date.now();
  runtimeIdleWatch = setInterval(async () => {
    if (!state.studio || !state.runtime) {
      stopRuntimeIdleWatch();
      return;
    }
    if (Date.now() - started > 60000) {
      stopRuntimeIdleWatch();
      setStatus(
        "Running Configuration is saved on the keyboard. If the sidebar still says waiting for idle, lift all keys or Disconnect and Connect again."
      );
      return;
    }
    try {
      const status = await state.studio.getRuntimeConfigStatus({ timeoutMs: 2000 });
      state.runtime.status = status;
      const active = Number(status.activeGeneration || 0);
      const pending = Number(status.pendingGeneration || 0);
      if (active >= wanted && (!pending || pending === active)) {
        stopRuntimeIdleWatch();
        const live = await state.studio.getRuntimeConfig({ timeoutMs: 8000 });
        if (live?.status) state.runtime.status = live.status;
        if (live?.snapshot) {
          state.runtime.snapshot = createRuntimeDraft(live.snapshot);
          state.runtime.draft = createRuntimeDraft(live.snapshot);
        }
        setStudioLabel(
          isStockRuntimeSnapshot(state.runtime.snapshot)
            ? "Connected · stock configuration active"
            : "Connected · Running Configuration active",
          "on"
        );
        const restored = await applyActiveRuntimeToEditor();
        setStatus(
          restored.stock
            ? `Stock configuration generation ${active} is now active. Key assignments restored from the keyboard.`
            : `Running Configuration generation ${active} is now active.`
        );
        return;
      }
      renderRuntimeChrome();
    } catch {
      // USB may be briefly busy; keep the saved overlay until the next poll.
    }
  }, 1500);
}

export async function commitRuntimeDraftLive(draft, { progress, clearDirtyKeys = false } = {}) {
  if (!state.studio || !state.runtime) return { ok: false };
  if (liveBlocked()) return { ok: false };
  return enqueueRuntimeWrite(() => {
    let queuedDraft = draft;
    if (!clearDirtyKeys) {
      queuedDraft = createRuntimeDraft(draft);
      queuedDraft.keymapOverrides = createRuntimeDraft(state.runtime.snapshot).keymapOverrides;
      if (state.runtimeDirtyKeys.size) {
        queuedDraft = overlayFromDirtyKeys(queuedDraft, state.runtimeDirtyKeys.values());
      }
    }
    return persistRuntimeDraft(queuedDraft, { progress, clearDirtyKeys });
  });
}

async function persistRuntimeDraft(draft, { progress, clearDirtyKeys = false, refreshEditor = true } = {}) {
  if (liveBlocked()) return { ok: false };
  const report = progress || setStatus;
  try {
    const { validation, commit } = await state.studio.applyRuntimeSnapshot(draft, {
      expectedActiveGeneration: state.runtime.status?.activeGeneration ?? 0,
      onProgress: report,
    });
    const nextSnapshot = createRuntimeDraft({ ...draft, generation: commit.generation });
    state.runtime = {
      ...state.runtime,
      snapshot: nextSnapshot,
      draft: createRuntimeDraft(nextSnapshot),
      status: commit.status || state.studio.runtimeStatus,
    };
    const pendingNow = !runtimeOverlayIsLive(state.runtime.status, commit.generation);
    if (pendingNow) {
      setStudioLabel("Connected · config saved, waiting for idle", "on");
      report(`Generation ${commit.generation} saved. Lift all keys so the keyboard can activate it.`);
      const waited = await waitForRuntimeStatus(
        () => state.studio.getRuntimeConfigStatus({ timeoutMs: 2000 }),
        {
          wantedGeneration: commit.generation,
          onWaiting: (status) => {
            if (state.runtime && status) state.runtime.status = status;
            renderRuntimeChrome();
          },
        }
      );
      if (waited.status) state.runtime.status = waited.status;
      if (!waited.ok) {
        startRuntimeIdleWatch(commit.generation);
        updateStudioButtons();
        renderCombinations();
        return {
          ok: false,
          pending: true,
          commit,
          validation,
          error: new Error("Saved on the keyboard, but it is still waiting for idle. Lift all keys."),
        };
      }
    }
    try {
      const live = await state.studio.getRuntimeConfig({ timeoutMs: 8000 });
      if (live?.status) state.runtime.status = live.status;
      if (live?.snapshot && runtimeOverlayIsLive(live.status, commit.generation)) {
        state.runtime.snapshot = createRuntimeDraft(live.snapshot);
        state.runtime.draft = createRuntimeDraft(live.snapshot);
      }
    } catch {
      // Keep the commit result if readback fails; USB may still be writing.
    }
    if (clearDirtyKeys) state.runtimeDirtyKeys = new Map();
    stopRuntimeIdleWatch();
    setStudioLabel(
      isStockRuntimeSnapshot(state.runtime.snapshot)
        ? "Connected · stock configuration active"
        : "Connected · Running Configuration active",
      "on"
    );
    updateStudioButtons();
    if (refreshEditor) await applyActiveRuntimeToEditor();
    else {
      renderKeyboard();
      renderInspect();
      renderCombinations();
    }
    return { ok: true, pending: false, commit, validation };
  } catch (error) {
    if (error instanceof RuntimeValidationError) {
      presentRuntimeIssues(runtimeIssuesFromDiagnostics(error.diagnostics, state.runtime.capabilities), error.message);
    }
    return { ok: false, error };
  }
}

export function queueLive(layer, index, text) {
  if (!state.studio || liveBlocked()) return;
  // Runtime Config commits complete immutable generations. Queue the edited
  // keys into one serialized generation so ordinary remaps stay live without
  // mixing the legacy per-key RPC into the runtime overlay.
  if (state.runtime) {
    queueRuntimeKeyWrite();
    return;
  }
  if (studioLayerIndex(layer) == null) {
    const name = displayLayerName(state.layers[layer]?.id);
    setStatus(`${name} is not on this keyboard. Apply cannot write it — download the keymap and flash firmware.`);
    return;
  }
  liveQueue.push({ layer, index, text });
  pumpLive();
}

async function pumpLive() {
  if (liveBusy || !state.studio) return;
  liveBusy = true;
  while (liveQueue.length && state.studio) {
    const job = liveQueue.shift();
    try {
      const mapped = studioLayerIndex(job.layer);
      if (mapped == null) {
        setStatus(`${displayLayerName(state.layers[job.layer]?.id)} is not on this keyboard.`);
        continue;
      }
      const result = await state.studio.setBinding(mapped, job.index, job.text, studioEncodeLayers());
      if (!result.ok) {
        if (isFlashRequiredReason(result.reason)) showFlashNeededForBinding(job.text, result.reason);
        setStatus(`On board skipped P${job.index}: ${result.reason}`);
        continue;
      }
      await state.studio.save();
      warnLiveOnce();
      if (state.dirty) setSync("unsaved-and-live");
      setStatus(`On board: layer ${job.layer} P${job.index} → ${job.text}`);
    } catch (err) {
      setStatus(err.message);
      setStudioLabel("Studio: error", "err");
      break;
    }
  }
  liveBusy = false;
}

function warnLiveOnce() {
  if (state.liveWarned) return;
  state.liveWarned = true;
  setStudioLabel("Connected · settings written", "on");
}

export function isUnsafeLiveComboBinding(text) {
  return /host_log_dump|sys_reset|bootloader|studio_unlock|&studio\b|&rst\b|&reset\b/i.test(
    String(text || "")
  );
}

export function liveComboImports() {
  const macros = state.macros.filter((item) => !item.deleted);
  const byId = new Map(macros.map((item) => [item.id, item]));
  const used = new Set();
  const combos = [];
  for (const item of state.combos) {
    if (item.deleted || item.guarded || isUnsafeLiveComboBinding(item.binding)) continue;
    const macroId = comboLinkedMacroId(item, byId.keys());
    if (macroId) {
      used.add(macroId);
      combos.push({
        ...item,
        binding: `&${macroId}`,
        timeout: Number(item.timeout) > 0 ? item.timeout : 50,
      });
      continue;
    }
    if (item.added || item.edited) {
      combos.push({
        ...item,
        timeout: Number(item.timeout) > 0 ? item.timeout : 50,
      });
    }
  }
  return {
    macros: macros.filter((item) => used.has(item.id)),
    combos,
  };
}

function overlayFromDirtyKeys(snapshot, dirtyKeys) {
  return patchDraftKeymapOverrides({
    snapshot,
    capabilities: state.runtime?.capabilities,
    changes: [...dirtyKeys].map((dirty) => ({
      layerId: dirty.layerId,
      selectedIndex: dirty.index,
      text: dirty.text,
      compiledText: state.stockBindingTexts.get(dirty.layerId)?.[dirty.index],
    })),
    behaviors: state.studio.behaviors,
    studioLayers: studioEncodeLayers(),
  });
}

function queueRuntimeKeyWrite() {
  if (!state.studio || !state.runtime) return;
  if (runtimeKeyWriteQueued) {
    runtimeKeyWriteFollowup = true;
    return;
  }
  runtimeKeyWriteQueued = true;
  enqueueRuntimeWrite(async () => {
    const captured = new Map(state.runtimeDirtyKeys);
    if (!captured.size || !state.studio || !state.runtime) return;
    let draft;
    try {
      draft = overlayFromDirtyKeys(state.runtime.snapshot, captured.values());
    } catch (error) {
      const dirty = captured.values().next().value;
      if (dirty?.text && isFlashRequiredReason(error.message)) {
        showFlashNeededForBinding(dirty.text, error.message);
      }
      setStatus(`Key edit could not be applied live: ${error.message || error}`);
      return;
    }
    const label =
      captured.size === 1
        ? `P${captured.values().next().value.index}`
        : `${captured.size} keys`;
    const live = await persistRuntimeDraft(draft, {
      progress: setStatus,
      clearDirtyKeys: false,
      refreshEditor: false,
    });
    if (!live.ok && !live.pending) {
      setStatus(`Key edit was not applied live${live.error ? `: ${live.error.message || live.error}` : "."}`);
      return;
    }
    for (const [id, value] of captured) {
      if (state.runtimeDirtyKeys.get(id) === value) state.runtimeDirtyKeys.delete(id);
    }
    setStatus(
      live.pending
        ? `${label} saved. Lift all keys so the keyboard can activate it.`
        : `${label} is now active on the keyboard.`
    );
  }).finally(() => {
    runtimeKeyWriteQueued = false;
    if (runtimeKeyWriteFollowup) {
      runtimeKeyWriteFollowup = false;
      queueRuntimeKeyWrite();
    }
  });
}

export async function applyLiveAll() {
  if (!state.studio) {
    setStatus("Connect the left half first.");
    return;
  }
  if (liveBlocked()) return;
  if (state.runtime) {
    return applyRuntimeAll();
  }
  const extra = extraEditorLayers();
  const prompt = extra.length
    ? `Write the existing firmware layers onto the keyboard?\n\n${extra.join(", ")} cannot be sent over USB (not in this firmware). Download the keymap and flash to add ${extra.length === 1 ? "it" : "them"}.`
    : "Write the current editor bindings onto the connected keyboard?";
  if (state.settings.confirmApply || extra.length) {
    if (!window.confirm(prompt)) {
      setStatus("Apply cancelled.");
      return;
    }
  }
  const jobs = allFileBindings();
  setStatus("Applying file keymap to the board…");
  let ok = 0;
  const skipped = [];
  const flashRequired = [];
  let extraKeys = 0;
  for (const job of jobs) {
    const mapped = studioLayerIndex(job.layer);
    if (mapped == null) {
      extraKeys++;
      continue;
    }
    const layers = studioEncodeLayers();
    const preview = bindingToCells(job.text, state.studio.behaviors, layers);
    if (!preview.ok) {
      skipped.push(`${job.text} L${job.layer} P${job.index} (${preview.reason})`);
      if (isFlashRequiredReason(preview.reason)) flashRequired.push({ text: job.text, reason: preview.reason });
      continue;
    }
    const result = await state.studio.setBinding(mapped, job.index, job.text, layers);
    if (!result.ok) {
      skipped.push(`${job.text} L${job.layer} P${job.index} (${result.reason})`);
      if (isFlashRequiredReason(result.reason)) flashRequired.push({ text: job.text, reason: result.reason });
    }
    else ok++;
  }
  if (ok) {
    await state.studio.save();
    warnLiveOnce();
    await state.studio.getKeymap();
    rememberDeviceLayers(state.studio);
    updateChrome();
  }
  if (flashRequired.length) showFlashNeededForBinding(flashRequired[0].text, flashRequired[0].reason);
  const mouseSkip = skipped.filter((s) => /&mmv\b|&msc\b/.test(s));
  setStatus(
    `Wrote ${ok} keys from this file onto the board.` +
      (skipped.length ? ` Skipped ${skipped.length}: ${skipped.slice(0, 4).join("; ")}${skipped.length > 4 ? "…" : ""}` : "") +
      (mouseSkip.length
        ? " Mouse move/scroll are not live-editable by this firmware because those behaviors expose no Studio parameter metadata; Download and flash the keymap to change them."
        : "") +
      (extraKeys
        ? ` Left ${extraKeys} key(s) on ${extra.join(", ")} in the editor — Apply cannot add a new layer over USB. Download keymap and flash.`
        : "")
  );
}

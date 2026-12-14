import { applyBehaviors, applyCombos, applyLayers, applyMacros, parseKeymap } from "../keymap/keymap.js";
import { loadProfile, normalizeProfile, PROFILE_INDEX, profileFromDtsi } from "../layouts/layout.js";
import { pickDiscovery } from "../layouts/discover.js";
import { loadRememberedDeviceLayout, pickLayoutForKeymap } from "../layouts/device-layout.js";
import { githubRawFile, listGithubFiles, parseGithubInput } from "../connection/github.js";
import { listLocalFiles, readLocalFile } from "../connection/local.js";
import { buildKeymapSvg } from "./svg.js";
import { isRuntimeDocument } from "../connection/runtime-document.js";
import { $, state } from "./state.js";
import { setDirty, setStatus, updateChrome, updateHistoryButtons } from "./chrome.js";
import { renderLayers } from "./layers.js";
import { keyCount, renderInspect } from "./inspect.js";
import { captureLoadedBindingsSnapshot, renderKeyboard } from "./board.js";
import { renderPalette } from "./palette-panel.js";
import { renderCombos } from "./combinations.js";
import { renderBehaviors } from "./behaviors.js";
import { renderMacros } from "./macros.js";
import {
  applyRuntimeSuppressionsToEditor,
  closeOpenEditors,
  snapshotCompiledFileLayers,
} from "./device-sync.js";
import { importRuntimeDocumentText } from "./runtime-editor.js";

export function downloadText(name, text, type = "text/plain") {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export async function loadPickedKeymapFile(file) {
  if (!file) return;
  const text = await file.text();
  const trimmed = text.trim();
  if (file.name.toLowerCase().endsWith(".json") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isRuntimeDocument(parsed)) {
        importRuntimeDocumentText(parsed);
        state.configLoaded = true;
        updateChrome();
        return;
      }
    } catch (error) {
      if (file.name.toLowerCase().endsWith(".json")) throw error;
    }
  }
  await ensureLayoutForKeymap(text);
  loadKeymapText(text, file.name);
  state.configLoaded = true;
  updateChrome();
}

export function saveKeymap() {
  const withKeys = applyLayers(state.original, state.layers, { rows: state.profile?.rows });
  const withCombos = applyCombos(withKeys, state.combos, state.comboInsertAt);
  const withBeh = applyBehaviors(withCombos, state.behaviors, state.behaviorInsertAt);
  const text = applyMacros(withBeh, state.macros, state.macroInsertAt);
  downloadText(state.keymapPath, text);
  setDirty(false);
  setStatus(`Downloaded ${state.keymapPath}. Replace the keymap in your firmware repo, then flash. Combos, macros, and new behaviors are not live.`);
}

export function svgMarkup() {
  return buildKeymapSvg(state.keys, state.layers, {
    ...state,
    homeRowBehaviors: state.profile?.homeRowBehaviors || [],
    showColors: state.settings.showColors,
    showPositions: state.settings.showPositions,
  });
}


function loadKeymapText(text, name = "keymap.keymap", origin = "file") {
  const n = keyCount();
  if (!n) throw new Error("Load a keyboard layout first.");
  const parsed = parseKeymap(text, n);
  if (parsed.layers.length === 0) {
    throw new Error(`No layer with exactly ${n} bindings found.`);
  }
  state.original = text;
  snapshotCompiledFileLayers(parsed.layers);
  state.keymapPath = name;
  state.sourceLabel = name;
  state.layers = parsed.layers;
  captureLoadedBindingsSnapshot();
  state.combos = parsed.combos || [];
  state.comboInsertAt = parsed.comboInsertAt ?? -1;
  state.behaviors = parsed.behaviors || [];
  state.behaviorInsertAt = parsed.behaviorInsertAt ?? -1;
  state.macros = parsed.macros || [];
  state.macroInsertAt = parsed.macroInsertAt ?? -1;
  applyRuntimeSuppressionsToEditor();
  closeOpenEditors();
  state.layer = 0;
  state.layerMenu = null;
  state.layerRename = null;
  state.flashNotice = null;
  state.selected.clear();
  state.history.clear();
  updateHistoryButtons();
  state.source = origin === "github" ? "github" : "file";
  setDirty(false);
  renderLayers();
  renderKeyboard();
  renderBehaviors();
  renderMacros();
  renderCombos();
  renderInspect();
  renderPalette();
  const liveHint = state.studio
    ? " Apply live to write this file onto the keyboard."
    : "";
  setStatus(
    `Loaded ${name}: ${parsed.layers.length} layers, ${state.macros.length} macros, ${state.behaviors.length} behaviors, ${state.combos.length} combos.${liveHint}`
  );
}

function fillRepoDiscoverSelects(picked, preferredKeymap) {
  const km = $("repo-keymap");
  const ly = $("repo-layout");
  if (!km || !ly) return;
  km.replaceChildren();
  ly.replaceChildren();
  for (const item of picked.keymaps) {
    const opt = document.createElement("option");
    opt.value = item.path;
    opt.textContent = item.path;
    km.appendChild(opt);
  }
  if (preferredKeymap && [...km.options].some((o) => o.value === preferredKeymap)) km.value = preferredKeymap;
  else if (picked.keymap) km.value = picked.keymap.path;

  const seenBuiltin = new Set();
  if (picked.builtin) {
    const opt = document.createElement("option");
    opt.value = `builtin:${picked.builtin.id}`;
    opt.textContent = `${picked.builtin.name} (built-in)`;
    ly.appendChild(opt);
    seenBuiltin.add(picked.builtin.id);
  }
  for (const item of picked.layouts) {
    const json = String(item.kind || "").includes("json");
    const opt = document.createElement("option");
    opt.value = `${json ? "json" : "dtsi"}:${item.path}`;
    opt.textContent = json ? item.path : `${item.path} (parse .dtsi)`;
    ly.appendChild(opt);
  }
  for (const p of PROFILE_INDEX) {
    if (seenBuiltin.has(p.id)) continue;
    const opt = document.createElement("option");
    opt.value = `builtin:${p.id}`;
    opt.textContent = `${p.name} (built-in)`;
    ly.appendChild(opt);
    seenBuiltin.add(p.id);
  }
  if (picked.layout?.source === "builtin") ly.value = `builtin:${picked.layout.id}`;
  else if (picked.layout?.path) {
    const prefix = picked.layout.source === "json" ? "json" : "dtsi";
    const want = `${prefix}:${picked.layout.path}`;
    if ([...ly.options].some((o) => o.value === want)) ly.value = want;
  } else {
    const ask = document.createElement("option");
    ask.value = "";
    ask.textContent = "Which layout should I use?";
    ly.insertBefore(ask, ly.firstChild);
    ly.value = "";
  }
  updateRepoDiscoverSummary();
}

export function updateRepoDiscoverSummary() {
  const el = $("repo-discover-summary");
  if (!el) return;
  const km = $("repo-keymap")?.value || "(none)";
  const ly = $("repo-layout");
  const layoutLabel = ly?.value ? ly.selectedOptions?.[0]?.textContent : "(none — pick a layout)";
  el.textContent = `Found:\n  Keymap:  ${km}\n  Layout:  ${layoutLabel}`;
}

export function closeRepoDiscover() {
  const el = $("repo-discover");
  if (el) el.hidden = true;
  const pickers = $("repo-discover-pickers");
  if (pickers) pickers.hidden = true;
  state.repoDiscover = null;
}

export function showRepoDiscoverPickers() {
  const pickers = $("repo-discover-pickers");
  if (pickers) pickers.hidden = false;
  const pick = $("repo-discover-pick");
  if (pick) pick.hidden = true;
}

function openRepoDiscover(disc, picked) {
  state.repoDiscover = { ...disc, picked };
  const title = $("repo-discover-title");
  const where = $("repo-discover-repo");
  if (title) title.textContent = "Found in repo";
  if (where) where.textContent = disc.label || "";
  fillRepoDiscoverSelects(picked, disc.preferredKeymap || "");
  const needsPick = !picked.auto || !picked.layout;
  const pickers = $("repo-discover-pickers");
  if (pickers) pickers.hidden = !needsPick;
  const pick = $("repo-discover-pick");
  if (pick) pick.hidden = needsPick;
  $("repo-discover").hidden = false;
}

export function applyProfileObject(profile, opts = {}) {
  state.profile = profile;
  state.keys = profile.keys;
  if (opts.imported) state.importedProfile = profile;
  state.layoutSource = opts.source || (PROFILE_INDEX.some((p) => p.id === profile.id) ? "builtin" : "repo");
  renderKeyboard();
}

const LAYOUT_ORIGIN = {
  device: "Reported by the connected keyboard",
  remembered: "Last keyboard connected here (offline)",
  builtin: "Built-in template that fits this keymap",
  repo: "From the keymap's repo",
};

// Session panel + empty state. No keymap loaded → no board, just the ways to get one.
export function updateLayoutUi() {
  const empty = state.layers.length === 0;
  document.querySelector(".board")?.classList.toggle("no-keymap", empty);
  const bar = $("source-status");
  if (bar) bar.style.display = empty && !state.studio ? "none" : "";
  const nameEl = $("layout-name");
  const originEl = $("layout-origin");
  if (nameEl && originEl) {
    if (state.profile && !empty) {
      nameEl.textContent = state.profile.name;
      originEl.textContent = `${LAYOUT_ORIGIN[state.layoutSource] || ""} · ${state.keys.length} keys`;
    } else {
      nameEl.textContent = state.studio ? state.studio.deviceName || "Connected keyboard" : "No keyboard";
      originEl.textContent = state.studio ? "Layout not reported" : "Connect to load its layout";
    }
  }
  const remembered = $("board-empty-remembered");
  if (remembered) {
    const last = empty ? loadRememberedDeviceLayout() : null;
    remembered.hidden = !last;
    if (last) remembered.textContent = `Last connected here: ${last.name} (${last.keyCount} keys). Its .keymap file opens on that layout.`;
  }
}

// Opening a .keymap without the keyboard: the current layout, then the last connected
// keyboard's, then a built-in, whichever fits the most layers. Connected: the keyboard's.
async function ensureLayoutForKeymap(text) {
  if (state.studio && state.deviceProfile) {
    const n = state.deviceProfile.keyCount;
    if (!parseKeymap(text, n).layers.length) {
      throw new Error(`This keymap doesn't fit the connected keyboard: it has no layer with ${n} keys.`);
    }
    if (state.profile !== state.deviceProfile) applyProfileObject(state.deviceProfile, { imported: true, source: "device" });
    return;
  }
  const remembered = loadRememberedDeviceLayout();
  const candidates = [
    ...(state.profile ? [{ source: state.layoutSource, profile: state.profile }] : []),
    ...(remembered ? [{ source: "remembered", profile: remembered }] : []),
    ...PROFILE_INDEX.map((p) => ({ source: "builtin", load: () => loadProfile(p.url) })),
  ];
  const pick = await pickLayoutForKeymap(text, candidates, parseKeymap);
  if (!pick) {
    throw new Error(
      "No known layout fits this keymap. Connect the keyboard to use its layout, or use Load from GitHub so its layout file is found."
    );
  }
  if (pick.profile !== state.profile) {
    applyProfileObject(pick.profile, { imported: pick.source !== "builtin", source: pick.source });
  }
}

async function readDiscoveredFile(path) {
  const disc = state.repoDiscover;
  if (!disc) throw new Error("Nothing to load.");
  if (disc.origin === "github") {
    const { owner, repo, branch } = disc.ref;
    return githubRawFile(owner, repo, branch, path);
  }
  if (disc.origin === "local") {
    return readLocalFile(disc.root, path);
  }
  const file = disc.files?.[path];
  if (!file) throw new Error(`Missing ${path}`);
  return file.text();
}

export async function applyDiscoveredRepo() {
  const disc = state.repoDiscover;
  if (!disc) return;
  const kmPath = $("repo-keymap")?.value;
  const lyVal = $("repo-layout")?.value || "";
  if (!kmPath) throw new Error("Pick a keymap file.");
  if (!lyVal) throw new Error("Which layout should I use? Pick a built-in keyboard or a layout file.");
  setStatus(`Loading ${kmPath}…`);
  const [kind, ...rest] = lyVal.split(":");
  const lyPath = rest.join(":");
  if (kind === "builtin") {
    state.importedProfile = null;
    await applyProfileId(lyPath);
  } else if (kind === "json") {
    const json = JSON.parse(await readDiscoveredFile(lyPath));
    applyProfileObject(normalizeProfile(json), { imported: true, persist: false });
  } else {
    const dtsi = await readDiscoveredFile(lyPath);
    const name = `${disc.shortName || "repo"} (${lyPath.split("/").pop()})`;
    applyProfileObject(profileFromDtsi(dtsi, { id: `repo-${disc.shortName || "import"}`, name }), {
      imported: true,
      persist: false,
    });
  }
  const text = await readDiscoveredFile(kmPath);
  if (disc.origin === "github") {
    const { owner, repo, branch } = disc.ref;
    state.githubRef = { owner, repo, branch, path: kmPath };
    localStorage.setItem("keymap-github", `${owner}/${repo}`);
    loadKeymapText(text, `${owner}/${repo}/${kmPath}`, "github");
  } else {
    state.githubRef = null;
    loadKeymapText(text, kmPath, "file");
  }
  state.configLoaded = true;
  updateChrome();
  closeRepoDiscover();
}

async function loadFromLocalPath(path) {
  setStatus(`Scanning ${path}…`);
  let listed;
  try {
    listed = await listLocalFiles(path);
  } catch (err) {
    if (err.code === "local-scan-unavailable") {
      setStatus("Drop the repo folder onto this window, or paste a GitHub owner/repo. Local paths need python3 apps/web/serve.py.");
      return;
    }
    throw err;
  }
  const picked = pickDiscovery(listed.paths, {
    repoName: listed.root,
    builtins: PROFILE_INDEX,
  });
  if (!picked.keymaps.length) throw new Error(`No .keymap files found in ${listed.root}.`);
  const norm = String(path).replace(/\\/g, "/");
  const preferred =
    picked.keymaps.find((k) => norm.endsWith(`/${k.path}`) || norm.endsWith(k.path))?.path || "";
  openRepoDiscover(
    {
      origin: "local",
      root: listed.root,
      label: listed.root,
      shortName: listed.root.split("/").filter(Boolean).pop() || "local",
      preferredKeymap: preferred,
    },
    picked
  );
  setStatus(`Found ${picked.keymaps.length} keymap(s) in ${listed.root}. Confirm the files to load.`);
}

export async function loadFromGitHub() {
  const saved = localStorage.getItem("keymap-github") || "";
  const input = window.prompt("GitHub repo or local path", saved);
  if (!input) return;
  const ref = parseGithubInput(input);
  if (ref?.local) {
    await loadFromLocalPath(ref.local);
    return;
  }
  if (!ref) {
    setStatus("Need a GitHub owner/repo (for example, your-name/zmk-config) or a local folder path.");
    return;
  }
  setStatus(`Scanning ${ref.owner}/${ref.repo}…`);
  const listed = await listGithubFiles(ref.owner, ref.repo, ref.branch);
  ref.branch = listed.branch;
  const picked = pickDiscovery(listed.paths, {
    repoName: `${ref.owner}/${ref.repo}`,
    builtins: PROFILE_INDEX,
  });
  if (!picked.keymaps.length) throw new Error(`No .keymap files found in ${ref.owner}/${ref.repo}.`);
  openRepoDiscover(
    {
      origin: "github",
      ref,
      label: `${ref.owner}/${ref.repo}@${ref.branch}`,
      shortName: ref.repo,
      preferredKeymap: ref.path?.endsWith(".keymap") ? ref.path : "",
    },
    picked
  );
  setStatus(`Found ${picked.keymaps.length} keymap(s) in ${ref.owner}/${ref.repo}. Confirm the files to load.`);
}

function collectDroppedFiles(dt) {
  const items = [...(dt.items || [])];
  const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) {
    return Promise.resolve([...dt.files].map((file) => ({ path: file.name, file })));
  }
  const out = [];
  const walk = (entry, prefix) =>
    new Promise((resolve, reject) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isFile) {
        entry.file((file) => {
          out.push({ path, file });
          resolve();
        }, reject);
        return;
      }
      if (!entry.isDirectory) {
        resolve();
        return;
      }
      const reader = entry.createReader();
      const batches = [];
      const readBatch = () => {
        reader.readEntries((chunk) => {
          if (!chunk.length) {
            Promise.all(batches).then(() => resolve()).catch(reject);
            return;
          }
          batches.push(Promise.all(chunk.map((child) => walk(child, path))));
          readBatch();
        }, reject);
      };
      readBatch();
    });
  return Promise.all(entries.map((entry) => walk(entry, ""))).then(() => out);
}

export async function loadDroppedRepo(dt) {
  const files = await collectDroppedFiles(dt);
  if (!files.length) return;
  const paths = files.map((f) => f.path);
  const picked = pickDiscovery(paths, {
    repoName: files.map((f) => f.path).join(" "),
    builtins: PROFILE_INDEX,
  });
  const onlyKeymap = files.length === 1 && picked.keymaps.length === 1 && !picked.layouts.length;
  if (onlyKeymap) {
    await loadPickedKeymapFile(files[0].file);
    return;
  }
  if (!picked.keymaps.length) {
    await loadPickedKeymapFile(files[0].file);
    return;
  }
  const fileMap = Object.fromEntries(files.map((f) => [f.path, f.file]));
  const top = files[0].path.split("/")[0] || "dropped";
  openRepoDiscover(
    {
      origin: "drop",
      files: fileMap,
      label: `Dropped ${files.length} files`,
      shortName: top,
      preferredKeymap: picked.keymap?.path || "",
    },
    picked
  );
  setStatus(`Found ${picked.keymaps.length} keymap(s) in the dropped files. Confirm the files to load.`);
}


// First visit: no board until the keyboard is connected (its layout is used) or a
// .keymap is opened (see ensureLayoutForKeymap).
export const FIRST_RUN_HINT =
  "Connect your keyboard over USB to load its layout and keymap, or open its .keymap file.";

async function applyProfileId(id) {
  if (state.importedProfile && state.importedProfile.id === id) {
    applyProfileObject(state.importedProfile);
    return;
  }
  const entry = PROFILE_INDEX.find((p) => p.id === id) || PROFILE_INDEX[0];
  applyProfileObject(await loadProfile(entry.url), { source: "builtin" });
}

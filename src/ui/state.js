import { History } from "../core/history.js";
import { CATEGORIES, EMPTY_BINDING } from "./palette.js";
import { loadSettings } from "../core/settings.js";

export const $ = (id) => document.getElementById(id);

export const state = {
  original: "",
  profile: null,
  // Set only by an explicit Load from File / Load from GitHub action (never
  // by the startup sample or a device auto-load) - gates "Apply loaded
  // config to keyboard", which is meant specifically for pushing a config
  // you just loaded, by design not for pushing standalone live edits.
  configLoaded: false,
  keymapPath: "keymap.keymap",
  layers: [],
  combos: [],
  comboInsertAt: -1,
  behaviors: [],
  behaviorInsertAt: -1,
  macros: [],
  macroInsertAt: -1,
  keys: [],
  layer: 0,
  layerMenu: null,
  layerRename: null,
  pendingLayerActivation: null,
  selected: new Set(),
  dirty: false,
  sync: "saved",
  drag: null,
  bgClick: null,
  history: new History(50),
  emptyBinding: EMPTY_BINDING,
  settings: loadSettings(),
  source: "file",
  sourceLabel: "",
  githubRef: null,
  importedProfile: null,
  // Where state.profile came from: "device" | "builtin" | "repo" | "remembered" | null.
  layoutSource: null,
  // Layout the connected keyboard reported (null when none, or not connected).
  deviceProfile: null,
  repoDiscover: null,
  category: CATEGORIES[0].id,
  studio: null,
  studioLost: false, // was connected, then the keyboard went away
  runtime: null,
  liveWarned: false,
  comboDraft: null,
  behaviorDraft: null,
  macroDraft: null,
  combinationDraft: null,
  combinationFilter: "all",
  runtimeEditor: null,
  runtimeIssues: [],
  deviceLayerCount: 0,
  flashNotice: null,
  stockBindingTexts: new Map(),
  compiledFileLayers: [],
  runtimeDirtyKeys: new Map(),
  loadedBindings: new Map(),
  kbConsole: null,
  kbLogTotem: false,
  kbLogBlackBox: false,
  kbLogHeard: false,
  kbLogSilenceTimer: null,
};

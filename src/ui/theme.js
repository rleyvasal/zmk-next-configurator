/**
 * ─────────────────────────────────────────────────────────────
 *  COLOR THEME  —  edit the hex values below, save, reload.
 *  This is the only palette. The board, chips, legend, and
 *  SVG export all read from THEME.
 *  File: editor/js/theme.js
 * ─────────────────────────────────────────────────────────────
 */
export const THEME = {
  // Surfaces: deep navy
  bg: "#08101F",
  bgRaise: "#0E1A30",
  bgKey: "#172742",
  bgKeyHover: "#203556",
  ink: "#EEF3FC",
  muted: "#97A6C2",
  line: "#1F3050",
  keyIdx: "#5A6D8F",
  pickDim: "#08101F",

  // Selected / accent: bright blue on navy
  selected: "#4C8DFF",
  selectedFill: "#123A80",
  accent: "#4C8DFF",
  accentDim: "#2F6BD8",
  accentInk: "#04112B",

  // Live-override marker (the corner dot on keys that differ from firmware).
  // Match the runtime-banner summary so the count and the affected keys read
  // as one status.
  override: "#FF746C",

  // Hold-tap / home-row mods: amber (&hml, &hmr, ht_*). Not blue, so they
  // can't be mistaken for the blue selection.
  holdTap: "#F5A524",
  holdTapFill: "#5A3A07",
  holdTapChip: "#2E1D03",

  // Layer hold: violet (&mo, &lt, &sl, &to)
  layerHold: "#A78BFA",
  layerHoldFill: "#33206B",
  layerHoldChip: "#1E1440",

  // Home-row (same as hold-tap unless you want them split again)
  homeRow: "#F5A524",
  homeRowFill: "#5A3A07",
  homeRowChip: "#2E1D03",

  // Combos — bright emerald
  combo: "#10B981",
  comboFill: "#064E3B",
  comboChip: "#022C22",

  // Macros — soft rose
  macro: "#F472B6",
  macroFill: "#4A044E",
  macroChip: "#3B0764",

  // Other behaviors: coral
  other: "#FB7185",
  otherFill: "#4C0519",
  otherChip: "#3F0D1A",

  // Status
  ok: "#4ADE80",
  danger: "#FBBF24",
  dangerBg: "#422006",
  dangerInk: "#FDE68A",
};

/** CSS custom properties written onto :root from THEME. */
const CSS_FROM_THEME = {
  "--bg": "bg",
  "--bg-raise": "bgRaise",
  "--bg-key": "bgKey",
  "--bg-key-hover": "bgKeyHover",
  "--ink": "ink",
  "--muted": "muted",
  "--line": "line",
  "--key-idx": "keyIdx",
  "--pick-dim": "pickDim",
  "--accent": "accent",
  "--accent-dim": "accentDim",
  "--accent-ink": "accentInk",
  "--select": "selected",
  "--select-fill": "selectedFill",
  "--override": "override",
  "--ok": "ok",
  "--danger": "danger",
  "--danger-bg": "dangerBg",
  "--danger-ink": "dangerInk",
  "--holdtap": "holdTap",
  "--holdtap-fill": "holdTapFill",
  "--holdtap-chip": "holdTapChip",
  "--hold-fill": "layerHoldFill",
  "--layerhold": "layerHold",
  "--layerhold-fill": "layerHoldFill",
  "--layerhold-chip": "layerHoldChip",
  "--homerow": "holdTap",
  "--homerow-fill": "holdTapFill",
  "--homerow-chip": "holdTapChip",
  "--hrm-fill": "holdTapFill",
  "--hrm-stroke": "holdTap",
  "--behavior": "holdTap",
  "--behavior-fill": "holdTapFill",
  "--behavior-stroke": "holdTap",
  "--behavior-chip": "holdTapChip",
  "--combo-color": "combo",
  "--combo-stroke": "combo",
  "--combo-fill": "comboFill",
  "--combo-chip": "comboChip",
  "--macro": "macro",
  "--macro-stroke": "macro",
  "--macro-fill": "macroFill",
  "--macro-chip": "macroChip",
  "--other": "other",
  "--other-fill": "otherFill",
  "--other-chip": "otherChip",
};

export function applyTheme(theme = THEME, root = globalThis.document?.documentElement) {
  if (!root?.style) return;
  for (const [prop, key] of Object.entries(CSS_FROM_THEME)) {
    root.style.setProperty(prop, theme[key]);
  }
}

/** Inline paints for standalone SVG export (no editor.css). */
export function svgColors(theme = THEME) {
  return {
    bg: theme.bg,
    key: theme.bgKey,
    keyStroke: theme.bgKeyHover,
    ink: theme.ink,
    muted: theme.muted,
    idx: theme.keyIdx,
    title: theme.selected,
    holdFill: theme.holdTapFill,
    holdStroke: theme.holdTap,
    homeFill: theme.holdTapFill,
    homeStroke: theme.holdTap,
    layerFill: theme.layerHoldFill,
    layerStroke: theme.layerHold,
    comboFill: theme.comboFill,
    comboStroke: theme.combo,
    macroFill: theme.macroFill,
    macroStroke: theme.macro,
    otherFill: theme.otherFill,
    otherStroke: theme.other,
  };
}

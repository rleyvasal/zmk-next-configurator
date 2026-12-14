import { bindingLabel } from "../keymap/keymap.js";

// Plain names for what the Combinations list holds. People see these, not
// combo / hold-tap / macro / mod-morph / tap-dance.
export const KINDS = [
  { filter: "combo", label: "Press together", tint: "kind-combo" },
  { filter: "hold-tap", label: "Tap or hold", tint: "kind-holdtap" },
  { filter: "macro", label: "Plays a sequence", tint: "kind-macro" },
  { filter: "modMorph", label: "Changes with a modifier", tint: "kind-other", runtimeOnly: true },
  { filter: "tapDance", label: "Tap count", tint: "kind-other", runtimeOnly: true },
];

export function kindLabel(type) {
  if (type === "holdTap" || type === "hold-tap") return "Tap or hold";
  return KINDS.find((k) => k.filter === type)?.label || "Other";
}

function keysLabel(keys) {
  return String(keys || "")
    .split(/(?=&)/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => bindingLabel(b) || b.replace(/^&kp\s+/, ""))
    .join(" ");
}

// "⌘C → hold ⌥⇧⌘ → V" from macro steps; releases, waits and the pause are left out.
export function macroSummary(steps, max = 42) {
  const parts = [];
  for (const step of steps || []) {
    if (step.kind === "tap") parts.push(keysLabel(step.keys));
    else if (step.kind === "press") parts.push(`hold ${keysLabel(step.keys)}`);
    else if (step.kind === "raw") parts.push(keysLabel(step.keys));
  }
  const text = parts.filter(Boolean).join(" → ") || "no steps yet";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

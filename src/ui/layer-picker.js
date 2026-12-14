/**
 * Drop-down checklist for "which layers does this combo work on".
 *
 * The value is either "all" or a sorted array of layer indices, the same shape
 * combos use everywhere else (parsed keymap, runtime import, serializer), so
 * callers never have to parse what the user typed.
 */
import { displayLayerName } from "../keymap/keymap.js";
import { state } from "./state.js";

let outsideClickWired = false;

// The builder panel scrolls, which would clip an absolutely placed menu, so
// pin the menu to the window: below the field if it fits, otherwise above.
function placeMenu(summary, menu) {
  const box = summary.getBoundingClientRect();
  const height = Math.min(menu.scrollHeight || 256, 256);
  const below = window.innerHeight - box.bottom - 8;
  menu.style.left = `${box.left}px`;
  menu.style.width = `${Math.max(box.width, 200)}px`;
  if (below >= height || below >= box.top) {
    menu.style.top = `${box.bottom + 4}px`;
    menu.style.bottom = "auto";
  } else {
    menu.style.top = "auto";
    menu.style.bottom = `${window.innerHeight - box.top + 4}px`;
  }
}

function normalize(value) {
  if (value == null || value === "" || value === "all") return "all";
  const list = (Array.isArray(value) ? value : String(value).split(/[,\s]+/))
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0);
  const unique = [...new Set(list)].sort((a, b) => a - b);
  return unique.length ? unique : "all";
}

function layerName(index) {
  const layer = state.layers[index];
  return layer ? displayLayerName(layer.id) : `Layer ${index}`;
}

/** Short text for the closed drop-down and for previews. */
export function layerPickerSummary(value) {
  const v = normalize(value);
  if (v === "all") return "All layers";
  return v.map(layerName).join(", ");
}

export function getLayerPicker(root) {
  if (!root) return "all";
  return normalize(root.dataset.value ? JSON.parse(root.dataset.value) : "all");
}

/**
 * Draw the picker into `root` with `value` selected. `onChange(value)` runs
 * after every tick. Layers a combo names that the keymap no longer has are
 * still listed so saving does not silently drop them.
 */
export function setLayerPicker(root, value, onChange) {
  if (!root) return;
  const selected = normalize(value);
  root.dataset.value = JSON.stringify(selected);
  if (onChange) root._onLayerChange = onChange;

  const indices = state.layers.map((_, i) => i);
  if (selected !== "all") for (const n of selected) if (!indices.includes(n)) indices.push(n);
  indices.sort((a, b) => a - b);

  const wasOpen = root.querySelector("details")?.open;
  root.classList.add("layer-picker");
  root.innerHTML = "";
  const details = document.createElement("details");
  details.open = !!wasOpen;
  const summary = document.createElement("summary");
  summary.textContent = layerPickerSummary(selected);
  details.append(summary);

  const menu = document.createElement("div");
  menu.className = "layer-picker-menu";
  const row = (key, label, index, checked) => {
    const item = document.createElement("label");
    item.className = "layer-picker-item";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.layer = key;
    box.checked = checked;
    const text = document.createElement("span");
    text.textContent = label;
    item.append(box, text);
    if (index != null) {
      const num = document.createElement("small");
      num.textContent = String(index);
      item.append(num);
    }
    menu.append(item);
  };
  row("all", "All layers", null, selected === "all");
  for (const i of indices) row(String(i), layerName(i), i, selected !== "all" && selected.includes(i));
  details.append(menu);
  root.append(details);
  details.addEventListener("toggle", () => {
    if (details.open) placeMenu(summary, menu);
  });
  if (details.open) placeMenu(summary, menu);

  menu.addEventListener("change", (ev) => {
    const key = ev.target?.dataset?.layer;
    if (key == null) return;
    let next;
    if (key === "all") {
      next = "all";
    } else {
      const ticked = [...menu.querySelectorAll("input[data-layer]:checked")]
        .map((box) => box.dataset.layer)
        .filter((k) => k !== "all")
        .map(Number);
      next = ticked.length ? ticked : "all";
    }
    setLayerPicker(root, next);
    root.querySelector("details").open = true;
    root._onLayerChange?.(normalize(next));
  });

  if (!outsideClickWired) {
    outsideClickWired = true;
    document.addEventListener("click", (ev) => {
      for (const open of document.querySelectorAll(".layer-picker details[open]")) {
        if (!open.contains(ev.target)) open.open = false;
      }
    });
    // A pinned menu would float away from its field if the panel scrolled.
    document.addEventListener(
      "scroll",
      (ev) => {
        for (const open of document.querySelectorAll(".layer-picker details[open]")) {
          if (!open.contains(ev.target)) open.open = false;
        }
      },
      true
    );
  }
}

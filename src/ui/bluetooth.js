import { bindingLabel, displayLayerName, layerToken } from "../keymap/keymap.js";
import { $, state } from "./state.js";
import { liveBlockReason, setStatus } from "./chrome.js";
import { selectLayer, selectOnly } from "./layers.js";
import { assignBinding } from "./edits.js";

// "New laptop? Forget one profile."
// ZMK's BT_CLR forgets whichever profile is selected, and keeping it on a key
// is risky (one stray press drops a computer). So the helper puts it on a key
// only for as long as it is needed: pick a profile, borrow a key, press the
// profile key then the borrowed key, and the borrowed key is put back.

const FORGET = "&bt BT_CLR";
let helper = { profile: null, borrowed: null };

const LAYER_KEYS = new Set(["&mo", "&lt", "&sl", "&to", "&tog"]);

function layerIndexOf(token) {
  if (token == null) return -1;
  if (/^\d+$/.test(token)) return Number(token);
  return state.layers.findIndex((l) => layerToken(l.id) === String(token).toUpperCase());
}

function textAt(layer, index) {
  return state.layers[layer]?.bindings[index]?.text || "";
}

function keyName(layer, index) {
  const base = bindingLabel(textAt(0, index));
  const own = bindingLabel(textAt(layer, index));
  return layer === 0 || !base || base === "▽" || base === "∅" ? own || `key ${index}` : base;
}

// Where each profile can be selected from: { n: [{layer, index}] }.
export function profileKeys() {
  const found = {};
  state.layers.forEach((layer, li) => {
    layer.bindings.forEach((b, i) => {
      const m = (b.text || "").trim().match(/^&bt\s+BT_SEL\s+(\d+)$/);
      if (m) (found[m[1]] ||= []).push({ layer: li, index: i });
    });
  });
  return found;
}

// "press Z" or "hold MOD (Tab) and press Z".
export function howToPress(layer, index) {
  const key = keyName(layer, index);
  if (layer === 0) return `press ${key}`;
  const base = state.layers[0]?.bindings || [];
  for (let i = 0; i < base.length; i++) {
    const parts = (base[i].text || "").trim().split(/\s+/);
    if (LAYER_KEYS.has(parts[0]) && layerIndexOf(parts[1]) === layer) {
      const name = displayLayerName(state.layers[layer].id).toUpperCase();
      const label = bindingLabel(base[i].text);
      const verb = parts[0] === "&to" || parts[0] === "&tog" ? "tap" : "hold";
      return `${verb} ${name}${label && label.toUpperCase() !== name ? ` (${label})` : ""} and press ${key}`;
    }
  }
  return `go to layer ${displayLayerName(state.layers[layer].id).toUpperCase()} and press ${key}`;
}

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

export function renderBtHelper() {
  const root = $("bt-helper");
  if (!root) return;
  root.hidden = state.category !== "bluetooth" || !state.layers.length;
  if (root.hidden) return;
  const keys = profileKeys();
  const numbers = Object.keys(keys).map(Number).sort((a, b) => a - b);
  if (helper.profile == null || !numbers.includes(helper.profile)) helper.profile = numbers[0] ?? null;

  const pick = $("bt-profile");
  pick.replaceChildren(...numbers.map((n) => {
    const o = el("option", { value: String(n) }, `BT${n}`);
    if (n === helper.profile) o.selected = true;
    return o;
  }));
  pick.disabled = !numbers.length || !!helper.borrowed;

  const body = $("bt-helper-body");
  body.replaceChildren();
  const action = $("bt-helper-go");
  action.hidden = true;
  const blocked = liveBlockReason();

  if (helper.borrowed && !state.studio) {
    body.textContent = `The keyboard disconnected while the Forget key was on it (${keyName(helper.borrowed.layer, helper.borrowed.index)}). Plug it back in, then click Done to put the key back.`;
    action.hidden = false;
    action.disabled = true;
    action.textContent = "Done: put the key back";
    action.dataset.act = "restore";
    return;
  }
  action.disabled = false;
  if (helper.borrowed) {
    const { layer, index, original } = helper.borrowed;
    const at = keys[helper.profile]?.[0];
    const steps = el("ol", { class: "bt-steps" });
    steps.append(
      el("li", {}, `${at ? howToPress(at.layer, at.index) : "select the profile"} to switch to BT${helper.profile}.`),
      el("li", {}, `${howToPress(layer, index)} to forget BT${helper.profile}.`),
      el("li", {}, "Pair the new laptop with the keyboard, then come back here.")
    );
    body.append(steps);
    action.hidden = false;
    action.textContent = `Done: put ${bindingLabel(original) || "the key"} back`;
    action.dataset.act = "restore";
    return;
  }
  if (!numbers.length) {
    body.textContent = "No key in this keymap selects a Bluetooth profile. Put one (BT0, BT1…) on a key first.";
    return;
  }
  if (!state.studio) {
    body.textContent = "Connect the keyboard over USB. The forget key goes on the keyboard only while you use it.";
    return;
  }
  if (blocked) {
    body.textContent = blocked;
    return;
  }
  const sel = [...state.selected];
  const taken = new Set((keys[helper.profile] || []).filter((k) => k.layer === state.layer).map((k) => k.index));
  if (sel.length !== 1 || taken.has(sel[0])) {
    body.textContent = "Select one key on the layout to borrow for a minute (not the profile key). It is put back when you are done.";
    return;
  }
  body.textContent = `${keyName(state.layer, sel[0])} on ${displayLayerName(state.layers[state.layer].id).toUpperCase()} becomes “Forget this profile” until you are done.`;
  action.hidden = false;
  action.textContent = "Put Forget there";
  action.dataset.act = "borrow";
}

function borrow() {
  const index = [...state.selected][0];
  if (index == null) return;
  const layer = state.layer;
  const original = textAt(layer, index);
  helper.borrowed = { layer, index, original };
  assignBinding(index, FORGET);
  setStatus(`Forget key placed for now. Switch to BT${helper.profile}, then press it.`);
  renderBtHelper();
}

function restore() {
  const { layer, index, original } = helper.borrowed;
  helper.borrowed = null;
  if (state.layer !== layer) selectLayer(layer);
  assignBinding(index, original);
  selectOnly(null);
  setStatus("Forget key removed; the key is back as it was.");
  renderBtHelper();
}

export function btHelperBusy() {
  return !!helper.borrowed;
}

export function initBtHelper() {
  $("bt-profile")?.addEventListener("change", (ev) => {
    helper.profile = Number(ev.target.value);
    renderBtHelper();
  });
  $("bt-helper-go")?.addEventListener("click", (ev) => {
    if (ev.currentTarget.dataset.act === "borrow") borrow();
    else if (ev.currentTarget.dataset.act === "restore") restore();
  });
  // Leaving with the forget key still on the keyboard would leave a trap behind.
  window.addEventListener("beforeunload", (ev) => {
    if (!helper.borrowed) return;
    ev.preventDefault();
    ev.returnValue = "";
  });
}

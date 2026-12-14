import { $ } from "./state.js";
import { setKbLogOpen } from "./keyboard-log.js";

// The stacked layout: a slim rail on the left whose buttons open small cards
// (keyboard, files, log), and a drawer under the keyboard with tabs.

const DRAWER_KEY = "znc-drawer";

function readDrawer() {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAWER_KEY) || "{}");
    return { tab: saved.tab === "combos" ? "combos" : "keys", open: false };
  } catch {
    return { tab: "keys", open: false };
  }
}

// The drawer starts folded on every visit; only the last tab is remembered.
function saveDrawer(d) {
  try {
    localStorage.setItem(DRAWER_KEY, JSON.stringify({ tab: d.tab }));
  } catch {
    /* ignore */
  }
}

let drawer = { tab: "keys", open: false };

function renderDrawer() {
  const root = $("drawer");
  if (!root) return;
  root.classList.toggle("collapsed", !drawer.open);
  root.dataset.tab = drawer.tab;
  const toggle = $("drawer-toggle");
  toggle.setAttribute("aria-expanded", drawer.open ? "true" : "false");
  toggle.setAttribute("aria-label", drawer.open ? "Hide the drawer" : "Show the drawer");
  for (const btn of root.querySelectorAll("[data-drawer-tab]")) {
    const on = btn.dataset.drawerTab === drawer.tab;
    btn.setAttribute("aria-selected", on ? "true" : "false");
    btn.classList.toggle("active", on);
    $(btn.getAttribute("aria-controls")).hidden = !on || !drawer.open;
  }
}

// Opens the drawer on a tab ("keys" or "combos").
export function setDrawerTab(tab) {
  drawer = { ...drawer, tab, open: true };
  saveDrawer(drawer);
  renderDrawer();
}

export function foldDrawer() {
  drawer = { ...drawer, open: false };
  renderDrawer();
}

let openPop = "";

function renderRail() {
  for (const btn of document.querySelectorAll("[data-rail]")) {
    const on = btn.dataset.rail === openPop;
    btn.setAttribute("aria-expanded", on ? "true" : "false");
    btn.classList.toggle("active", on);
    const pop = $(`rail-pop-${btn.dataset.rail}`);
    pop.hidden = !on;
    if (on) pop.style.top = `${btn.offsetTop}px`;
  }
}

export function setRailPop(name) {
  openPop = name || "";
  if (openPop === "log") setKbLogOpen(true);
  renderRail();
}

const ZMK_KEY = "znc-zmk-names";

function setZmkNames(on) {
  $("builder-advanced-panel")?.classList.toggle("zmk-on", on);
  const box = $("builder-zmk");
  if (box) box.checked = on;
  try {
    localStorage.setItem(ZMK_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function initStack() {
  let zmk = false;
  try {
    zmk = localStorage.getItem(ZMK_KEY) === "1";
  } catch {
    /* ignore */
  }
  setZmkNames(zmk);
  $("builder-zmk")?.addEventListener("change", (ev) => setZmkNames(ev.target.checked));
  drawer = readDrawer();
  renderDrawer();
  $("drawer-toggle")?.addEventListener("click", () => {
    drawer = { ...drawer, open: !drawer.open };
    saveDrawer(drawer);
    renderDrawer();
  });
  for (const btn of document.querySelectorAll("[data-drawer-tab]")) {
    btn.addEventListener("click", () => setDrawerTab(btn.dataset.drawerTab));
  }
  for (const btn of document.querySelectorAll("[data-rail]")) {
    btn.addEventListener("click", () => setRailPop(openPop === btn.dataset.rail ? "" : btn.dataset.rail));
  }
  for (const x of document.querySelectorAll(".rail-pop-x")) x.addEventListener("click", () => setRailPop(""));
  document.addEventListener("pointerdown", (ev) => {
    if (openPop && !ev.target.closest(".rail")) setRailPop("");
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && openPop) setRailPop("");
  });
}

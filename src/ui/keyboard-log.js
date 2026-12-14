import { appendLogLine, isTotemLogLine, parseDumpEnd, parseStreamHello } from "../connection/console-log.js";
import { $, state } from "./state.js";
import { setKbBattery } from "./chrome.js";

// Opens the Studio connection and syncs the small set of chrome that
// reflects "we're now talking to a keyboard." Returns the connected client,
// or null if the user cancelled the port picker, nothing was there to
// connect to, or the connection failed. In the ordinary (non-silent) case
// cancellation/failure is also reported via setStatus/setStudioLabel before
// returning; `silent` (used for the on-load auto-connect attempt, where
// "no keyboard plugged in yet" is a normal outcome, not an error) skips that
// reporting and the "Connecting…" label entirely.
const KB_LOG_OPEN_KEY = "keymap-kb-log-open";

export function kbLogIsOpen() {
  try {
    return localStorage.getItem(KB_LOG_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function setKbLogOpen(open) {
  const section = $("kb-log");
  const body = $("kb-log-body");
  const toggle = $("kb-log-toggle");
  if (section) section.classList.toggle("collapsed", !open);
  if (body) body.hidden = !open;
  if (toggle) toggle.setAttribute("aria-expanded", open ? "true" : "false");
  try {
    localStorage.setItem(KB_LOG_OPEN_KEY, open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function setKbLogLive(on) {
  const el = $("kb-log-live");
  if (el) el.hidden = !on;
}

export function setKbLogStatus(text) {
  const el = $("kb-log-status");
  if (el) el.textContent = text;
}

// The legend's key=value glossary only applies to Totem firmware. The retained log exists on
// Totem firmware and on firmware whose zmk-studio-log module has the black box enabled.
function kbLogIsTotem() {
  return state.kbLogTotem || state.profile?.id === "totem";
}

function kbLogHasRetained() {
  return kbLogIsTotem() || state.kbLogBlackBox;
}

export function showKbLogButtons({ enable = false, disable = false, retained = false, clear = false } = {}) {
  const onBtn = $("kb-log-on");
  const offBtn = $("kb-log-off");
  const retainedBtn = $("kb-log-retained");
  const clearBtn = $("kb-log-clear");
  const legend = document.querySelector("#kb-log .kb-log-legend");
  if (onBtn) onBtn.hidden = !enable;
  if (offBtn) offBtn.hidden = !disable;
  if (retainedBtn) retainedBtn.hidden = !(retained && kbLogHasRetained());
  if (clearBtn) clearBtn.hidden = !clear;
  if (legend) legend.hidden = !kbLogIsTotem();
}

// Firmware without a log stream ignores "Enable log", so say so instead of showing an empty panel.
const KB_LOG_SILENT_MS = 4000;

export function watchKbLogSilence() {
  clearTimeout(state.kbLogSilenceTimer);
  state.kbLogHeard = false;
  state.kbLogSilenceTimer = setTimeout(() => {
    if (!state.kbLogOn || state.kbLogHeard) return;
    setKbLogStatus(
      "No log from the keyboard yet. Its firmware needs the zmk-studio-log module, " +
        "and Studio must be connected over USB.",
    );
  }, KB_LOG_SILENT_MS);
}

export async function attachKeyboardLog(client) {
  const lines = $("kb-log-lines");
  if (state.kbConsole) {
    await state.kbConsole.close();
    state.kbConsole = null;
  }
  state.kbLogOn = false;
  state.kbLogTotem = false;
  state.kbLogBlackBox = false;
  clearTimeout(state.kbLogSilenceTimer);
  client.onLog = (line) => {
    state.kbLogHeard = true;
    const hello = parseStreamHello(line);
    if (hello) {
      if (state.kbLogOn) {
        setKbLogStatus(`USB log on (zmk-studio-log v${hello.version}). Disable if typing gets jumpy.`);
      }
      if (hello.blackBox && !state.kbLogBlackBox) {
        state.kbLogBlackBox = true;
        showKbLogButtons({ enable: !state.kbLogOn, disable: state.kbLogOn, retained: true, clear: true });
      }
    }
    const dumpEnd = parseDumpEnd(line);
    if (dumpEnd) {
      setKbLogStatus(
        `Retained log loaded: ${dumpEnd.saved} saved event(s), ${dumpEnd.unsaved} not yet in flash. Live log follows.`,
      );
    }
    if (!state.kbLogTotem && isTotemLogLine(line)) {
      state.kbLogTotem = true;
      showKbLogButtons({ enable: !state.kbLogOn, disable: state.kbLogOn, retained: true, clear: true });
    }
    appendLogLine(lines, line);
    if (/totem_batt /.test(line)) setKbBattery(line);
  };
  client.onBattery = (line) => setKbBattery(line);
  setKbLogStatus("USB log off. Enable to stream printk. Remap still works.");
  showKbLogButtons({ enable: true, disable: false, retained: true, clear: true });
  setKbLogLive(false);
}

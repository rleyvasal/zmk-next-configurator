/**
 * The keyboard's own layout comes first. These helpers remember the layout the
 * last connected keyboard reported, and choose a layout for a .keymap file opened
 * without a keyboard: the current one, then that remembered one, then a built-in.
 */
import { normalizeProfile, profileFromPhysicalKeys } from "./layout.js";

export const DEVICE_LAYOUT_KEY = "keymap-device-layout";

function defaultStorage() {
  return typeof localStorage === "undefined" ? null : localStorage;
}

/** Profile for the layout a connected keyboard reports, or null when it reports none. */
export function deviceProfile(client) {
  const layout = client?.activePhysicalLayout;
  if (!layout?.keys?.length) return null;
  const idPart = String(client.deviceName || layout.name || "keyboard")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return profileFromPhysicalKeys(layout.keys, {
    id: `device-${idPart || "keyboard"}`,
    name: client.deviceName || layout.name || "Connected keyboard",
  });
}

export function rememberDeviceLayout(profile, storage = defaultStorage()) {
  if (!storage || !profile?.keys?.length) return;
  try {
    storage.setItem(DEVICE_LAYOUT_KEY, JSON.stringify({ ...profile, savedAt: Date.now() }));
  } catch {
    // Storage full or blocked: the layout just isn't remembered.
  }
}

export function loadRememberedDeviceLayout(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DEVICE_LAYOUT_KEY);
    return raw ? normalizeProfile(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/**
 * The candidate whose key count matches the most layers in the keymap text; ties go
 * to the earlier candidate. (A keymap can hold other binding lists that happen to
 * match a smaller layout, so "any layer matches" is not enough.)
 * candidates: [{ source, profile } | { source, load: async () => profile }]
 * parse: (text, keyCount) => { layers }
 */
export async function pickLayoutForKeymap(text, candidates, parse) {
  let best = null;
  for (const c of candidates) {
    let profile = c.profile;
    if (!profile && c.load) {
      try {
        profile = await c.load();
      } catch {
        continue;
      }
    }
    if (!profile?.keyCount) continue;
    const layers = parse(text, profile.keyCount).layers.length;
    if (layers > (best?.layers ?? 0)) best = { source: c.source, profile, layers };
  }
  return best ? { source: best.source, profile: best.profile } : null;
}

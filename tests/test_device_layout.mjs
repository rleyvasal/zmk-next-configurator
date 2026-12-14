import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEVICE_LAYOUT_KEY,
  deviceProfile,
  rememberDeviceLayout,
  loadRememberedDeviceLayout,
  pickLayoutForKeymap,
} from "../src/layouts/device-layout.js";
import { normalizeProfile } from "../src/layouts/layout.js";
import { parseKeymap } from "../src/keymap/keymap.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const check = (ok, msg) => {
  if (!ok) throw new Error(msg);
};
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

const keys = [0, 1, 2, 3].map((i) => ({ w: 100, h: 100, x: i < 2 ? i * 100 : 500 + i * 100, y: 0 }));
const client = { deviceName: "Tiny 4", activePhysicalLayout: { name: "Default", keys } };

const dev = deviceProfile(client);
check(dev.keyCount === 4 && dev.name === "Tiny 4" && dev.id === "device-tiny-4", `device profile ${JSON.stringify(dev)}`);
check(deviceProfile({ deviceName: "Old", activePhysicalLayout: null }) === null, "no layout reported → null");
check(deviceProfile({ activePhysicalLayout: { keys: [] } }) === null, "empty layout → null");

const store = memory();
check(loadRememberedDeviceLayout(store) === null, "nothing remembered yet");
rememberDeviceLayout(dev, store);
const back = loadRememberedDeviceLayout(store);
check(back.keyCount === 4 && back.name === "Tiny 4" && back.keys[2].x === dev.keys[2].x, "remembered round trip");
store.setItem(DEVICE_LAYOUT_KEY, "{not json");
check(loadRememberedDeviceLayout(store) === null, "corrupt entry ignored");

const totem = normalizeProfile(JSON.parse(readFileSync(join(root, "layouts/totem.json"), "utf8")));
const split = normalizeProfile(JSON.parse(readFileSync(join(root, "layouts/example-split.json"), "utf8")));
const totemText = readFileSync(join(root, "examples/totem.keymap"), "utf8");
const splitText = readFileSync(join(root, "examples/example-split.keymap"), "utf8");
const candidates = [
  { source: "remembered", profile: dev },
  { source: "builtin", load: async () => split },
  { source: "builtin", load: async () => totem },
];

let pick = await pickLayoutForKeymap(totemText, candidates, parseKeymap);
check(pick?.profile.id === "totem" && pick.source === "builtin", `totem keymap → ${pick?.profile.id}`);
pick = await pickLayoutForKeymap(splitText, candidates, parseKeymap);
check(pick?.profile.id === "example-split", `split keymap → ${pick?.profile.id}`);
const fourKeys = "/ { keymap { compatible = \"zmk,keymap\"; base { bindings = <&kp A &kp B &kp C &kp D>; }; }; };";
pick = await pickLayoutForKeymap(fourKeys, candidates, parseKeymap);
check(pick?.source === "remembered" && pick.profile.name === "Tiny 4", "remembered device layout wins over built-ins");
pick = await pickLayoutForKeymap(fourKeys.replace(" &kp D", ""), candidates, parseKeymap);
check(pick === null, "no layout fits a 3-key keymap");
pick = await pickLayoutForKeymap(splitText, [{ source: "builtin", load: async () => { throw new Error("404"); } }, ...candidates], parseKeymap);
check(pick?.profile.id === "example-split", "a built-in that fails to load is skipped");

console.log("device-layout ok");

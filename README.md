# ZMK Next Configurator

Visual ZMK keymap editor. Geometry comes from a **layout profile**. Works with **any** ZMK keyboard (Corne, Glove80, …). Totem is the first built-in profile, not a hard dependency.

Firmware for Connect and Runtime Config: point your config at `rleyvasal/zmk-next` as in its [quick start](https://github.com/rleyvasal/zmk-next/blob/main/docs/quick-start.md). For the keyboard log panel and battery chips, also add the [zmk-studio-log](https://github.com/rleyvasal/zmk-studio-log) module. Stock ZMK Studio firmware can still **Connect** and change existing bindings only. On macOS, [ZMK Battery](https://github.com/rleyvasal/zmk-next-battery) shows the same battery levels in the menu bar.

> **A personal project, shared as-is.** Built for my own keyboard and shared in case it's useful. Use it, fork it or borrow from it freely, but there's no promise of support, fixes or long-term maintenance. Issues and pull requests are welcome, but may not get an answer.

```
zmk-next-configurator/
├── layouts/            # keyboard definitions (Totem, …)
├── examples/           # sample .keymap files
├── src/
│   ├── core/           # drag, history
│   ├── keymap/         # source-preserving parse/apply
│   ├── behaviors/      # binding inspect / classify
│   ├── connection/     # optional ZMK Studio RPC
│   ├── layouts/        # load JSON / dtsi helper
│   └── ui/             # vanilla web UI
├── apps/web/           # index.html + serve.py
└── tests/
```

## Prepare your keyboard

Live editing needs ZMK Next firmware. An existing ZMK config repo needs two
edits, plus an unlock key in most keymaps: point the `zmk` project in
`config/west.yml` at a ZMK Next release line (`v0.2-branch`), add
`snippet: zmk-next` to the USB/central build in `build.yaml`, and add a
`&studio_unlock` key if the keymap has none (most stock keymaps don't). The
[ZMK Next quick-start](https://github.com/rleyvasal/zmk-next/blob/main/docs/quick-start.md)
has copy-and-paste examples for all three. Any configurator release works with
firmware of the same major and minor version (v0.2.x with v0.2.x).

## Open it in your browser

**https://rleyvasal.github.io/zmk-next-configurator/**

Nothing to install: open the link in Chrome, Edge or another Chromium-based
browser (Web Serial **Connect** doesn't exist in Safari or Firefox) and click
**Connect**. The page runs entirely in your browser; your keymap and keyboard
are never uploaded anywhere. It is published from `main` by
`.github/workflows/pages.yml` after the browser tests pass.

The Linux `dialout` note under *Download and run* applies here too.

## Download and run

To run it offline instead, download the latest `.zip` or `.tar.gz` from
[GitHub Releases](https://github.com/rleyvasal/zmk-next-configurator/releases),
extract it, and launch the file for your platform:

- macOS: double-click `start.command`
- Linux: run `./start.sh`
- Windows: double-click `start.bat`

Python 3 is the only requirement. The launcher starts a local server bound to
`127.0.0.1` and opens the configurator in your browser. Nothing is uploaded to
a hosted ZMK Next service, and no VPS or installation is required. Use a
Chromium-based browser for the Web Serial **Connect** feature.

macOS may quarantine an unsigned downloaded script. If double-clicking is
blocked, Control-click `start.command`, choose **Open**, and confirm once.

On Linux, the browser can open the keyboard's serial port only if your user
may use serial devices. On most distributions that means the `dialout` group
(`uucp` on Arch): run `sudo usermod -aG dialout "$USER"`, then log out and back
in. Until then, **Connect** shows no keyboard or can't open it.

## Run from source

From this repo:

```bash
python3 apps/web/serve.py
```

Open http://127.0.0.1:8766/apps/web/

The layout comes from the keyboard: **Connect** draws the layout the keyboard reports
and remembers it in this browser. Until a keyboard is connected or a keymap is opened,
no board is shown. Without a keyboard, **Load from File** opens a `.keymap` on the layout
that fits it best: the current one, then the last connected keyboard's, then a built-in
template (Totem, Example split). While connected, a file must fit the keyboard, and
writes to the keyboard stay off if the board shown doesn't match it.

**Load from GitHub** scans a public repo (or a local folder path / dropped directory) for both the `.keymap` and the geometry:

1. Finds `**/*.keymap` (prefers `config/*.keymap`)
2. Finds layout sources in order: `zmk-map-layout.json`, `layout.json`, `physical-layout*`, `*transform*.dtsi`, then board/shield `.dtsi`
3. Uses a built-in profile when the repo name matches (Totem, …)
4. Asks you to confirm: *Found: keymap + layout* → **Use these** or **Pick different files**

A repo can ship `zmk-map-layout.json` or `layout.json` so any keyboard loads without a built-in. Raw `.dtsi` is parsed for `key_physical_attrs` and, if needed, the `zmk,matrix-transform` map.

Live **Connect / Apply** is optional (Chrome Web Serial). Standard ZMK Studio firmware can
update only existing bindings. On ZMK Next Runtime Config firmware, the editor detects the
capability, translates the selected layout through the device-reported stock-position map,
then validates and saves a complete immutable snapshot that activates only when the keyboard
is idle. **Restore stock configuration** writes an empty runtime generation while retaining the
previous valid generation as on-device recovery fallback.

When Runtime Config is available, **Runtime objects** edits macros, combos, hold-taps,
mod-morphs, and tap-dances in a local draft. Unsupported types stay hidden. Assign an
object to many keys with `&rt <id>`. **Import from keymap** copies compatible `.keymap`
macros, combos (including layer masks), mod-morphs, tap-dances, and simple hold-taps into that draft
and rewrites their keys to `&rt <id>`. Homerow hold-taps with positional triggers stay firmware-compiled so their timing cannot silently change. A combo or Apply is live only after the firmware activates that generation (lift keys if the UI says waiting for idle).

The draft shows firmware resource use before Apply. Firmware validation errors are
mapped onto the object or key that caused them. **Export snapshot** downloads a portable
JSON editor document (symbolic bindings such as `&kp A`, not the private flash format).
Load that `.json` while connected to restore the local draft; Apply is still the only
persist step. Apply still uploads one complete snapshot; firmware rejects invalid
generations without touching the active configuration.

## UI modules

`src/ui/app.js` only boots the page and wires its events; each area has its own module:

| Module | What |
|---|---|
| `state.js` | the editor state object and `$` |
| `chrome.js` | status line, header buttons, Studio label, battery chips |
| `layers.js` | layer tabs and layer add/rename/reorder/delete |
| `board.js` | drawing the keyboard, selection, drag and drop |
| `palette-panel.js` | the key palette (`palette.js` is the key catalog) |
| `inspect.js` | the key inspector in the side panel |
| `edits.js` | applying bindings, undo/redo |
| `combinations.js`, `combo-dialog.js` | combinations list, builder, combo dialog |
| `layer-picker.js` | "Works on" layer drop-down for combos |
| `behaviors.js`, `macros.js` | hold-tap/mod-morph/tap-dance and macro editors |
| `connection.js`, `keyboard-log.js` | connecting over Web Serial, the keyboard log |
| `device-sync.js` | loading the keyboard's keymap into the editor |
| `live.js` | every write to the connected keyboard, and Apply |
| `runtime-apply.js`, `runtime-editor.js` | Runtime Config apply/restore/banner, object editor |
| `files.js` | open, save, Load from GitHub/folder, layout for an opened keymap |
| `settings-panel.js` | the settings dialog |

## Add a keyboard

No firmware-repo changes required if you **Load from GitHub** and the repo has `zmk-map-layout.json` or a shield `.dtsi` with `key_physical_attrs`.

To ship a built-in: drop `layouts/yourboard.json` (or put `zmk-map-layout.json` in the firmware repo):

```json
{
  "id": "yourboard",
  "name": "Your Board",
  "keyCount": 42,
  "split": true,
  "rows": [12, 12, 12, 6],
  "homeRowBehaviors": ["hml", "hmr"],
  "sampleKeymap": "examples/yourboard.keymap",
  "keys": [
    { "w": 100, "h": 100, "x": 0, "y": 0, "r": 0, "rx": 0, "ry": 0, "hand": "left" }
  ]
}
```

Then add it to `PROFILE_INDEX` in `src/layouts/layout.js`. Units match ZMK `key_physical_attrs` (100 = 1u).

## Colors

Edit hex in `src/ui/theme.js` (`THEME` at the top).

## Tests

```bash
node tests/test_parse.mjs
node tests/test_studio.mjs
node tests/test_layout.mjs
node tests/test_discover.mjs
node tests/test_settings.mjs
node tests/test_combine.mjs
node tests/test_runtime_config.mjs
node tests/test_runtime_import.mjs
node tests/test_runtime_document.mjs
node tests/test_runtime_display.mjs
node tests/test_runtime_activation.mjs
```

Smoke tests drive the real app in headless Chromium and save screenshots to
`tests/smoke/out/`. They read `window.__zmkDebugState`, not pixels.
`tests/smoke/ui.test.mjs` covers the editor without a keyboard: first run, opening
files, layers, assign + undo/redo, drag, palette search, save, settings.
`tests/smoke/keyboard.test.mjs` connects to a fake keyboard (`fake-keyboard.js`: a fake
Web Serial port answering the stock ZMK Studio RPC) and checks connect, auto-connect,
a locked keyboard, a keyboard without a layout, live writes, Apply, and what happens to
unsaved edits on connect. The fake answers ZMK Next Runtime Config as unsupported, so
that protocol still needs a real keyboard.

```bash
npm install   # playwright 1.64.1, matching the cached Chromium build
npm run smoke
```

To test the GitHub Pages build exactly as published (served from a subpath), build it
with `./scripts/build-pages.sh`, serve `_site/` as `/zmk-next-configurator/`, and run
`SMOKE_URL=http://127.0.0.1:<port>/zmk-next-configurator npm run smoke`.

If Chromium can't find `libasound.so.2` and you can't install it system-wide, the runner
uses a user-local copy if present:
`apt-get download libasound2t64 && dpkg -x libasound2t64_*.deb ~/.local/lib/playwright-deps/root`.

`src/connection/fields.generated.js` holds the protobuf field/enum numbers used
by `runtime-config.js` and `studio.js`, generated from `zmk-next-messages`'
`.proto` files (see `scripts/sync-messages.sh`). `test_fields_generated.mjs`
checks it isn't stale, but unlike the tests above it needs `protoc`, the
`~/zmk-venv` Python environment, and a sibling `zmk-next-messages` checkout —
it skips cleanly (not a failure) if any of those aren't present:

```bash
node tests/test_fields_generated.mjs
```

CI runs the same check for real (not just skipped) if a `MESSAGES_REPO_TOKEN`
repo secret is set — a fine-grained PAT scoped to read-only `Contents` on
`zmk-next-messages` only. Without it, CI just skips this one test like a local
run with no sibling checkout.

## Totem

`layouts/totem.json` + `examples/totem.keymap` are the first-class profile. The firmware repo `totem-zmk-config` still owns the production keymap; open that file here after you edit.

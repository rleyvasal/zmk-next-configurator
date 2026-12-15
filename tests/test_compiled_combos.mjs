// The keyboard's own list of compiled combos (GetCompiledCombosRequest), and
// how it becomes the Combinations panel's stock combos without a keymap file.
import { concatBytes, encodeBool, encodeKey, encodeSub, encodeUint32, encodeVarint } from "../src/connection/pb.js";
import { ENUMS, FIELDS } from "../src/connection/fields.generated.js";
import { decodeRuntimeResponse } from "../src/connection/runtime-config.js";
import { editorCombosFromCompiled } from "../src/connection/runtime-display.js";
import { StudioClient } from "../src/connection/studio.js";
import { hidUsage } from "../src/connection/studio-bind.js";

const F = FIELDS.runtime_config;
const FEATURE = ENUMS.runtime_config.RuntimeFeature;

const KP = 5;
const behaviors = [{ id: KP, displayName: "Key Press", param1: [{ name: "", hid: true }], param2: [] }];

function wireCombo({ index, positions, timeout = 0, layerMask = 0, slowRelease = false, output }) {
  return concatBytes([
    encodeUint32(F.ComboDefinition.id, index),
    // Firmware writes every repeated element, position 0 included.
    ...positions.map((p) => concatBytes([encodeKey(F.ComboDefinition.key_positions, 0), encodeVarint(p)])),
    encodeUint32(F.ComboDefinition.timeout_ms, timeout),
    output
      ? encodeSub(
          F.ComboDefinition.output,
          encodeSub(
            F.ActionReference.compiled_behavior,
            concatBytes([
              encodeUint32(F.CompiledBehaviorAction.behavior_id, output.behaviorId),
              encodeUint32(F.CompiledBehaviorAction.param1, output.param1),
              encodeUint32(F.CompiledBehaviorAction.param2, output.param2 || 0),
            ])
          )
        )
      : new Uint8Array(),
    encodeBool(F.ComboDefinition.slow_release, slowRelease),
    encodeUint32(F.ComboDefinition.layer_mask, layerMask),
  ]);
}

// Index 0 has no `id` field on the wire (proto3 zero), which must decode as 0.
const response = concatBytes([
  encodeUint32(F.Response.request_id, 7),
  encodeSub(
    F.Response.get_compiled_combos,
    concatBytes([
      encodeSub(
        F.GetCompiledCombosResponse.combos,
        wireCombo({ index: 0, positions: [0, 1], timeout: 40, layerMask: 1, output: { behaviorId: KP, param1: hidUsage("ESC") } })
      ),
      encodeSub(
        F.GetCompiledCombosResponse.combos,
        wireCombo({ index: 1, positions: [26, 27], slowRelease: true, output: { behaviorId: KP, param1: hidUsage("F5") } })
      ),
      encodeSub(F.GetCompiledCombosResponse.combos, wireCombo({ index: 2, positions: [8, 9], layerMask: 1 })),
    ])
  ),
]);
const decoded = decodeRuntimeResponse(response);
const compiled = decoded.compiledCombos;
if (!compiled || compiled.length !== 3) throw new Error(`decode ${JSON.stringify(decoded)}`);
if (compiled[0].index !== 0 || compiled[0].keyPositions.join(",") !== "0,1" || compiled[0].timeoutMs !== 40) {
  throw new Error(`first combo ${JSON.stringify(compiled[0])}`);
}
if (compiled[0].layerMask !== 1 || compiled[0].output?.compiledBehavior?.behaviorId !== KP) {
  throw new Error(`first combo output ${JSON.stringify(compiled[0])}`);
}
if (!compiled[1].slowRelease || compiled[1].layerMask !== 0) throw new Error(`second combo ${JSON.stringify(compiled[1])}`);
if (compiled[2].output !== null) throw new Error("a combo without an output must decode with output null");

// An empty list is a valid answer (a keymap with no combos), not "no answer".
const empty = decodeRuntimeResponse(
  concatBytes([encodeUint32(F.Response.request_id, 8), concatBytes([Uint8Array.of((F.Response.get_compiled_combos << 3) | 2, 0)])])
);
if (!Array.isArray(empty.compiledCombos) || empty.compiledCombos.length) {
  throw new Error(`empty list ${JSON.stringify(empty)}`);
}

// Editor combos: stock positions map through the selected layout, layer mask
// becomes the editor's layer list ("all" for zero), the output becomes text.
const identity = Array.from({ length: 38 }, (_, i) => i);
const capabilities = { selectedPositionCount: 38, selectedToStockPositions: identity };
const editor = editorCombosFromCompiled(compiled, { capabilities, behaviors, studioLayers: [] });
if (editor.length !== 3) throw new Error(`editor combos ${JSON.stringify(editor)}`);
const esc = editor[0];
if (esc.binding !== "&kp ESC" || esc.positions.join(",") !== "0,1" || JSON.stringify(esc.layers) !== "[0]") {
  throw new Error(`esc combo ${JSON.stringify(esc)}`);
}
if (esc.timeout !== 40 || esc.start !== null || esc.added || esc.deleted || !esc.fromKeyboard) {
  throw new Error(`esc combo shape ${JSON.stringify(esc)}`);
}
if (editor[1].layers !== "all" || !editor[1].slowRelease || editor[1].timeout !== 50) {
  throw new Error(`every-layer combo ${JSON.stringify(editor[1])}`);
}
if (editor[2].binding !== "") throw new Error("no output must give an empty binding");
if (new Set(editor.map((c) => c.id)).size !== editor.length) throw new Error("combo ids must be unique");

// A selected layout that reorders keys: positions follow the mapping.
const swapped = identity.slice();
swapped[0] = 1;
swapped[1] = 0;
const remapped = editorCombosFromCompiled([compiled[0]], {
  capabilities: { selectedPositionCount: 38, selectedToStockPositions: swapped },
  behaviors,
});
if (remapped[0].positions.slice().sort().join(",") !== "0,1") throw new Error(`remapped ${JSON.stringify(remapped)}`);

// A combo on a key the selected layout does not have is left out.
const partial = editorCombosFromCompiled([{ index: 5, keyPositions: [0, 40], layerMask: 0, output: null }], {
  capabilities,
  behaviors,
});
if (partial.length) throw new Error(`out-of-layout combo must be skipped ${JSON.stringify(partial)}`);

// The client asks only firmware that reports the feature.
const old = Object.create(StudioClient.prototype);
old.runtimeCapabilities = { supportedFeatures: [FEATURE.RUNTIME_FEATURE_COMBOS] };
old.call = async () => {
  throw new Error("must not send the request to firmware without the feature");
};
if ((await old.getCompiledCombos()) !== null) throw new Error("old firmware must give null");

const fresh = Object.create(StudioClient.prototype);
fresh.runtimeCapabilities = { supportedFeatures: [FEATURE.RUNTIME_FEATURE_COMPILED_COMBO_LIST] };
fresh.call = async () => ({ runtimeConfig: { compiledCombos: compiled } });
const got = await fresh.getCompiledCombos();
if (got !== compiled || fresh.compiledCombos !== compiled) throw new Error("new firmware must return its list");

console.log("compiled combos ok");

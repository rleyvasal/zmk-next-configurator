// A fake ZMK Studio keyboard behind a fake Web Serial port, for the smoke tests.
// Injected before the app loads (page.addInitScript). It answers the stock Studio
// RPC over the real framing, so the app's own studio.js client is what gets tested.
// Runtime Config (ZMK Next) requests are answered with an error, as stock firmware
// does, so the app falls back to per-key writes.
//
// Config: window.__FAKE_KB_CONFIG = {
//   name, layoutName, keys: [{x,y,w,h,r?,rx?,ry?}], layers: [{id, name, bindings: ["&kp A", ...]}],
//   noLayout?: true,   // firmware reports no physical layout
//   locked?: true,     // Studio starts locked; call __fakeKeyboard.unlock()
//   granted?: true,    // port already allowed in an earlier visit (auto-connect)
// }
// Test hooks on window.__fakeKeyboard: writes (set/save/unsupported), layers() (current
// firmware bindings as text), unlock().
(() => {
  const cfg = window.__FAKE_KB_CONFIG;
  if (!cfg) return;

  const BEHAVIORS = [
    { id: 1, displayName: "Key Press", param1: [{ hid: true }], param2: [{ nil: true }] },
    { id: 2, displayName: "Transparent", param1: [{ nil: true }], param2: [{ nil: true }] },
    { id: 3, displayName: "None", param1: [{ nil: true }], param2: [{ nil: true }] },
    { id: 4, displayName: "Momentary Layer", param1: [{ layer: true }], param2: [{ nil: true }] },
    {
      id: 5,
      displayName: "Bluetooth",
      param1: [
        { name: "BT_CLR", constant: 0 },
        { name: "BT_SEL", constant: 3 },
      ],
      param2: [{ name: "profile" }],
    },
  ];

  const fk = {
    writes: [],
    locked: !!cfg.locked,
    granted: !!cfg.granted,
    unlock() {
      fk.locked = false;
    },
    layers: () => [],
  };
  window.__fakeKeyboard = fk;

  let libs;
  const load = () =>
    (libs ||= Promise.all([
      import(new URL("../../src/connection/pb.js", location.href).href),
      import(new URL("../../src/connection/fields.generated.js", location.href).href),
      import(new URL("../../src/connection/studio.js", location.href).href),
      import(new URL("../../src/connection/studio-bind.js", location.href).href),
    ]).then(([pb, { FIELDS }, studio, bind]) => {
      const studioLayers = cfg.layers.map((l) => ({ id: l.id, name: l.name }));
      const firmware = cfg.layers.map((l) => ({
        id: l.id,
        name: l.name,
        cells: l.bindings.map((text) => {
          const mapped = bind.bindingToCells(text, BEHAVIORS, studioLayers);
          if (!mapped.ok) throw new Error(`fake keyboard can't encode ${text}`);
          return mapped.binding;
        }),
      }));
      fk.layers = () =>
        firmware.map((l) => l.cells.map((c) => bind.cellsToBinding(c, BEHAVIORS, studioLayers).text));
      return { pb, F: FIELDS, studio, bind, firmware, studioLayers };
    }));

  // ---- replies -------------------------------------------------------------
  function handle(L, frame) {
    const { pb, F } = L;
    const cat = (parts) => pb.concatBytes(parts);
    // Always emits the field, even empty (pb.encodeSub drops empty messages).
    const msg = (field, bytes = new Uint8Array()) =>
      cat([pb.encodeKey(field, 2), pb.encodeVarint(bytes.length), bytes]);
    const enumField = (field, value) => cat([pb.encodeKey(field, 0), pb.encodeVarint(value)]);
    const top = pb.decodeFields(frame);
    const id = pb.fieldU32(top, F.studio.Request.request_id);
    if (!id) return null; // not an RPC request (e.g. the log control frame)
    const reply = (subsystem, body) =>
      msg(
        F.studio.Response.request_response,
        cat([pb.encodeUint32(F.studio.RequestResponse.request_id, id), msg(subsystem, body)])
      );
    const error = () =>
      reply(F.studio.RequestResponse.meta, pb.encodeUint32(F.meta.Response.simple_error, 1));
    const RR = F.studio.RequestResponse;
    const has = (fields, n) => fields.has(n);

    const core = pb.fieldMsgs(top, F.studio.Request.core)[0];
    if (core) {
      const C = F.core;
      if (has(core, C.Request.get_device_info)) {
        return reply(RR.core, msg(C.Response.get_device_info, pb.encodeString(C.GetDeviceInfoResponse.name, cfg.name)));
      }
      if (has(core, C.Request.get_lock_state)) return reply(RR.core, enumField(C.Response.get_lock_state, fk.locked ? 0 : 1));
      return error();
    }
    if (fk.locked) return error();

    const behaviors = pb.fieldMsgs(top, F.studio.Request.behaviors)[0];
    if (behaviors) {
      const B = F.behaviors;
      if (has(behaviors, B.Request.list_all_behaviors)) {
        const ids = cat(BEHAVIORS.map((b) => pb.encodeRepeatedUint32(B.ListAllBehaviorsResponse.behaviors, b.id)));
        return reply(RR.behaviors, msg(B.Response.list_all_behaviors, ids));
      }
      const req = pb.fieldMsgs(behaviors, B.Request.get_behavior_details)[0];
      if (req) {
        const b = BEHAVIORS.find((x) => x.id === pb.fieldU32(req, B.GetBehaviorDetailsRequest.behavior_id));
        if (!b) return error();
        const D = B.BehaviorParameterValueDescription;
        const desc = (p) =>
          cat([
            p.nil ? msg(D.nil) : new Uint8Array(),
            p.hid ? msg(D.hid_usage) : new Uint8Array(),
            p.layer ? msg(D.layer_id) : new Uint8Array(),
          ]);
        const S = B.BehaviorBindingParametersSet;
        const set = cat([...b.param1.map((p) => msg(S.param1, desc(p))), ...b.param2.map((p) => msg(S.param2, desc(p)))]);
        const G = B.GetBehaviorDetailsResponse;
        return reply(
          RR.behaviors,
          msg(
            B.Response.get_behavior_details,
            cat([pb.encodeUint32(G.id, b.id), pb.encodeString(G.display_name, b.displayName), msg(G.metadata, set)])
          )
        );
      }
      return error();
    }

    const keymap = pb.fieldMsgs(top, F.studio.Request.keymap)[0];
    if (keymap) {
      const K = F.keymap;
      if (has(keymap, K.Request.get_keymap)) {
        const binding = (c) =>
          msg(
            K.Layer.bindings,
            cat([
              pb.encodeSint32(K.BehaviorBinding.behavior_id, c.behaviorId),
              pb.encodeUint32(K.BehaviorBinding.param1, c.param1),
              pb.encodeUint32(K.BehaviorBinding.param2, c.param2),
            ])
          );
        const layers = L.firmware.map((l) =>
          msg(K.Keymap.layers, cat([pb.encodeUint32(K.Layer.id, l.id), pb.encodeString(K.Layer.name, l.name), ...l.cells.map(binding)]))
        );
        return reply(RR.keymap, msg(K.Response.get_keymap, cat(layers)));
      }
      if (has(keymap, K.Request.get_physical_layouts)) {
        const A = K.KeyPhysicalAttrs;
        const key = (k) =>
          msg(
            K.PhysicalLayout.keys,
            cat([
              pb.encodeSint32(A.width, k.w ?? 100),
              pb.encodeSint32(A.height, k.h ?? 100),
              pb.encodeSint32(A.x, k.x),
              pb.encodeSint32(A.y, k.y),
              pb.encodeSint32(A.r, k.r || 0),
              pb.encodeSint32(A.rx, k.rx || 0),
              pb.encodeSint32(A.ry, k.ry || 0),
            ])
          );
        const layouts = cfg.noLayout
          ? new Uint8Array()
          : msg(K.PhysicalLayouts.layouts, cat([pb.encodeString(K.PhysicalLayout.name, cfg.layoutName || "Default"), ...cfg.keys.map(key)]));
        return reply(RR.keymap, msg(K.Response.get_physical_layouts, layouts));
      }
      const set = pb.fieldMsgs(keymap, K.Request.set_layer_binding)[0];
      if (set) {
        const R = K.SetLayerBindingRequest;
        const layerId = pb.fieldU32(set, R.layer_id);
        const position = pb.fieldU32(set, R.key_position);
        const b = pb.fieldMsgs(set, R.binding)[0] || new Map();
        const cell = {
          behaviorId: pb.unzigzag32(pb.fieldU32(b, K.BehaviorBinding.behavior_id)),
          param1: pb.fieldU32(b, K.BehaviorBinding.param1),
          param2: pb.fieldU32(b, K.BehaviorBinding.param2),
        };
        const layer = L.firmware.find((l) => l.id === layerId);
        if (!layer || position >= layer.cells.length) return reply(RR.keymap, enumField(K.Response.set_layer_binding, 1));
        layer.cells[position] = cell;
        fk.writes.push({ kind: "set", layerId, position, text: L.bind.cellsToBinding(cell, BEHAVIORS, L.studioLayers).text });
        return reply(RR.keymap, enumField(K.Response.set_layer_binding, 0));
      }
      if (has(keymap, K.Request.save_changes)) {
        fk.writes.push({ kind: "save" });
        return reply(RR.keymap, msg(K.Response.save_changes, pb.encodeBool(K.SaveChangesResponse.ok, true)));
      }
      fk.writes.push({ kind: "unsupported", fields: [...keymap.keys()] });
      return error();
    }
    // Runtime Config and anything else: not supported, like stock firmware.
    return error();
  }

  // ---- Web Serial ------------------------------------------------------------
  class FakePort {
    async open() {
      const L = await load();
      this.frameState = { mode: "idle", buf: [] };
      this.readable = new ReadableStream({ start: (c) => (this.ctrl = c) });
      this.writable = new WritableStream({
        write: (chunk) => {
          const { frames, state } = L.studio.deframeAll(chunk, this.frameState);
          this.frameState = state;
          for (const frame of frames) {
            const resp = handle(L, frame);
            if (resp) this.ctrl.enqueue(L.studio.frameBytes(resp));
          }
        },
      });
    }
    async close() {
      try {
        this.ctrl?.close();
      } catch {
        /* already closed */
      }
    }
    async setSignals() {}
    getInfo() {
      return { usbVendorId: 0x1d50, usbProductId: 0x615e };
    }
  }

  const port = new FakePort();
  const serial = new EventTarget();
  serial.getPorts = async () => (fk.granted && !fk.unplugged ? [port] : []);
  serial.requestPort = async () => {
    fk.granted = true;
    return port;
  };
  Object.defineProperty(navigator, "serial", { configurable: true, value: serial });
  // Pull the cable: the read stream fails and the browser fires "disconnect".
  fk.unplug = () => {
    fk.unplugged = true;
    try {
      port.ctrl?.error(new DOMException("The device has been lost.", "NetworkError"));
    } catch {
      /* already closed */
    }
    serial.dispatchEvent(new Event("disconnect"));
  };
  fk.plugIn = () => {
    fk.unplugged = false;
    serial.dispatchEvent(new Event("connect"));
  };
})();

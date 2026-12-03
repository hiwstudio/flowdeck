globalThis.FD = globalThis.FD || {};

// Dormant until the toolbar click routes MOUNT_PANEL here. Also answers the
// worker's heartbeat ping — an answer means the engine room is alive.
(() => {
  const { Msg } = FD.types;
  FD.bus.on(Msg.HEARTBEAT, () => ({ alive: true }));
  FD.bus.on(Msg.MOUNT_PANEL, () => { FD.panel.toggle(); return { ok: true }; });
})();

// Shared by the QA scripts: names what the renderer draws in a frame.
//
// Three.js announces each Scene to `__THREE_DEVTOOLS__`; the probe listens for that and hangs a counter on every
// drawable's onAfterRender / onAfterShadow. In the page:
//
//   __drawProbe.arm();            // hook anything new, clear the tally
//   __riftide.renderNow();
//   __drawProbe.read();           // ["  3 colour   1 shadow  name/path [Mesh x18 MeshStandardMaterial]", ...]
//
// The full-screen post passes are drawn from a scene of their own and show up as "(unnamed) [Mesh ShaderMaterial]".
export async function installDrawProbe(page) {
  await page.addInitScript(() => {
    const hub = new EventTarget();
    const scenes = [];
    hub.addEventListener('observe', (e) => {
      if (e.detail && e.detail.isScene) scenes.push(e.detail);
    });
    window.__THREE_DEVTOOLS__ = hub;

    const hooked = new WeakSet();
    let tally = new Map();
    const label = (o) => {
      const parts = [];
      for (let n = o, i = 0; n && i < 4; n = n.parent, i++) if (n.name) parts.unshift(n.name);
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      return `${parts.join('/') || '(unnamed)'} [${o.type}${o.isInstancedMesh ? ` x${o.count}` : ''} ${mat ? mat.type : '-'}]`;
    };
    const bump = (o, pass) => {
      const key = label(o);
      const row = tally.get(key) ?? { colour: 0, shadow: 0 };
      row[pass]++;
      tally.set(key, row);
    };

    window.__drawProbe = {
      arm() {
        tally = new Map();
        for (const scene of scenes) {
          scene.traverse((o) => {
            if ((!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) || hooked.has(o)) return;
            hooked.add(o);
            const afterRender = o.onAfterRender;
            const afterShadow = o.onAfterShadow;
            o.onAfterRender = function (...a) {
              bump(o, 'colour');
              return afterRender.apply(this, a);
            };
            o.onAfterShadow = function (...a) {
              bump(o, 'shadow');
              return afterShadow.apply(this, a);
            };
          });
        }
      },
      read() {
        return [...tally.entries()]
          .sort((a, b) => b[1].colour + b[1].shadow - (a[1].colour + a[1].shadow))
          .map(([k, r]) => `${String(r.colour).padStart(3)} colour ${String(r.shadow).padStart(3)} shadow  ${k}`);
      },
    };
  });
}

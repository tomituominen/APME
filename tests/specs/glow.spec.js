// Note glow halo when zoomed far out. shadowBlur is not scaled by the canvas
// transform (it is NOTE_GLOW_BLUR / scale output pixels), so the halo's reach
// in canvas units grows as the zoom drops. The area the glow is clipped to
// (and culled by) has to grow with it, or a fitted large map shows the halo
// cut off in a straight edge.
const { test, expect, loadMermaid } = require("../helpers/app");

test.use({ deviceScaleFactor: 1 });

/*  A tight group of noted nodes: their halos add up, so the cut at the end of
    the outermost one is well above the 8-bit rounding noise of a single halo. */
const IDS = ["a", "b", "c", "d", "e", "f", "g", "h"];
const GRAPH = [
  "flowchart LR",
  '%% APM-DATA: ' + JSON.stringify({
    v: 1, dir: "LR", master: "a",
    pos: Object.fromEntries(IDS.map((id, i) => [id, [(i % 4) * 90, Math.floor(i / 4) * 90]])),
    notes: Object.fromEntries(IDS.map((id) => [id, "note " + id])),
  }),
  ...IDS.map((id) => `  ${id}(("${id}"))`),
  ...IDS.map((id) => `  style ${id} fill:#b3434a`),
].join("\n");

for (const scale of [0.15, 0.1]) {
  test(`the note glow halo is not cut off in a straight edge at scale ${scale}`, async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.waitForTimeout(200);
    const r = await app.evaluate(async (s) => {
      const net = window.__apme.network;
      net.moveTo({ scale: s, position: { x: 135, y: 45 }, animation: false });
      /*  Several frames at one scale: the settled (sprite) path, which has
          the same clip as the direct one. */
      for (let i = 0; i < 5; i++) { net.redraw(); await new Promise((d) => setTimeout(d, 50)); }
      const cv = document.querySelector("#network canvas");
      const g = window.__apme.visNodeGeometry("a");
      const n = window.__apme.nodes.get("a");
      const sc = net.getScale();
      const c = net.canvasToDOM({ x: 0, y: 0 });
      const dpr = cv.width / cv.getBoundingClientRect().width;
      const cx = Math.round(c.x * dpr);
      /*  A row a little below the node's centre line: the canvas draws a dot
          grid, and the centre line runs through a row of dots. */
      const cy = Math.round(c.y * dpr) + 12;
      const appRow = cv.getContext("2d").getImageData(0, cy, cv.width, 1).data;
      /*  Reference, measured in this same browser: the app's own glow routine
          on a blank canvas at the same transform, with a clip rect so large
          it never clips. How far the blur's tail reaches depends on the
          rasteriser, so the app is compared with this, not with a constant. */
      const ref = document.createElement("canvas");
      ref.width = cv.width; ref.height = cv.height;
      const rctx = ref.getContext("2d");
      rctx.setTransform(sc * dpr, 0, 0, sc * dpr, c.x * dpr, c.y * dpr);
      window.__apme.paintNoteGlow(rctx, n, g, 1e5, 1e5, window.__apme.noteGlowColor(n), sc);
      const refRow = rctx.getImageData(0, cy, cv.width, 1).data;
      const at = (row, d) => row[(cx - d) * 4 + 3];   /* d output pixels left of the node's centre */
      const half = (g.width || 2 * g.radius) / 2;
      /*  Where the old, tight clip ended: the node plus 5 + 31 / scale + 4
          canvas units. Look just past it for a point the reference reaches. */
      const oldEdge = Math.round((half + 5 + 31 / sc + 4) * sc * dpr);
      for (let d = oldEdge + 4; d > oldEdge; d--) {
        if (at(refRow, d) >= 2) return { d, ref: at(refRow, d), app: at(appRow, d), oldEdge };
      }
      return { skip: true, oldEdge, refAtEdge: at(refRow, oldEdge + 1) };
    }, scale);
    test.skip(!!r.skip, `this browser's blur does not reach past the old clip edge (reference alpha ${r.refAtEdge}), so no cut is possible here`);
    /*  Past the old clip edge the halo is faint, but it must be there: at
        least half of what the unclipped reference paints (the app also has
        the other nodes' halos, which only add). Without the fix it is 0. */
    expect(r.app, `alpha ${r.d} px left of the node centre (old edge at ${r.oldEdge}), reference ${r.ref}`).toBeGreaterThanOrEqual(Math.ceil(r.ref / 2));
  });
}

/*  Zoomed far out the halo is cached at low resolution (#58). Blurring the
    tiny low-resolution stroke directly lost much of the faint tail to the
    browser's 8-bit blur mask: the halo came out about a third dimmer and
    shorter than the glow painted directly (0.6 to 0.7 of its light in
    Chromium, about 0.85 in WebKit; 0.85 to 1.05 now). Compare the light
    along a row outside one node with the app's own glow routine. */
const ONE = [
  "flowchart LR",
  '%% APM-DATA: {"v":1,"dir":"LR","master":"a","pos":{"a":[0,0]},"notes":{"a":"x"}}',
  '  a(("a"))',
  "  style a fill:#b3434a",
].join("\n");

for (const scale of [0.3, 0.15]) {
  test(`a far-out note glow is as bright as one painted directly at scale ${scale}`, async ({ app }) => {
    await loadMermaid(app, ONE);
    await app.waitForTimeout(200);
    const r = await app.evaluate(async (s) => {
      const A = window.__apme, net = A.network;
      net.unselectAll();
      net.moveTo({ scale: s, position: { x: 0, y: 0 }, animation: false });
      for (let i = 0; i < 6; i++) { net.redraw(); await new Promise((d) => setTimeout(d, 50)); }
      const cv = document.querySelector("#network canvas");
      const g = A.visNodeGeometry("a"), n = A.nodes.get("a"), sc = net.getScale();
      const c = net.canvasToDOM({ x: 0, y: 0 });
      const dpr = cv.width / cv.getBoundingClientRect().width;
      const cx = Math.round(c.x * dpr), cy = Math.round(c.y * dpr) + 12;
      const appRow = cv.getContext("2d").getImageData(0, cy, cv.width, 1).data;
      /*  The same row without the note: the canvas also draws a dot grid,
          so the glow is the difference. */
      A.nodes.update({ id: "a", _note: "" });
      net.redraw(); await new Promise((d) => setTimeout(d, 50));
      const bareRow = cv.getContext("2d").getImageData(0, cy, cv.width, 1).data;
      const ref = document.createElement("canvas");
      ref.width = cv.width; ref.height = cv.height;
      const rctx = ref.getContext("2d");
      rctx.setTransform(sc * dpr, 0, 0, sc * dpr, c.x * dpr, c.y * dpr);
      A.paintNoteGlow(rctx, n, g, 1e5, 1e5, A.noteGlowColor(n), sc);
      const refRow = rctx.getImageData(0, cy, cv.width, 1).data;
      /*  From just outside the ring to as far as the reference reaches. */
      const half = (g.width || 2 * g.radius) / 2;
      const from = Math.ceil((half + 5 + 3 / sc) * sc * dpr) + 3;
      let a = 0, b = 0;
      for (let d = from; d < cx; d++) {
        const i = (cx - d) * 4 + 3;
        a += Math.max(0, appRow[i] - bareRow[i]); b += refRow[i];
      }
      return { app: a, ref: b };
    }, scale);
    expect(r.ref, "the reference glow reaches past the ring").toBeGreaterThan(50);
    expect(r.app / r.ref, `halo light ${r.app} against ${r.ref} painted directly`).toBeGreaterThan(0.8);
  });
}

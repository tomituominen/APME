// Note glow halo when zoomed far out. shadowBlur is not scaled by the canvas
// transform (it is NOTE_GLOW_BLUR / scale output pixels), so the halo's reach
// in canvas units grows as the zoom drops. The area the glow is clipped to
// (and culled by) has to grow with it, or a fitted large map shows the halo
// cut off in a straight edge.
const { test, expect, loadMermaid, newTab } = require("../helpers/app");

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
    /*  Past the old clip edge the halo is faint, but it must be there.
        Without the fix it is 0. (Not compared with the reference's level:
        on Linux the reference canvas comes out brighter than anything the
        app paints, even directly.) */
    expect(r.app, `alpha ${r.d} px left of the node centre (old edge at ${r.oldEdge}), reference ${r.ref}`).toBeGreaterThanOrEqual(1);
  });
}

/*  Zoomed far out the halo is cached at low resolution (#58). Blurring the
    tiny low-resolution stroke directly lost much of the faint tail to the
    browser's 8-bit blur mask: the halo came out about a third dimmer and
    shorter. The reference is the app's own direct paint: the first frame
    after a zoom change paints every glow directly (no sprites yet), the
    following ones use the cache. Since #59 that first frame shrinks halos
    the same way as the cache where faint shadows do not add up (Chromium),
    so here it is made to paint them straight onto the view, which for one
    lone glow is what the cache should match. Each is measured against the same view
    without the note (the canvas also draws a dot grid). 7d0e586 gave 0.62
    of the direct light in Chromium at scale 0.15 (0.85 in WebKit, which this
    does not catch). Now: 0.93 to 1.06 on macOS; on Linux 0.85 (Chromium) and
    0.89 to 0.97 (Firefox), the rest lost to 8-bit rounding when the shared
    layer is scaled up (smoother scaling recovers it in Chromium but costs
    about 20 to 80 percent more per frame at 2x, for under one alpha level). */
const ONE = [
  "flowchart LR",
  '%% APM-DATA: {"v":1,"dir":"LR","master":"a","pos":{"a":[0,0]},"notes":{"a":"x"}}',
  '  a(("a"))',
  "  style a fill:#b3434a",
].join("\n");

for (const scale of [0.3, 0.15]) {
  test(`a far-out note glow from the cache is as bright as one painted directly at scale ${scale}`, async ({ app }) => {
    await loadMermaid(app, ONE);
    await app.waitForTimeout(200);
    const r = await app.evaluate(async (s) => {
      const A = window.__apme, net = A.network;
      net.unselectAll();
      const cv = document.querySelector("#network canvas");
      const grab = () => cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
      net.moveTo({ scale: s, position: { x: 0, y: 0 }, animation: false });
      A.setGlowShadowsAddUp(true);   /* the plain direct paint, even in Chromium */
      A.visRedrawNow();
      const direct = grab();
      A.setGlowShadowsAddUp(null);
      for (let i = 0; i < 6; i++) { A.visRedrawNow(); await new Promise((d) => setTimeout(d, 30)); }
      const cached = grab();
      A.nodes.update({ id: "a", _note: "" });
      A.visRedrawNow();
      const bare = grab();
      const light = (x) => { let t = 0; for (let i = 3; i < x.length; i += 4) t += Math.max(0, x[i] - bare[i]); return t; };
      return { direct: light(direct), cached: light(cached) };
    }, scale);
    expect(r.direct, "the glow shows").toBeGreaterThan(1000);
    const ratio = r.cached / r.direct;
    expect(ratio, `cached glow light ${r.cached} against ${r.direct} painted directly`).toBeGreaterThan(0.75);
    expect(ratio, `cached glow light ${r.cached} against ${r.direct} painted directly`).toBeLessThan(1.2);
  });
}

/*  A canvas shadow's blur is in device pixels, so the same blur spread a
    glow over twice as many CSS pixels on a 1x screen as on a 2x one (#63).
    The same view at pixel ratios 1 and 2: how far, in CSS pixels, the
    halo's light lies past the crisp ring, on a row through the node, with
    the same view without the note subtracted (the canvas also draws a dot
    grid). Before the fix the 1x halo spread 2.0 to 2.3 times as far
    (Chromium and WebKit, macOS); now 0.87 to 1.0. */
for (const s of [1, 0.3]) {
  test(`a note glow spreads as far at pixel ratio 1 as at 2 at scale ${s} (#63)`, async ({ browser }) => {
    const map = (note) => ONE.replace('"notes":{"a":"x"}', note ? '"notes":{"a":"x"}' : '"notes":{}');
    expect(map(false), "the no-note map differs").not.toBe(ONE);
    const spread = {};
    for (const ratio of [1, 2]) {
      const ctx = await browser.newContext({ deviceScaleFactor: ratio });
      const rows = [];
      for (const note of [true, false]) {
        const page = await newTab(ctx);
        await loadMermaid(page, map(note));
        await page.waitForTimeout(200);
        rows.push(await page.evaluate(async (s) => {
          const A = window.__apme, net = A.network;
          net.moveTo({ scale: s, position: { x: 0, y: 0 }, animation: false });
          for (let i = 0; i < 6; i++) { net.redraw(); await new Promise((d) => setTimeout(d, 50)); }
          const cv = document.querySelector("#network canvas");
          const dpr = cv.width / cv.getBoundingClientRect().width;
          const c = net.canvasToDOM({ x: 0, y: 0 });
          const g = A.visNodeGeometry("a");
          const cx = Math.round(c.x * dpr), cy = Math.round((c.y + 3) * dpr);
          const d = cv.getContext("2d").getImageData(0, cy, cx, 1).data;
          const L = [];
          for (let x = cx - 1; x >= 0; x--) L.push(d[x * 4] + d[x * 4 + 1] + d[x * 4 + 2]);
          /*  Past the body, the 5 unit outset and the 3 px ring. */
          return { dpr, L, from: Math.ceil(((g.width || 2 * g.radius) / 2 + 5) * s * dpr + 3 * dpr) };
        }, s));
        await page.close();
      }
      await ctx.close();
      const [a, b] = rows;
      expect(a.dpr).toBe(ratio);
      let sum = 0, mom = 0;
      for (let i = a.from; i < Math.min(a.L.length, b.L.length); i++) {
        const v = Math.max(0, a.L[i] - b.L[i]);
        sum += v; mom += v * (i - a.from) / a.dpr;
      }
      expect(sum, `halo light at pixel ratio ${ratio}`).toBeGreaterThan(0);
      spread[ratio] = mom / sum;
    }
    const r = spread[1] / spread[2];
    expect(r, `mean CSS px the halo reaches past the ring: ${spread[1].toFixed(2)} at 1x, ${spread[2].toFixed(2)} at 2x`).toBeGreaterThan(0.75);
    expect(r).toBeLessThan(1.33);
  });
}

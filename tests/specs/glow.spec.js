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
      const c = net.canvasToDOM({ x: 0, y: 0 });
      const dpr = cv.width / cv.getBoundingClientRect().width;
      const cx = Math.round(c.x * dpr);
      /*  A row a little below the node's centre line: the canvas draws a dot
          grid, and the centre line runs through a row of dots. */
      const cy = Math.round(c.y * dpr) + 12;
      const row = cv.getContext("2d").getImageData(0, cy, cv.width, 1).data;
      const alpha = (d) => row[(cx - d) * 4 + 3];   /* d output pixels left of the node's centre */
      const half = (g.width || 2 * g.radius) / 2;
      /*  Where the old, tight clip ended: the node plus 5 + 31 / scale + 4
          canvas units. */
      const oldEdge = Math.round((half + 5 + 31 / s + 4) * s * dpr);
      return { oldEdge, pastOld: alpha(oldEdge + 8) };
    }, scale);
    /*  The halo is faint this far out (its blur is 14 / scale output pixels),
        but it carries on past the old edge instead of being cut to nothing
        there (without the fix this is 0). */
    expect(r.pastOld).toBeGreaterThanOrEqual(3);
  });
}

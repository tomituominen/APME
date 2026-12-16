// Node drop shadows. A canvas shadow's blur and offset are in device pixels,
// so the same shadow was twice as large, in CSS pixels, on a 1x screen as on
// a 2x one (#65). They are now given for a 2x screen and scaled by the pixel
// ratio, like the note glows (#63).
const { test, expect, loadMermaid, newTab } = require("../helpers/app");

const map = (far) => {
  const at = (x) => (far ? [5000 + x, 5000] : [x, 0]);
  return [
    "flowchart LR",
    /*  The master is out of the way: it is drawn with more than a shadow. */
    "%% APM-DATA: " + JSON.stringify({ v: 1, dir: "LR", master: "m", pos: { m: [-3000, -3000], c: at(-400), b: at(0), d: at(400) } }),
    '  m(("m"))',
    '  c(("c"))',
    '  b["box"]',
    '  d[("db")]',
    "  style c fill:#b3434a",
    "  style b fill:#c86c17",
    "  style d fill:#008038",
  ].join("\n");
};

/*  Darkness the node adds below its bottom edge, on a column through its
    centre: the sum (per CSS pixel) and its mean distance in CSS pixels
    from the edge, against the same view with the nodes elsewhere. */
const IDS = ["c", "b", "d"];
async function columns(page) {
  return page.evaluate(async (ids) => {
    const A = window.__apme, net = A.network;
    net.moveTo({ scale: 1, position: { x: 0, y: 0 }, animation: false });
    A.visRedrawNow();
    const cv = document.querySelector("#network canvas");
    const dpr = cv.width / cv.getBoundingClientRect().width;
    const ctx = cv.getContext("2d");
    const out = {};
    for (const id of ids) {
      /*  The column under where the node is in the near map; the far map
          has the same node ids, so look them up in the near layout. */
      const x = Math.round((cv.width / 2 + { c: -400, b: 0, d: 400 }[id] * dpr));
      const d = ctx.getImageData(x, 0, 1, cv.height).data;
      const lum = [];
      for (let i = 0; i < d.length; i += 4) lum.push(d[i + 3] * (765 - d[i] - d[i + 1] - d[i + 2]) / 765);   /* dark opacity */
      out[id] = lum;
    }
    const g = {};
    for (const id of ids) { const v = A.visNodeGeometry(id); g[id] = v && { y: v.y, half: (v.height || 2 * v.radius) / 2 }; }
    return { dpr, h: cv.height, cy: net.canvasToDOM({ x: 0, y: 0 }).y * dpr, cols: out, g };
  }, IDS);
}
async function shadows(browser, ratio, switchTo) {
  const ctx = await browser.newContext({ deviceScaleFactor: ratio });
  const shots = [];
  let ratioNow = ratio;
  for (const far of [false, true]) {
    const page = await newTab(ctx);
    await loadMermaid(page, map(far));
    await page.waitForTimeout(200);
    if (switchTo) {
      const cdp = await ctx.newCDPSession(page);
      const vp = page.viewportSize();
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: vp.width, height: vp.height, deviceScaleFactor: switchTo, mobile: false });
      await page.waitForFunction((r) => window.devicePixelRatio === r, switchTo);
      /*  The change itself draws nothing here (an emulated change fires no
          resize). The canvas takes the new ratio on the next frame, and
          that frame notices it and sets the shadow just after. */
      await page.evaluate(() => window.__apme.visRedrawNow());
      await page.waitForTimeout(200);
      ratioNow = switchTo;
    }
    shots.push(await columns(page));
    await page.close();
  }
  await ctx.close();
  const [a, base] = shots;
  expect(a.dpr).toBe(ratioNow);
  const res = {};
  for (const id of IDS) {
    /*  Past the bottom edge and its 3 unit border. */
    const y = Math.ceil(a.cy + (a.g[id].half + 3) * a.dpr);
    let sum = 0, mom = 0;
    for (let yy = y; yy < Math.min(a.h, y + 80 * a.dpr); yy++) {
      const v = Math.max(0, a.cols[id][yy] - base.cols[id][yy]);
      sum += v; mom += v * (yy - y) / a.dpr;
    }
    res[id] = { sum: sum / a.dpr, mean: mom / sum };
  }
  return res;
}

test("node drop shadows are the same size at pixel ratios 1 and 2 (#65)", async ({ browser }) => {
  test.setTimeout(60000);
  const one = await shadows(browser, 1), two = await shadows(browser, 2);
  for (const id of ["c", "b", "d"]) {
    const what = `${id === "d" ? "database" : id === "b" ? "box" : "circle"} shadow, mean CSS px below the edge ${one[id].mean.toFixed(2)} at 1x, ${two[id].mean.toFixed(2)} at 2x`;
    expect(one[id].sum, what).toBeGreaterThan(0);
    expect(two[id].sum, what).toBeGreaterThan(0);
    expect(one[id].mean / two[id].mean, what).toBeGreaterThan(0.75);
    expect(one[id].mean / two[id].mean, what).toBeLessThan(1.33);
  }
});

test("node drop shadows follow a change of pixel ratio (#65)", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "changes the pixel ratio through the Chrome DevTools Protocol");
  test.setTimeout(60000);
  const moved = await shadows(browser, 2, 1), one = await shadows(browser, 1);
  for (const id of ["c", "b", "d"]) {
    const what = `${id}: mean CSS px below the edge ${moved[id].mean.toFixed(2)} after moving to 1x, ${one[id].mean.toFixed(2)} opened at 1x`;
    expect(moved[id].mean / one[id].mean, what).toBeGreaterThan(0.75);
    expect(moved[id].mean / one[id].mean, what).toBeLessThan(1.33);
  }
});

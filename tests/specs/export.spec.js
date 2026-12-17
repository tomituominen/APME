// PNG image export: whole graph at 2x regardless of zoom, dark or light
// theme, numbered note badges with a Notes legend underneath, downloaded or
// copied to the clipboard. Exporting must never disturb the view, the
// selection, or the graph itself.
const { test, expect, loadMermaid, readRepoFile, newTab } = require("../helpers/app");

const SAMPLE = readRepoFile("sample-graph.md");
const BG = { dark: [0x14, 0x17, 0x1c], light: [0xff, 0xff, 0xff] };
const BADGE = { dark: [0xec, 0xf0, 0xf6], light: [0x1b, 0x1f, 0x24] };

/** Width and height from a PNG's IHDR chunk. */
function pngSize(buf) {
  expect(buf.subarray(0, 8).toString("hex"), "PNG signature").toBe("89504e470d0a1a0a");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Render an export in the page; returns its size, the requested pixels, a
    checksum of every pixel, and the distinct colours in the top-left
    120x120 px corner (pure background in every test graph). */
function render(page, theme, pixels = []) {
  return page.evaluate(([t, px]) => {
    const c = window.__apme.renderExportImage(t);
    if (!c) return null;
    const ctx = c.getContext("2d");
    const all = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < all.length; i++) sum = (sum * 31 + all[i]) | 0;
    const corner = ctx.getImageData(0, 0, 120, 120).data;
    const colours = new Set();
    for (let i = 0; i < corner.length; i += 4) colours.add(corner[i] + "," + corner[i + 1] + "," + corner[i + 2]);
    return {
      width: c.width,
      height: c.height,
      checksum: sum,
      corner: [...colours],
      pixels: px.map(([x, y]) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3))),
    };
  }, [theme, pixels]);
}

function close(a, b, tol = 6) {
  return a.every((v, i) => Math.abs(v - b[i]) <= tol);
}

async function openPanel(page) {
  await page.click("#btn-export");
  await expect(page.locator("#export-panel")).toBeVisible();
}

test("Download saves a PNG named after the graph file", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  const expected = await render(app, "dark");

  await openPanel(app);
  const [download] = await Promise.all([
    app.waitForEvent("download"),
    app.click("#export-panel .ep-download"),
  ]);
  expect(download.suggestedFilename()).toBe("sample-graph.png");
  const buf = require("fs").readFileSync(await download.path());
  expect(pngSize(buf)).toEqual({ width: expected.width, height: expected.height });
  await expect(app.locator("#export-panel")).toBeHidden();
  await expect(app.locator("#status")).toContainText("Exported sample-graph.png");
});

test("the whole graph is exported at 2x whatever the zoom", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  const bounds = await app.evaluate(() => window.__apme.exportBounds({ aura: true }));
  const fitted = await render(app, "dark");
  await app.evaluate(() => window.__apme.network.moveTo({ position: { x: 900, y: -700 }, scale: 0.15 }));
  const zoomedOut = await render(app, "dark");
  await app.evaluate(() => window.__apme.network.moveTo({ position: { x: 0, y: 0 }, scale: 3 }));
  const zoomedIn = await render(app, "dark");

  expect(fitted.width).toBe(Math.round(bounds.w * 2));
  for (const r of [zoomedOut, zoomedIn]) {
    expect({ width: r.width, height: r.height }).toEqual({ width: fitted.width, height: fitted.height });
    expect(r.checksum, "identical pixels at any zoom").toBe(fitted.checksum);
  }
});

for (const theme of ["dark", "light"]) {
  test(`${theme} theme: background and numbered note badges`, async ({ app }) => {
    await loadMermaid(app, SAMPLE, "sample-graph.md");
    // Where badge 1 (on n5, a box) lands in the image: its bbox's top-right.
    const spot = await app.evaluate((t) => {
      const A = window.__apme;
      A.renderExportImage(t);   /* measures nodes the same way the next render does */
      const b = A.exportBounds({ aura: t === "dark" });
      const bb = A.visNodeGeometry("n5").bbox;
      const left = b.cx - b.w / 2, top = b.cy - b.h / 2;
      // A point inside the badge circle, clear of its digit.
      return { x: (bb.right - 4 - 10 - left) * 2, y: (bb.top + 4 - top) * 2 };
    }, theme);
    const r = await render(app, theme, [[1, 1], [spot.x, spot.y]]);
    // Plain background: no on-screen dot grid.
    expect(r.corner).toEqual([BG[theme].join(",")]);
    expect(close(r.pixels[1], BADGE[theme], 20), `badge ${r.pixels[1]}`).toBe(true);
  });
}

test("notes add a legend below the graph", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  const withNotes = await render(app, "light");
  await app.evaluate(() => {
    const A = window.__apme;
    A.nodes.update([{ id: "n5", _note: "" }, { id: "n7", _note: "" }]);
  });
  const without = await render(app, "light");
  const bounds = await app.evaluate(() => window.__apme.exportBounds({ aura: false }));

  expect(without.height).toBe(Math.round(bounds.h * 2));
  expect(withNotes.height).toBeGreaterThan(without.height + 2 * 100);
});

test("exporting leaves the view, selection and graph untouched", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  await app.waitForTimeout(150);   /* let the load's own fit-to-view run first */
  await app.evaluate(() => {
    const net = window.__apme.network;
    net.selectNodes(["n5"]);
    net.moveTo({ position: { x: -200, y: 40 }, scale: 0.8 });
  });
  const state = () => app.evaluate(() => {
    const net = window.__apme.network;
    const v = net.getViewPosition();
    return {
      x: Math.round(v.x), y: Math.round(v.y), scale: net.getScale(),
      selected: net.getSelectedNodes(),
      size: window.__apme.viewSize(),
      md: window.__apme.exportMermaid(),
    };
  });
  const before = await state();
  expect(before.selected).toEqual(["n5"]);

  await openPanel(app);
  await Promise.all([app.waitForEvent("download"), app.click("#export-panel .ep-download")]);
  expect(await state()).toEqual(before);

  // No undo step either: a freshly loaded graph has nothing to undo, and
  // the export must not have added anything.
  await app.evaluate(() => window.__apme.undo());
  expect((await state()).md).toBe(before.md);
});

test("an empty canvas exports nothing", async ({ app }) => {
  await openPanel(app);
  await app.click("#export-panel .ep-download");
  await expect(app.locator("#status")).toContainText("Nothing to export");
});

test("the panel toggles, closes on Escape and remembers the theme", async ({ app }) => {
  const panel = app.locator("#export-panel");
  await openPanel(app);
  await app.click("#btn-export");
  await expect(panel).toBeHidden();

  await openPanel(app);
  await expect(panel.locator('input[value="dark"]')).toBeChecked();
  await panel.locator('input[value="light"]').check();
  await app.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  await app.reload();
  await app.waitForFunction(() => !!window.__apme);
  await openPanel(app);
  await expect(panel.locator('input[value="light"]')).toBeChecked();
});

test.describe("on a secure origin", () => {
  test.use({ origin: "http://localhost:4173" });

  test("Copy puts the PNG on the clipboard", async ({ app, context, browserName }) => {
    test.skip(browserName !== "chromium", "Playwright can only grant clipboard permissions in Chromium");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://localhost:4173" });
    await loadMermaid(app, SAMPLE, "sample-graph.md");
    const expected = await render(app, "dark");
    await openPanel(app);
    await app.click("#export-panel .ep-copy");
    await expect(app.locator("#status")).toContainText("Image copied");

    const size = await app.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const blob = await items[0].getType("image/png");
      const bmp = await createImageBitmap(blob);
      return { width: bmp.width, height: bmp.height };
    });
    expect(size).toEqual({ width: expected.width, height: expected.height });
  });
});

test("Copy falls back to a download where the clipboard is unavailable", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  expect(await app.evaluate(() => window.isSecureContext)).toBe(false);
  await openPanel(app);
  const [download] = await Promise.all([
    app.waitForEvent("download"),
    app.click("#export-panel .ep-copy"),
  ]);
  expect(download.suggestedFilename()).toBe("sample-graph.png");
  await expect(app.locator("#status")).toContainText("downloaded instead");
});

/*  A map too big for 2x is exported at a smaller scale (about 0.19 output
    pixels per canvas unit here, as for a 500-node map), where each glow's
    halo fades out in steps of one 8-bit level. Chromium does not add such
    faint shadow pixels up where glows overlap, so a dense map exported from
    it lost much of its glow (#61). Twenty noted nodes stacked on one spot
    against one: the extra light is the halos adding up (their rings and
    badges cover each other). Every map has twenty notes, the rest on a far
    corner, so the legend and with it the export scale stay the same; light
    is measured around the stack against the map with all notes on the
    corner. On macOS WebKit gives 11.4 times the light of one glow; Chromium
    gave 1.2 before the fix and 10.1 after. */
test("an exported dense map far out keeps its glow where glows overlap (#61)", async ({ app }) => {
  test.setTimeout(60000);
  const K = 20, C = 10000;
  const map = (here) => {
    const pos = { a: [-C, -C], b: [C, C] }, notes = {}, out = ["flowchart LR"];
    for (let i = 0; i < K; i++) {
      pos["n" + i] = [0, 0]; pos["m" + i] = [C, -C];
      notes[(i < here ? "n" : "m") + i] = "x";
    }
    out.push("%% APM-DATA: " + JSON.stringify({ v: 1, dir: "LR", master: "a", pos, bends: {}, notes }));
    out.push('  a(("a"))', '  b["b"]');
    for (let i = 0; i < K; i++) out.push(`  n${i}["node"]`, `  m${i}["node"]`);
    return out.join("\n");
  };
  const light = {};
  for (const [name, here] of [["bare", 0], ["one", 1], ["all", K]]) {
    await loadMermaid(app, map(here));
    light[name] = await app.evaluate(([name, R]) => {
      const A = window.__apme;
      A.renderExportImage("dark");   /* measures nodes the same way the next render does */
      const c = A.renderExportImage("dark");
      const b = A.exportBounds({ aura: true }), f = c.width / b.w;
      const x0 = Math.round((0 - b.cx) * f + c.width / 2) - R, y0 = Math.round((0 - b.cy) * f + b.h * f / 2) - R;
      const d = c.getContext("2d").getImageData(x0, y0, 2 * R, 2 * R).data;
      if (name === "bare") { window.__bareExport = { d, w: c.width, h: c.height }; return { f }; }
      const B = window.__bareExport;
      if (B.w !== c.width || B.h !== c.height) return { f, light: -1 };
      let t = 0;
      for (let i = 0; i < d.length; i += 4) t += Math.max(0, d[i] + d[i + 1] + d[i + 2] - B.d[i] - B.d[i + 1] - B.d[i + 2]);
      return { f, light: t };
    }, [name, 400]);
  }
  const ratio = light.all.light / light.one.light;
  expect(light.bare.f, "exported well below 2x").toBeLessThan(0.25);
  expect(light.one.light, "the glow shows").toBeGreaterThan(10000);
  expect(ratio, `${K} stacked glows give ${light.all.light}, one gives ${light.one.light}`).toBeGreaterThan(4);
});

/*  An export must not depend on the screen it is made on. vis-network and
    the note glows size node borders, glow blur and rings in screen pixels,
    and the graph canvas is sized in whole screen points, so the same map
    exported at pixel ratios 1 and 2 differed in glow size, border width and
    by a resampled pixel row (#62). Now every export is drawn as on a 2x
    screen and copied pixel for pixel. Before: about 1.4 percent of the
    image's brightness, and up to 190 of 255 in single pixels. Text is left
    out (blank labels, and the legend below the graph is not compared):
    Chromium on Linux draws glyphs differently at a pixel ratio of 1 even at
    the same scale, which the app does not control. The two badge numbers
    are still text, so a few hundred values may differ there (384 on Linux,
    none on macOS); 317f7f0 differed in about 122,000. */
const NO_TEXT = SAMPLE
  .replace(/\["[^"]*"\]/g, '[" "]')
  .replace(/\(\("[^"]*"\)\)/g, '((" "))')
  .replace(/\[\("[^"]*"\)\]/g, '[(" ")]')
  .replace(/\|"[^"]*"\|/g, "");
test("the same map exports to the same image at pixel ratios 1 and 2 (#62)", async ({ browser }) => {
  test.setTimeout(60000);
  expect(NO_TEXT, "labels blanked").not.toContain("Round asset");
  expect(NO_TEXT, "notes kept").toMatch(/"notes":\{"/);
  const shots = [];
  for (const ratio of [1, 2]) {
    const ctx = await browser.newContext({ deviceScaleFactor: ratio });
    const page = await newTab(ctx);
    await loadMermaid(page, NO_TEXT, "sample-graph.md");
    shots.push(await page.evaluate(() => {
      const before = window.devicePixelRatio;
      const A = window.__apme;
      A.renderExportImage("dark");   /* measures nodes the same way the next render does */
      const c = A.renderExportImage("dark");
      const b = A.exportBounds({ aura: true });
      return { w: c.width, h: c.height, graphH: Math.round(b.h * c.width / b.w), url: c.toDataURL(), before, after: window.devicePixelRatio };
    }));
    await ctx.close();
  }
  expect(shots.map((s) => s.after), "the page's own pixel ratio is back after the export").toEqual(shots.map((s) => s.before));
  expect([shots[0].w, shots[0].h]).toEqual([shots[1].w, shots[1].h]);
  expect(shots[0].graphH, "the graph area is most of the image").toBeGreaterThan(shots[0].h / 2);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const diff = await page.evaluate(async ([a, b, rows]) => {
    const pixels = async (url) => {
      const img = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = url; });
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const x = c.getContext("2d");
      x.drawImage(img, 0, 0);
      return x.getImageData(0, 0, c.width, c.height).data;
    };
    const p = await pixels(a), q = await pixels(b);
    let n = 0, worst = 0;
    for (let i = 0; i < Math.min(p.length, rows); i++) { const d = Math.abs(p[i] - q[i]); if (d) n++; if (d > worst) worst = d; }
    return { n, worst };
  }, [shots[0].url, shots[1].url, shots[0].graphH * shots[0].w * 4]);
  await ctx.close();
  expect(diff.n, `channel values that differ (largest difference ${diff.worst})`).toBeLessThan(1000);
});

test("a long unbroken word in a note wraps on a wide map (#88)", async ({ app }) => {
  await loadMermaid(app, 'flowchart RL\n  m(("Master"))\n  a["A"]\n  m --- a\n');
  // Over 4400 units wide, so 400 characters fit on one legend line.
  const edgeInk = (note) => app.evaluate(async ({ note, bg }) => {
    const A = window.__apme;
    A.nodes.update({ id: "a", _note: note, title: note });
    A.network.moveNode("a", 6000, 0);
    await new Promise((r) => setTimeout(r, 100));
    const c = A.renderExportImage("dark");
    const col = c.getContext("2d").getImageData(c.width - 2, 0, 2, c.height).data;
    let ink = 0;
    for (let i = 0; i < col.length; i += 4) {
      if (Math.abs(col[i] - bg[0]) + Math.abs(col[i + 1] - bg[1]) + Math.abs(col[i + 2] - bg[2]) > 30) ink++;
    }
    return ink;
  }, { note, bg: BG.dark });
  expect(await edgeInk("word ".repeat(300)), "spaced words, for comparison").toBe(0);
  expect(await edgeInk("x".repeat(1500)), "one 1500 character word").toBe(0);
});

// Performance regressions on large maps (#33, #44, #45). Nothing here asserts
// absolute milliseconds (CI machines vary a lot); each test counts work done
// (calls, redraws, expensive canvas operations) or compares two timings of
// the same machine.
const { test, expect, loadMermaid, nodePagePos } = require("../helpers/app");

/*  Deterministic generator: a tree of N nodes, optional extra random lines,
    long labels, notes on every third node, and bends / dotted style on every
    other line. Positions come in APM-DATA so no auto layout is needed. */
function genMd(N, o) {
  o = o || {};
  var s = 7;
  var rnd = function () { s = (s * 16807) % 2147483647; return s / 2147483647; };
  var edges = [];
  var i;
  for (i = 1; i < N; i++) edges.push([Math.floor((i - 1) / 4), i]);
  if (o.extra) for (i = 0; i < o.extra * N; i++) {
    var a = Math.floor(rnd() * N), b = Math.floor(rnd() * N);
    if (a !== b) edges.push([a, b]);
  }
  var lab = function (k) {
    return o.long ? ("Node " + k + " " + "very long descriptive label words ".repeat(6)).trim() : "Node " + k;
  };
  var pos = {}, bends = {}, notes = {};
  for (i = 0; i < N; i++) pos["n" + i] = [-(i % 30) * 400, Math.floor(i / 30) * 200];
  if (o.notes) for (i = 1; i < N; i += 3) notes["n" + i] = "Note for node " + i + ". " + "More details here. ".repeat(5);
  var bucket = {};
  var lines = [];
  edges.forEach(function (e, j) {
    var key = "n" + e[0] + "|n" + e[1];
    var idx = bucket[key] || 0;
    bucket[key] = idx + 1;
    if (o.bends && j % 2 === 0) bends[idx > 0 ? key + "|" + idx : key] = [0.2, 0.3];
    lines.push("  n" + e[0] + (o.dotted && j % 2 === 1 ? " -.- " : " --- ") + "n" + e[1]);
  });
  var out = ["flowchart RL", "%% APM-DATA: " + JSON.stringify({ v: 1, dir: "RL", master: "n0", pos: pos, bends: bends, notes: notes })];
  for (i = 0; i < N; i++) {
    out.push("  n" + i + (i % 3 === 0 ? '["' + lab(i) + '"]' : '(("' + lab(i) + '"))'));
  }
  if (o.styles) for (i = 0; i < N; i++) lines.push("  style n" + i + " fill:" + ["#c86c17", "#008038", "#156dbc", "#6a737d"][i % 4] + ",stroke:#cccccc,color:#ecf0f6");
  return "# Map\n\n```mermaid\n" + out.concat(lines).join("\n") + "\n```\n";
}

test("#60 loading a map with a style line per node colours the nodes in one batch", async ({ app }) => {
  const md = genMd(300, { styles: true });
  const r = await app.evaluate((text) => {
    const A = window.__apme;
    const orig = A.nodes.update;
    let updates = 0;
    A.nodes.update = function () { updates++; return orig.apply(this, arguments); };
    A.loadMermaid(text, "x.md");
    A.nodes.update = orig;
    const bg = (id) => A.nodes.get(id)._bg;
    return { updates, n1: bg("n1"), n2: bg("n2"), n299: bg("n299") };
  }, md);
  expect([r.n1, r.n2, r.n299]).toEqual(["#008038", "#156dbc", "#6a737d"]);
  /*  Before: one nodes.update per style line, about 1.7 s in Chromium and
      most of a 30 s load in WebKit for a 500 node map at 2x. */
  expect(r.updates).toBeLessThanOrEqual(5);
});

test("#53 loading a map with many notes updates the nodes in one batch", async ({ app }) => {
  const md = genMd(300, { notes: true });
  const r = await app.evaluate((text) => {
    const A = window.__apme;
    const orig = A.nodes.update;
    let updates = 0;
    A.nodes.update = function () { updates++; return orig.apply(this, arguments); };
    A.loadMermaid(text, "x.md");
    A.nodes.update = orig;
    return { updates, noted: A.nodes.get().filter((n) => n._note).length };
  }, md);
  /*  Before: one nodes.update (and one full redraw) per noted node. */
  expect(r.noted).toBeGreaterThan(50);
  expect(r.updates).toBeLessThanOrEqual(5);
});

test.describe("#33 loading a map with bent or dotted lines", () => {
  test("loading does not scan every line once per bent or dotted line", async ({ app }) => {
    const md = genMd(300, { extra: 2, bends: true, dotted: true });
    const r = await app.evaluate((text) => {
      const A = window.__apme;
      const origGet = A.edges.get, origUpdate = A.edges.update;
      let filterScans = 0, updates = 0;
      A.edges.get = function (opts) {
        if (opts && typeof opts === "object" && typeof opts.filter === "function") filterScans++;
        return origGet.apply(this, arguments);
      };
      A.edges.update = function () { updates++; return origUpdate.apply(this, arguments); };
      A.loadMermaid(text, "x.md");
      A.edges.get = origGet; A.edges.update = origUpdate;
      const all = A.edges.get();
      return {
        filterScans, updates,
        bent: all.filter((e) => e._bend).length,
        dotted: all.filter((e) => A.edgeIsDotted(e)).length,
        total: all.length
      };
    }, md);
    /*  Before the fix: one filtered full scan (plus one update) per
        bent or dotted line, i.e. hundreds each. */
    expect(r.filterScans).toBeLessThanOrEqual(2);
    expect(r.updates).toBeLessThanOrEqual(5);
    /*  And the styling is still applied. */
    expect(r.bent).toBeGreaterThan(r.total / 3);
    expect(r.dotted).toBeGreaterThan(r.total / 3);
  });

  test("bent and dotted lines load about as fast as plain ones", async ({ app }) => {
    const plain = genMd(400, { extra: 2 });
    const styled = genMd(400, { extra: 2, bends: true, dotted: true });
    const time = (text) => app.evaluate((t) => {
      const best = [];
      for (let k = 0; k < 3; k++) { const s = performance.now(); window.__apme.loadMermaid(t, "x.md"); best.push(performance.now() - s); }
      return Math.min.apply(null, best);
    }, text);
    const tPlain = await time(plain);
    const tStyled = await time(styled);
    /*  Quadratic before (about 60x slower here at this size); generous
        bound plus a floor so timer noise on tiny runs can't flake it. */
    expect(tStyled).toBeLessThan(tPlain * 4 + 40);
  });
});

/*  Count the blurred, evenodd-clipped note glow strokes painted: the
    expensive canvas operation that made every frame of a map with many
    notes cost about 100 ms (#44, #45). Installed once per page. */
const SPY = () => {
  window.__glowClips = 0;
  const orig = CanvasRenderingContext2D.prototype.clip;
  CanvasRenderingContext2D.prototype.clip = function (rule) {
    if (rule === "evenodd") window.__glowClips++;
    return orig.apply(this, arguments);
  };
};

test.describe("#44 typing a label on a large map", () => {
  test("a frame does not repaint every note glow from scratch", async ({ app }) => {
    await loadMermaid(app, genMd(300, { long: true, notes: true, bends: true }));
    await app.evaluate(SPY);
    const r = await app.evaluate(() => {
      const A = window.__apme;
      const noted = A.nodes.get().filter((n) => n._note).length;
      A.visRedrawNow();                 /* warm any cache */
      window.__glowClips = 0;
      for (let k = 0; k < 5; k++) A.visRedrawNow();
      return { noted, clips: window.__glowClips };
    });
    expect(r.noted).toBeGreaterThan(50);
    /*  Before: one clip per noted node per frame (5 * noted). */
    expect(r.clips).toBeLessThan(r.noted);
  });

  test("note glows still draw around noted nodes", async ({ app }) => {
    await loadMermaid(app, genMd(6, { notes: true }));
    const r = await app.evaluate(() => {
      const A = window.__apme;
      A.network.moveTo({ scale: 1.37, position: { x: 0, y: 0 }, animation: false });
      const id = A.nodes.get().filter((n) => n._note)[0].id;
      const g = A.network.getPositions([id])[id];
      const bb = A.network.getBoundingBox(id);
      const cv = document.querySelector("#network canvas");
      const ctx = cv.getContext("2d");
      const k = cv.width / cv.clientWidth;
      const d0 = A.network.canvasToDOM({ x: bb.left - 22, y: bb.top - 22 });
      const d1 = A.network.canvasToDOM({ x: bb.right + 22, y: bb.bottom + 22 });
      /*  Total brightness of a band of pixels around the node. */
      const sample = () => {
        A.visRedrawNow();
        const x0 = Math.max(0, Math.round(d0.x * k)), y0 = Math.max(0, Math.round(d0.y * k));
        const w = Math.round((d1.x - d0.x) * k), h = Math.round((d1.y - d0.y) * k);
        const px = ctx.getImageData(x0, y0, w, h).data;
        let sum = 0; for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
        return sum;
      };
      const withGlow = sample();
      A.nodes.update({ id: id, _note: "" });
      const without = sample();
      return { withGlow, without };
    });
    expect(r.withGlow).toBeGreaterThan(r.without * 1.01);
  });

  test("the breathing selection ring backs off when frames are slow", async ({ app }) => {
    await loadMermaid(app, genMd(40, {}));
    const draws = await app.evaluate(() => new Promise((done) => {
      const A = window.__apme;
      A.network.on("beforeDrawing", () => { const t = performance.now(); while (performance.now() - t < 10) { /* simulate a costly frame */ } });
      let n = 0;
      A.network.on("afterDrawing", () => n++);
      A.network.selectNodes([A.nodes.getIds()[3]]);
      A.visRedrawNow();
      n = 0;
      setTimeout(() => done(n), 1000);
    }));
    /*  Unthrottled, 10 ms frames loop at 50+ per second; throttled they
        are spaced out to roughly 10 per second. */
    expect(draws).toBeLessThan(25);
  });
});

test.describe("#45 dragging a node on a large map", () => {
  test("drag and release repaint note glows from a cache", async ({ app }) => {
    await loadMermaid(app, genMd(300, { long: true, notes: true, bends: true }));
    await app.evaluate(SPY);
    const id = await app.evaluate(() => window.__apme.nodes.getIds()[4]);
    const p = await nodePagePos(app, id);
    const noted = await app.evaluate(() => window.__apme.nodes.get().filter((n) => n._note).length);
    await app.mouse.move(p.x, p.y);
    await app.mouse.down();
    await app.evaluate(() => { window.__glowClips = 0; window.__draws = 0; window.__apme.network.on("afterDrawing", () => window.__draws++); });
    for (let k = 1; k <= 8; k++) await app.mouse.move(p.x + k * 6, p.y + k * 3);
    await app.mouse.up();
    const r = await app.evaluate(() => ({ clips: window.__glowClips, draws: window.__draws }));
    expect(r.draws).toBeGreaterThan(3);
    /*  Before: noted nodes * frames (thousands); the cache keeps it to a
        handful of sprite builds (one per distinct shape and size). */
    expect(r.clips).toBeLessThan(noted);
  });
});

/*  Real maps have many noted nodes of many different sizes (box nodes size
    to their label); a sprite cache that wipes itself at 60 entries rebuilt
    most sprites on every frame, slower than no cache at all. */
function genVaried(N) {
  var s = 11;
  var rnd = function () { s = (s * 16807) % 2147483647; return s / 2147483647; };
  var pos = {}, notes = {}, out = ["flowchart RL"], lines = [], i;
  for (i = 0; i < N; i++) { pos["n" + i] = [-(i % 15) * 300, Math.floor(i / 15) * 120]; notes["n" + i] = "note " + i; }
  out.push("%% APM-DATA: " + JSON.stringify({ v: 1, dir: "RL", master: "n0", pos: pos, bends: {}, notes: notes }));
  for (i = 0; i < N; i++) {
    var len = 3 + Math.floor(rnd() * 38);
    var l = "";
    while (l.length < len) l += "abcdefghij ".charAt(Math.floor(rnd() * 11));
    l = l.slice(0, len).trim() || "x";
    out.push("  n" + i + (i % 4 === 0 ? '(("' + l + '"))' : '["' + l + '"]'));
    if (i > 0) lines.push("  n" + Math.floor((i - 1) / 3) + " --- n" + i);
  }
  return "# Map\n\n```mermaid\n" + out.concat(lines).join("\n") + "\n```\n";
}

test.describe("note glow cache on a map with many different node sizes", () => {
  /*  Far out each halo's tail is under one 8-bit step per pixel. Chromium
      does not add up such faint shadow pixels where glows overlap, so a dense
      map painted directly (the first frame after a zoom) had far less glow
      than the same view from the cache, which brightened a moment later
      (#59): cf63d21 gave 0.22 of the cached light at scale 0.1 and 0.67 at
      0.15 in Chromium on macOS. Light is the alpha above the same view
      without notes. */
  for (const scale of [0.1, 0.15]) {
    test(`a dense map far out glows as much before the cache is warm as after, at scale ${scale} (#59)`, async ({ app }) => {
      await loadMermaid(app, genVaried(60));
      await app.waitForTimeout(300);
      const r = await app.evaluate(async (s) => {
        const A = window.__apme, net = A.network;
        net.unselectAll();
        const ids = A.nodes.getIds(), p = net.getPositions(ids);
        const xs = ids.map((i) => p[i].x), ys = ids.map((i) => p[i].y);
        const cv = document.querySelector("#network canvas");
        const grab = () => cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
        net.moveTo({ scale: s, position: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }, animation: false });
        A.visRedrawNow();
        const direct = grab();
        for (let i = 0; i < 8; i++) { A.visRedrawNow(); await new Promise((d) => setTimeout(d, 30)); }
        const cached = grab();
        A.nodes.update(ids.map((id) => ({ id, _note: "" })));
        A.visRedrawNow();
        const bare = grab();
        const light = (x) => { let t = 0; for (let i = 3; i < x.length; i += 4) t += Math.max(0, x[i] - bare[i]); return t; };
        return { direct: light(direct), cached: light(cached) };
      }, scale);
      expect(r.cached, "the glow shows").toBeGreaterThan(10000);
      const ratio = r.direct / r.cached;
      expect(ratio, `glow light ${r.direct} painted directly against ${r.cached} from the cache`).toBeGreaterThan(0.8);
      expect(ratio, `glow light ${r.direct} painted directly against ${r.cached} from the cache`).toBeLessThan(1.25);
    });
  }

  test("a settled map repaints no glow from scratch, even with 150 distinct sizes", async ({ app }) => {
    await loadMermaid(app, genVaried(150));
    await app.evaluate(SPY);
    const r = await app.evaluate(() => {
      const A = window.__apme;
      const sizes = new Set(A.nodes.getIds().map((id) => { const g = A.visNodeGeometry(id); return g.width + "x" + g.height; })).size;
      A.network.selectNodes([A.nodes.getIds()[3]]);
      for (let k = 0; k < 15; k++) A.visRedrawNow();   /* let the cache warm up */
      window.__glowClips = 0;
      for (let k = 0; k < 10; k++) A.visRedrawNow();
      return { sizes, clips: window.__glowClips };
    });
    expect(r.sizes).toBeGreaterThan(100);
    /*  Before: every frame rebuilt most sprites (over a thousand here). */
    expect(r.clips).toBeLessThan(10);
  });

  test("a map zoomed far out still repaints no glow from scratch (#58)", async ({ app }) => {
    await loadMermaid(app, genVaried(150));
    await app.evaluate(SPY);
    const r = await app.evaluate(() => {
      const A = window.__apme;
      /*  The blur is NOTE_GLOW_BLUR / scale output pixels wide, so far out
          a glow's halo is hundreds of pixels across; one full-size sprite per
          node size filled the cache after about 80 of them, and the rest were
          painted directly on every frame (a fitted 400 node map did that). */
      A.network.moveTo({ scale: 0.1, animation: false });
      A.network.selectNodes([A.nodes.getIds()[3]]);
      /*  Let the cache warm up: building is limited per frame by time, so
          a slow (software) canvas takes more frames. */
      const t0 = performance.now();
      let warm = 0;
      do {
        window.__glowClips = 0;
        A.visRedrawNow();
        warm++;
      } while (window.__glowClips > 0 && performance.now() - t0 < 8000);
      window.__glowClips = 0;
      for (let k = 0; k < 10; k++) A.visRedrawNow();
      return { clips: window.__glowClips, scale: A.network.getScale(), warm };
    });
    expect(r.scale).toBeCloseTo(0.1, 2);
    /*  Before: dozens of clips per frame (68 to 77 at 150 nodes), however
        long it warmed. */
    expect(r.clips, JSON.stringify(r)).toBeLessThan(10);
  });

  test("zooming paints directly instead of building sprites for every frame", async ({ app }) => {
    await loadMermaid(app, genVaried(150));
    const r = await app.evaluate(() => {
      const A = window.__apme;
      A.network.selectNodes([A.nodes.getIds()[3]]);
      for (let k = 0; k < 15; k++) A.visRedrawNow();
      let canvases = 0;
      const orig = document.createElement;
      document.createElement = function (t) { if (String(t).toLowerCase() === "canvas") canvases++; return orig.apply(this, arguments); };
      const el = document.querySelector("#network canvas");
      const b = el.getBoundingClientRect();
      for (let k = 0; k < 15; k++) {
        el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 4, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
        A.visRedrawNow();
      }
      document.createElement = orig;
      return canvases;
    });
    /*  Before: every frame of the zoom allocated a canvas per noted node. */
    expect(r).toBeLessThan(30);
  });

  /*  Every zoom, fit or load changes the scale, so the sprite cache starts
      cold. Far out it needs two sprites per node: a small per-frame build
      limit kept the slow direct painting going for tens of frames, and with
      nothing selected no frame ran at all to warm the cache (#58). No
      pre-warming here. */
  test("a cold glow cache warms by itself after a load and a zoom, with nothing selected", async ({ app }) => {
    test.setTimeout(45000);
    await loadMermaid(app, genVaried(400));
    await app.evaluate(SPY);
    const r = await app.evaluate(async () => {
      const A = window.__apme;
      const st = { frames: 0, clips: -1, c0: 0 };
      A.network.on("beforeDrawing", () => { st.c0 = window.__glowClips; });
      A.network.on("afterDrawing", () => { st.frames++; st.clips = window.__glowClips - st.c0; });
      /*  Nothing selected, so only the app's own follow-up redraws run.
          Wait until they go quiet, then paint once more and count the glows
          still painted directly. */
      const settle = async () => {
        const t0 = performance.now();
        let last = t0, seen = st.frames;
        while (performance.now() - t0 < 10000 && performance.now() - last < 600) {
          await new Promise((d) => setTimeout(d, 20));
          if (st.frames !== seen) { seen = st.frames; last = performance.now(); }
        }
        A.visRedrawNow();
        return { clips: st.clips, ms: Math.round(last - t0) };
      };
      A.network.unselectAll();
      const afterLoad = await settle();
      /*  A zoom step makes the scale, and so every sprite, new again. */
      const el = document.querySelector("#network canvas");
      const b = el.getBoundingClientRect();
      el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 10, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
      const afterZoom = await settle();
      return { afterLoad, afterZoom, scale: A.network.getScale() };
    });
    /*  Before: no frame came with nothing selected, so every glow stayed
        painted directly until the next interaction (and a selected 400 node
        map took 30 to 50 frames). */
    expect(r.afterLoad.clips, JSON.stringify(r)).toBe(0);
    expect(r.afterZoom.clips, JSON.stringify(r)).toBe(0);
  });

  /*  Wheel notches come about 100 to 250 ms apart. Warming the cache for a
      zoom the next notch throws away doubled the cost of every notch (#58),
      so with nothing selected each notch should draw one frame, and the
      warm-up wait until the wheel stops. */
  test("zooming notch by notch with nothing selected draws one frame per notch", async ({ app }) => {
    await loadMermaid(app, genVaried(150));
    const r = await app.evaluate(async () => {
      const A = window.__apme, net = A.network;
      net.unselectAll();
      net.fit({ animation: false });
      await new Promise((d) => setTimeout(d, 1500));
      const el = document.querySelector("#network canvas"), b = el.getBoundingClientRect();
      let frames = 0;
      net.on("afterDrawing", () => frames++);
      const N = 8;
      for (let i = 0; i < N; i++) {
        el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: i < N / 2 ? -40 : 40, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
        await new Promise((d) => setTimeout(d, 200));
      }
      return { notches: N, frames };
    });
    expect(r.frames, JSON.stringify(r)).toBeLessThanOrEqual(r.notches + 1);   /* 1b09386: 12 to 15 */
  });

  test("glows of nodes outside the view are neither painted nor built", async ({ app }) => {
    await loadMermaid(app, genVaried(150));
    await app.evaluate(SPY);
    const r = await app.evaluate(() => {
      const A = window.__apme;
      /*  Zoomed in on one corner of the map: most of the 150 nodes are off screen. */
      A.network.moveTo({ scale: 1.37, position: A.network.getPositions([A.nodes.getIds()[0]])[A.nodes.getIds()[0]] });
      let canvases = 0;
      const orig = document.createElement;
      document.createElement = function (t) { if (String(t).toLowerCase() === "canvas") canvases++; return orig.apply(this, arguments); };
      window.__glowClips = 0;
      for (let k = 0; k < 6; k++) A.visRedrawNow();   /* unsettled frames paint directly, settled ones build */
      document.createElement = orig;
      return { clips: window.__glowClips, canvases, sc: A.network.getScale() };
    });
    /*  Before: all 150 glows were painted or built, visible or not (at a
        high pixel density the sprites overflowed the cache and were rebuilt
        every frame, seconds per load in WebKit). */
    expect(r.clips + r.canvases).toBeGreaterThan(0);
    expect(r.clips).toBeLessThan(100);
    expect(r.canvases).toBeLessThan(50);
  });

  test("image export paints glows directly, not from sprites", async ({ app }) => {
    await loadMermaid(app, genVaried(12));
    await app.evaluate(SPY);
    const r = await app.evaluate(() => {
      const A = window.__apme;
      const noted = A.nodes.get().filter((n) => n._note).length;
      A.renderExportImage("dark");          /* would warm a sprite cache */
      window.__glowClips = 0;
      A.renderExportImage("dark");
      return { noted, clips: window.__glowClips };
    });
    /*  A blitted sprite resamples at fractional device pixels and softens
        the rings; the export paints every glow itself, as before 1.3. */
    expect(r.clips).toBeGreaterThanOrEqual(r.noted);
  });
});

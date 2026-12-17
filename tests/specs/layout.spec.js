const { test, expect, loadMermaid, nodePagePos, typeLabel, nodeIdByLabel } = require("../helpers/app");

// Mixed label lengths and shapes across three levels, no stored positions,
// so everything is placed by the auto-layout engine.
const MIXED = [
  "flowchart RL",
  '  m(("Unwanted outcome"))',
  '  a["Short"]',
  '  b["A considerably longer label that has to wrap across several lines inside its box"]',
  '  c[("Mid-length database")]',
  '  d["D"]',
  '  e["Another fairly long label for a leaf node"]',
  '  f(("Circle"))',
  '  g["G"]',
  '  h["H with some text"]',
  '  i[("Store")]',
  "  m --- a",
  "  m --- b",
  "  m -.- c",
  "  a --- d",
  "  a --- e",
  "  b -.- f",
  "  c --- g",
  "  c --- h",
  "  c --- i",
  "  b --- h",
].join("\n");

/** Pairs of nodes whose drawn bounding boxes intersect. */
function overlaps(page) {
  return page.evaluate(() => {
    const net = window.__apme.network;
    const ids = window.__apme.nodes.getIds();
    const box = Object.fromEntries(ids.map((id) => [id, net.getBoundingBox(id)]));
    // Guard against a vacuous pass: every box must have a real size.
    for (const id of ids) {
      const b = box[id];
      if (!(b.right - b.left > 10 && b.bottom - b.top > 10)) throw new Error(`degenerate bbox for ${id}`);
    }
    const eps = 0.5;
    const hits = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = box[ids[i]], b = box[ids[j]];
        if (a.left < b.right - eps && b.left < a.right - eps &&
            a.top < b.bottom - eps && b.top < a.bottom - eps) hits.push(`${ids[i]}/${ids[j]}`);
      }
    }
    return hits;
  });
}

async function settle(page) {
  // Bounding boxes refresh on the next draw.
  await page.evaluate(() => window.__apme.network.redraw());
  await page.waitForTimeout(100);
}

test("auto layout places mixed-size nodes without overlaps", async ({ app }) => {
  await loadMermaid(app, MIXED);
  await settle(app);
  expect(await overlaps(app)).toEqual([]);

  // Running it again (the A key path) must stay overlap-free.
  await app.evaluate(() => window.__apme.autoLayout());
  await settle(app);
  expect(await overlaps(app)).toEqual([]);
});

test("auto layout asks vis-network to re-measure nodes first", async ({ app }) => {
  // Guards against the re-measure call silently becoming a no-op again (it
  // once targeted a method that doesn't exist in this vis-network build).
  await loadMermaid(app, 'flowchart RL\n  m(("M"))\n  a["A"]\n  m --- a\n');
  const emitted = await app.evaluate(() => {
    const em = window.__apme.network.body.emitter;
    const seen = [];
    const orig = em.emit;
    em.emit = function (name) { seen.push(name); return orig.apply(this, arguments); };
    try { window.__apme.autoLayout(); } finally { em.emit = orig; }
    return seen;
  });
  expect(emitted).toContain("_resizeNodes");
});

test("Enter inserts the new sibling directly below the selected node", async ({ app }) => {
  await loadMermaid(app, 'flowchart RL\n  m(("M"))\n  x["X"]\n  y["Y"]\n  z["Z"]\n  m --- x\n  m --- y\n  m --- z\n');
  const ys = () => app.evaluate(() => {
    const pos = window.__apme.network.getPositions();
    return Object.fromEntries(window.__apme.nodes.map((n) => [n.label, pos[n.id].y]));
  });

  const start = await ys();
  const [top, second, third] = ["X", "Y", "Z"].sort((p, q) => start[p] - start[q]);
  await app.evaluate((id) => window.__apme.network.selectNodes([id]), await nodeIdByLabel(app, top));

  await app.keyboard.press("Enter");
  await typeLabel(app, "New");

  const after = await ys();
  expect(after.New).toBeGreaterThan(after[top]);
  expect(after.New).toBeLessThan(after[second]);
  expect(after[second]).toBeLessThan(after[third]);
  await settle(app);
  expect(await overlaps(app)).toEqual([]);
});

// ---------------------------------------------------------------------------
// Small viewports: label editor clamping (#36) and toolbar wrapping (#40).
// ---------------------------------------------------------------------------

const PAIR = [
  "flowchart RL",
  '%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0]}}',
  '  m(("Root"))',
  '  a["A"]',
  "  m --- a",
].join("\n");

/** Load PAIR at `vp`, then pan (scale 1) so node `label` sits at canvas-relative (x, y). */
async function placeNode(app, vp, label, x, y) {
  await app.setViewportSize(vp);
  await loadMermaid(app, PAIR);
  await app.waitForTimeout(100);
  const id = await nodeIdByLabel(app, label);
  await app.evaluate(([i, px, py]) => {
    const net = window.__apme.network;
    const p = net.getPositions([i])[i];
    const r = document.getElementById("network").getBoundingClientRect();
    net.moveTo({ position: { x: p.x, y: p.y }, scale: 1, animation: false });
    // moveTo centres the node; shift the view so it lands at (px, py).
    const c = net.canvasToDOM(p);
    net.moveTo({ position: { x: p.x + (r.width / 2 - px), y: p.y + (r.height / 2 - py) }, scale: 1, animation: false });
    net.selectNodes([i]);
    if (document.activeElement) document.activeElement.blur();
  }, [id, x, y]);
  return id;
}

/** The editor's bounding box must lie inside the window, with the width capped. */
async function expectEditorInside(app) {
  const ed = app.locator("#inline-editor");
  await expect(ed).toBeVisible();
  const { box, vw, vh } = await app.evaluate(() => {
    const r = document.getElementById("inline-editor").getBoundingClientRect();
    return { box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width },
             vw: window.innerWidth, vh: window.innerHeight };
  });
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(vw);
  expect(box.bottom).toBeLessThanOrEqual(vh);
  expect(box.width).toBeLessThanOrEqual(vw);
}

const VIEWPORTS = [
  { name: "1024x768", vp: { width: 1024, height: 768 } },
  { name: "390x844", vp: { width: 390, height: 844 } },
];

test.describe("the label editor stays inside the window (#36)", () => {
  for (const { name, vp } of VIEWPORTS) {
    test(`node near the top-left edge, ${name}`, async ({ app }) => {
      await placeNode(app, vp, "A", 4, 4);
      await app.keyboard.press("r");
      await expectEditorInside(app);
    });

    test(`node near the bottom-right edge, ${name}`, async ({ app }) => {
      await placeNode(app, vp, "A", vp.width - 4, vp.height - 150);
      await app.keyboard.press("r");
      await expectEditorInside(app);
    });

    test(`edge label near the corners, ${name}`, async ({ app }) => {
      for (const [fx, fy] of [[0, 0], [1, 1]]) {
        await placeNode(app, vp, "A", 4, 4);
        // Put the edge midpoint (halfway between the nodes) near the chosen corner.
        const mid = await app.evaluate(([w, h, ax, ay]) => {
          const net = window.__apme.network;
          const pa = net.getPositions();
          const ids = Object.keys(pa);
          const mx = (pa[ids[0]].x + pa[ids[1]].x) / 2, my = (pa[ids[0]].y + pa[ids[1]].y) / 2;
          const r = document.getElementById("network").getBoundingClientRect();
          net.moveTo({ position: { x: mx + (r.width / 2 - ax), y: my + (r.height / 2 - ay) }, scale: 1, animation: false });
          return net.canvasToDOM({ x: mx, y: my });
        }, [vp.width, vp.height, fx ? vp.width - 6 : 6, fy ? vp.height - 150 : 120]);
        const r = await app.evaluate(() => {
          const b = document.getElementById("network").getBoundingClientRect();
          return { left: b.left, top: b.top };
        });
        await app.mouse.click(r.left + mid.x, r.top + mid.y, { button: "right" });
        await expectEditorInside(app);
        await expect(app.locator("#inline-editor")).toBeFocused();
        await app.keyboard.press("Escape");
        await expect(app.locator("#inline-editor")).toBeHidden();
      }
    });
  }

  test("a long label does not widen the editor past a 390 px screen", async ({ app }) => {
    await placeNode(app, { width: 390, height: 844 }, "A", 195, 300);
    await app.keyboard.press("r");
    await app.keyboard.type("x".repeat(60));
    await expectEditorInside(app);
  });

  test("a new node created at the edge gets an on-screen editor", async ({ app }) => {
    await placeNode(app, { width: 390, height: 844 }, "A", 4, 4);
    await app.keyboard.press("Tab");   // new child of the selected node
    await expectEditorInside(app);
  });
});

/** Boxes of every toolbar control. */
function toolbarBoxes(app) {
  return app.evaluate(() => {
    const tb = document.getElementById("toolbar");
    const t = tb.getBoundingClientRect();
    const controls = [...tb.querySelectorAll("a, button, select")];
    return {
      vw: window.innerWidth,
      scrollW: tb.scrollWidth, clientW: tb.clientWidth,
      toolbar: { top: t.top, bottom: t.bottom },
      canvasTop: document.getElementById("canvas-wrap").getBoundingClientRect().top,
      items: controls.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.id || el.className, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width };
      }),
    };
  });
}

test.describe("the toolbar fits narrow screens (#40)", () => {
  test("every control is fully visible at 390x844", async ({ app }) => {
    await app.setViewportSize({ width: 390, height: 844 });
    await app.waitForTimeout(100);
    const b = await toolbarBoxes(app);
    expect(b.items.length).toBe(6);
    for (const it of b.items) {
      expect(it.w, it.id).toBeGreaterThan(10);
      expect(it.left, it.id).toBeGreaterThanOrEqual(0);
      expect(it.right, `${it.id} right edge`).toBeLessThanOrEqual(b.vw);
    }
    expect(b.scrollW).toBeLessThanOrEqual(b.clientW);
  });

  test("the canvas starts below the wrapped toolbar and the network fills it", async ({ app }) => {
    await app.setViewportSize({ width: 390, height: 844 });
    await app.waitForTimeout(150);
    const b = await toolbarBoxes(app);
    expect(b.canvasTop).toBeGreaterThanOrEqual(b.toolbar.bottom - 0.5);
    const m = await app.evaluate(() => {
      const wrap = document.getElementById("canvas-wrap").getBoundingClientRect();
      const c = document.querySelector("#network canvas");
      const r = c.getBoundingClientRect();
      return { wrapH: wrap.height, wrapW: wrap.width, canvasH: r.height, canvasW: r.width, bottom: wrap.bottom, vh: window.innerHeight };
    });
    expect(m.bottom).toBeLessThanOrEqual(m.vh + 0.5);
    expect(Math.abs(m.canvasH - m.wrapH)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.canvasW - m.wrapW)).toBeLessThanOrEqual(1);
  });

  for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }]) {
    test(`desktop guard: the toolbar is a single row at ${vp.width}x${vp.height}`, async ({ app }) => {
      await app.setViewportSize(vp);
      await app.waitForTimeout(100);
      const b = await toolbarBoxes(app);
      const tops = new Set(b.items.map((i) => Math.round(i.top)));
      // Items of different heights centre on one line; all must overlap the same row.
      const rowTop = Math.max(...b.items.map((i) => i.top)), rowBottom = Math.min(...b.items.map((i) => i.bottom));
      expect(rowTop).toBeLessThan(rowBottom);
      expect(b.toolbar.bottom - b.toolbar.top).toBeLessThanOrEqual(50);
      expect(tops.size).toBeGreaterThan(0);
    });
  }
});

test("one press of A reaches the final layout (#68)", async ({ app }) => {
  // Four levels, no stored positions. A animates; levels 2 and 3 used to be
  // centred on where their parents were before the layout, so a second
  // press moved them again.
  const DEEP = [
    "flowchart RL",
    '  m(("Master"))',
    '  c1["C1"]', '  c2["C2"]', '  g1["G1"]', '  g2["G2"]', '  g3["G3"]', '  h1["H1"]', '  h2["H2"]',
    "  m --- c1", "  m --- c2", "  c1 --- g1", "  c1 --- g2", "  c2 --- g3", "  g1 --- h1", "  g1 --- h2",
  ].join("\n");
  await loadMermaid(app, DEEP);
  // "+ 0" below turns -0 into 0: a coordinate a hair below zero rounds to -0.
  const positions = () => app.evaluate(() => {
    const p = window.__apme.network.getPositions();
    const out = {};
    for (const id of Object.keys(p).sort()) out[id] = [Math.round(p[id].x) + 0, Math.round(p[id].y) + 0];
    return out;
  });
  // Drag a level 1 node well away, as a user tidying up would.
  const start = (await positions()).c1;
  const from = await nodePagePos(app, "c1");
  await app.mouse.move(from.x, from.y);
  await app.mouse.down();
  await app.mouse.move(from.x + 40, from.y + 150, { steps: 8 });
  await app.mouse.up();
  expect(Math.abs((await positions()).c1[1] - start[1]), "the drag moved c1").toBeGreaterThan(50);

  // Wait out the layout animation (280 ms): positions stop changing.
  const settled = async () => {
    let last = null;
    await expect.poll(async () => {
      const now = JSON.stringify(await positions());
      const same = now === last;
      last = now;
      return same;
    }, { intervals: [150] }).toBe(true);
    return JSON.parse(last);
  };
  await app.keyboard.press("a");
  const once = await settled();
  await app.keyboard.press("a");
  expect(await settled()).toEqual(once);

  // ...and it is the instant layout's answer.
  await app.evaluate(() => window.__apme.autoLayout());
  expect(await positions()).toEqual(once);
});

test.describe("the master stays put when the map has another root (#85)", () => {
  const TWO_ROOTS = [
    "flowchart RL",
    '%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-400,0],"r":[0,300],"b":[-400,300]}}',
    '  m(("Master"))', '  a["A"]', '  r["Other root"]', '  b["B"]',
    "  m --- a", "  r --- b",
  ].join("\n");
  const pos = (app) => app.evaluate(() => {
    const p = window.__apme.network.getPositions();
    const out = {};
    for (const id of Object.keys(p)) out[id] = [Math.round(p[id].x) + 0, Math.round(p[id].y) + 0];
    return out;
  });

  test("repeated layouts don't move it, and the other root sits below it", async ({ app }) => {
    await loadMermaid(app, TWO_ROOTS);
    await app.evaluate(() => { window.__apme.nodes.forEach((n) => window.__apme.nodes.update({ id: n.id, _pinned: false })); });
    await app.evaluate(() => window.__apme.autoLayout());
    const first = await pos(app);
    expect(first.m).toEqual([0, 0]);
    expect(first.r[1], "other root below the master").toBeGreaterThan(first.m[1] + 60);
    for (let i = 0; i < 3; i++) await app.evaluate(() => window.__apme.autoLayout());
    expect(await pos(app)).toEqual(first);
  });

  test("a pinned master isn't covered by the other root", async ({ app }) => {
    await loadMermaid(app, TWO_ROOTS);
    await app.evaluate(() => {
      window.__apme.nodes.forEach((n) => window.__apme.nodes.update({ id: n.id, _pinned: n.id === "m" }));
      window.__apme.autoLayout();
    });
    const p = await pos(app);
    expect(p.m).toEqual([0, 0]);
    expect(p.r[1]).toBeGreaterThan(60);
  });
});

test("auto layout is stable when the map has cycles and self loops (#87)", async ({ app }) => {
  const CYCLES = [
    "flowchart RL",
    '  m(("Master"))', '  a["A"]', '  b["B"]', '  c["C"]', '  d["D"]', '  e["E"]',
    "  m --- a", "  m --- c", "  a --- b", "  b --- a", "  a --- a",
    "  c --- d", "  d --- e", "  e --- c", "  b --- d",
  ].join("\n");
  await loadMermaid(app, CYCLES);
  const pos = () => app.evaluate(() => {
    const p = window.__apme.network.getPositions();
    const out = {};
    for (const id of Object.keys(p).sort()) out[id] = [Math.round(p[id].x) + 0, Math.round(p[id].y) + 0];
    return out;
  });
  await app.evaluate(() => window.__apme.autoLayout());
  const first = await pos();
  for (let i = 0; i < 3; i++) await app.evaluate(() => window.__apme.autoLayout());
  expect(await pos()).toEqual(first);
});

test.describe("a node without a position never lands on a pinned node (#86)", () => {
  /** Pairs of nodes whose boxes overlap. */
  const overlaps = (app) => app.evaluate(() => {
    const net = window.__apme.network;
    const ids = window.__apme.nodes.getIds();
    const box = Object.fromEntries(ids.map((id) => [id, net.getBoundingBox(id)]));
    const out = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = box[ids[i]], b = box[ids[j]];
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(ids[i] + "/" + ids[j]);
    }
    return out;
  });
  const pos = (app, id) => app.evaluate((i) => {
    const p = window.__apme.network.getPositions([i])[i];
    return [Math.round(p.x) + 0, Math.round(p.y) + 0];
  }, id);

  test("a disconnected node from a file goes below the master, clear of a pinned node there", async ({ app }) => {
    await loadMermaid(app, 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-400,0],"p":[0,150]}}\n  m(("Master"))\n  a["A"]\n  p["P"]\n  z["Z"]\n  m --- a\n');
    expect(await overlaps(app)).toEqual([]);
    expect(await pos(app, "p")).toEqual([0, 150]);
    expect((await pos(app, "z"))[1]).toBeGreaterThan(150);
  });

  test("a child from a file without a position goes next to its parent, clear of a pinned sibling", async ({ app }) => {
    await loadMermaid(app, 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-400,0],"s":[-800,0]}}\n  m(("Master"))\n  a["A"]\n  s["S"]\n  z["Z"]\n  m --- a\n  a --- s\n  a --- z\n');
    expect(await overlaps(app)).toEqual([]);
    expect(await pos(app, "s")).toEqual([-800, 0]);
  });

  test("Tab next to a node placed by hand puts the new node clear of it", async ({ app }) => {
    await loadMermaid(app, 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-400,0],"s":[-760,0]}}\n  m(("Master"))\n  a["A"]\n  s["S"]\n  m --- a\n');
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"], false); document.activeElement && document.activeElement.blur(); });
    await app.keyboard.press("Tab");
    await typeLabel(app, "New");
    expect(await app.evaluate(() => window.__apme.nodes.length)).toBe(4);
    expect(await overlaps(app)).toEqual([]);
    expect(await pos(app, "s")).toEqual([-760, 0]);
  });
});

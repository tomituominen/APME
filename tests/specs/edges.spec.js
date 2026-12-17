const { test, expect, loadMermaid, nodePagePos, nodeIdByLabel, typeLabel } = require("../helpers/app");

/** Is the edge from→to dotted? Fails if the edge doesn't exist. */
function edgeDotted(page, from, to) {
  return page.evaluate(([f, t]) => {
    const e = window.__apme.edges.get({ filter: (x) => x.from === f && x.to === t })[0];
    if (!e) throw new Error(`no edge ${f} -> ${t}`);
    return window.__apme.edgeIsDotted(e);
  }, [from, to]);
}

test("imported edges keep their saved solid/dotted style", async ({ app }) => {
  await loadMermaid(app, 'flowchart RL\n  m(("M"))\n  a["A"]\n  b["B"]\n  m --- a\n  m -.- b\n');
  expect(await edgeDotted(app, "m", "a")).toBe(false);
  expect(await edgeDotted(app, "m", "b")).toBe(true);
});

test("edges created with Tab, Enter and C are dotted by default", async ({ app }) => {
  // N: first node (becomes the master).
  await app.keyboard.press("n");
  await typeLabel(app, "Root");
  const root = await nodeIdByLabel(app, "Root");

  // Tab: chain a child off the selected node.
  await app.keyboard.press("Tab");
  await typeLabel(app, "Child");
  const child = await nodeIdByLabel(app, "Child");
  expect(await edgeDotted(app, root, child), "Tab edge").toBe(true);

  // Enter: sibling of Child, i.e. another child of Root.
  await app.keyboard.press("Enter");
  await typeLabel(app, "Sibling");
  const sibling = await nodeIdByLabel(app, "Sibling");
  expect(await edgeDotted(app, root, sibling), "Enter edge").toBe(true);

  // C: connect Child -> Sibling by clicking the target node.
  await app.evaluate((id) => window.__apme.network.selectNodes([id]), child);
  await app.keyboard.press("c");
  const target = await nodePagePos(app, sibling);
  await app.mouse.click(target.x, target.y);
  expect(await edgeDotted(app, child, sibling), "C edge").toBe(true);

  // Dotted edges export as Mermaid's dotted connector.
  const md = await app.evaluate(() => window.__apme.exportMermaid());
  expect(md).toMatch(new RegExp(`^\\s*${root} -\\.- ${child}$`, "m"));
  expect(md).toMatch(new RegExp(`^\\s*${child} -\\.- ${sibling}$`, "m"));
});

test("double-clicking an edge toggles it solid", async ({ app }) => {
  await loadMermaid(app, [
    "flowchart RL",
    '%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0]}}',
    '  m(("M"))',
    '  a["A"]',
    "  m -.- a",
  ].join("\n"));
  await app.waitForTimeout(100); // let the post-load fit settle
  expect(await edgeDotted(app, "m", "a")).toBe(true);

  const p = await nodePagePos(app, "m");
  const q = await nodePagePos(app, "a");
  await app.mouse.dblclick((p.x + q.x) / 2, (p.y + q.y) / 2);

  expect(await edgeDotted(app, "m", "a")).toBe(false);
});

test.describe("a cancelled bend gesture ends cleanly (#82)", () => {
  const MAP = 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-450,0]}}\n  m(("M"))\n  a["A"]\n  m --- a\n';

  /** Fire pointer events at the canvas from inside the page, the way a
      touch screen would; returns the line's midpoint in page coordinates. */
  async function setup(app) {
    await loadMermaid(app, MAP);
    const p = await nodePagePos(app, "m"), q = await nodePagePos(app, "a");
    await app.evaluate(() => {
      window.__fire = (target, type, x, y, id, kind, buttons) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: id, pointerType: kind,
        isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons,
      }));
      window.__canvas = document.querySelector("#network canvas");
    });
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  }
  const bend = (app) => app.evaluate(() => window.__apme.edges.get()[0]._bend || null);

  test("a touch the browser cancels puts the line back and ends the gesture", async ({ app }) => {
    const mid = await setup(app);
    await app.evaluate((m) => {
      __fire(__canvas, "pointerdown", m.x, m.y, 7, "touch", 1);
      __fire(window, "pointermove", m.x, m.y + 80, 7, "touch", 1);
    }, mid);
    expect(await bend(app), "the touch bent the line").not.toBeNull();
    await app.evaluate((m) => __fire(window, "pointercancel", m.x, m.y + 80, 7, "touch", 0), mid);
    expect(await bend(app), "back to straight").toBeNull();

    // A mouse hovering by later bends nothing...
    await app.evaluate((m) => __fire(window, "pointermove", m.x + 10, m.y + 120, 1, "mouse", 0), mid);
    expect(await bend(app)).toBeNull();
    // ...and edits are recorded for undo again.
    await app.evaluate(() => window.__apme.nodes.update({ id: "a", label: "EDITED" }));
    await app.keyboard.press("ControlOrMeta+z");
    expect(await app.evaluate(() => window.__apme.nodes.get("a").label)).toBe("A");
  });

  test("another pointer's moves don't bend the line", async ({ app }) => {
    const mid = await setup(app);
    await app.evaluate((m) => {
      __fire(__canvas, "pointerdown", m.x, m.y, 7, "touch", 1);
      __fire(window, "pointermove", m.x, m.y + 80, 8, "touch", 1);   // a second finger
    }, mid);
    expect(await bend(app)).toBeNull();
    await app.evaluate((m) => __fire(window, "pointerup", m.x, m.y, 7, "touch", 0), mid);
  });

  test("an element losing focus mid-drag doesn't end it", async ({ app }) => {
    const mid = await setup(app);
    await app.locator("#btn-save").focus();
    await app.mouse.move(mid.x, mid.y);
    await app.mouse.down();
    await app.mouse.move(mid.x, mid.y - 40, { steps: 4 });
    // Only the window's own blur ends the gesture, not a button's.
    await app.evaluate(() => document.getElementById("btn-save").blur());
    await app.mouse.move(mid.x, mid.y - 80, { steps: 4 });
    await app.mouse.up();
    expect(await bend(app)).not.toBeNull();
  });

  test("leaving the window mid-drag puts the line back", async ({ app }) => {
    const mid = await setup(app);
    await app.mouse.move(mid.x, mid.y);
    await app.mouse.down();
    await app.mouse.move(mid.x, mid.y - 80, { steps: 6 });
    expect(await bend(app)).not.toBeNull();
    await app.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await bend(app)).toBeNull();
    await app.mouse.move(mid.x, mid.y - 140, { steps: 4 });
    expect(await bend(app), "later moves bend nothing").toBeNull();
    await app.mouse.up();
  });
});

test.describe("a straight line beside its bent twin is the one grabbed (#93)", () => {
  // Two lines between the same nodes; the FIRST is bent, so vis-network
  // hit-tests it on the straight path where its twin is drawn.
  const TWINS = 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0]},"bends":{"m|a":[0.5,0.4]}}\n  m(("Root"))\n  a["A"]\n  m --- a\n  m --- a\n';
  const bends = (app) => app.evaluate(() => window.__apme.edges.get().map((e) => (e._bend ? e._bend.v.toFixed(2) : "straight")));
  async function midpoint(app) {
    const p1 = await nodePagePos(app, "m"), p2 = await nodePagePos(app, "a");
    return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  }

  test("dragging it bends it, not the twin", async ({ app }) => {
    await loadMermaid(app, TWINS);
    await app.waitForTimeout(150);
    expect(await bends(app)).toEqual(["0.40", "straight"]);
    const mid = await midpoint(app);
    await app.mouse.move(mid.x, mid.y);
    await app.mouse.down();
    await app.mouse.move(mid.x, mid.y + 60, { steps: 5 });
    await app.mouse.up();
    const after = await bends(app);
    expect(after[0], "the bent twin is untouched").toBe("0.40");
    expect(after[1], "the straight line is now bent").not.toBe("straight");
  });

  test("hovering it highlights it", async ({ app }) => {
    await loadMermaid(app, TWINS);
    await app.waitForTimeout(150);
    const mid = await midpoint(app);
    await app.mouse.move(mid.x, mid.y + 5);
    await app.mouse.move(mid.x, mid.y, { steps: 2 });
    const straight = await app.evaluate(() => window.__apme.edges.get()[1].id);
    await expect.poll(() => app.evaluate(() => window.__apme.hoverEdge())).toBe(straight);
  });
});

test("a self-loop label sits on the loop, not over the node's text (#94)", async ({ app }) => {
  await loadMermaid(app, 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0]}}\n  m(("Root"))\n  a["A node"]\n  m --- a\n  a ---|"loop"| a\n');
  await app.waitForTimeout(150);
  const r = await app.evaluate(() => {
    const A = window.__apme;
    const loop = A.edges.get().find((e) => e.from === e.to);
    const p = A.edgeLabelAnchor(loop.id);
    const bb = A.network.getBoundingBox("a");
    return { p, bb };
  });
  // A one-line label box (about 35 px tall) centred there clears the node.
  const inside = r.p.x > r.bb.left && r.p.x < r.bb.right && r.p.y + 17 > r.bb.top && r.p.y - 17 < r.bb.bottom;
  expect(inside, `label anchor ${JSON.stringify(r.p)} overlaps node box ${JSON.stringify(r.bb)}`).toBe(false);
  // ...and near the node, where vis draws the loop (radius 30 on the border).
  const cx = (r.bb.left + r.bb.right) / 2, cy = (r.bb.top + r.bb.bottom) / 2;
  expect(Math.hypot(r.p.x - cx, r.p.y - cy)).toBeLessThan(Math.max(r.bb.right - r.bb.left, r.bb.bottom - r.bb.top) / 2 + 80);
});

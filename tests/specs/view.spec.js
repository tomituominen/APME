// Map view input: wheel / trackpad pan (#42), proportional pinch and
// Ctrl/Cmd+wheel zoom (#34), Safari gesture events (#35) and zoom limits (#38).
const { test, expect, loadMermaid, nodePagePos } = require("../helpers/app");

const GRAPH = [
  "flowchart RL",
  '%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0],"b":[-1000,0]}}',
  '  m(("Root"))',
  '  a["A"]',
  '  b["B"]',
  "  m --- a",
  "  a --- b",
].join("\n");

async function setup(app) {
  await loadMermaid(app, GRAPH);
  await app.waitForTimeout(150);
}

const scale = (p) => p.evaluate(() => window.__apme.network.getScale());
const view = (p) => p.evaluate(() => ({ s: window.__apme.network.getScale(), v: window.__apme.network.getViewPosition() }));

/** Dispatch a synthetic wheel event on the canvas; returns whether it was cancelled. */
const wheel = (app, init, at) => app.evaluate(([i, a]) => {
  const el = document.querySelector("#network canvas");
  const r = el.getBoundingClientRect();
  const ev = new WheelEvent("wheel", Object.assign({
    bubbles: true, cancelable: true,
    clientX: r.left + (a ? a.x : r.width / 2), clientY: r.top + (a ? a.y : r.height / 2)
  }, i));
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
}, [init, at || null]);

/** Dispatch a synthetic Safari gesture event (GestureEvent is not constructible). */
const gesture = (app, type, scaleVal, x, y) => app.evaluate(([t, s, px, py]) => {
  const el = document.querySelector("#network canvas");
  const r = el.getBoundingClientRect();
  const ev = new Event(t, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "scale", { value: s });
  Object.defineProperty(ev, "clientX", { value: r.left + px });
  Object.defineProperty(ev, "clientY", { value: r.top + py });
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
}, [type, scaleVal, x, y]);

/** Canvas coordinates currently under DOM point (x, y) of the map. */
const canvasAt = (app, x, y) => app.evaluate(([px, py]) => window.__apme.network.DOMtoCanvas({ x: px, y: py }), [x, y]);

test.describe("wheel and two-finger scroll pan the map (#42)", () => {
  test("vertical scroll pans vertically and does not zoom", async ({ app }) => {
    await setup(app);
    const b = await view(app);
    await wheel(app, { deltaX: 0, deltaY: 100 });
    const a = await view(app);
    expect(a.s).toBeCloseTo(b.s, 6);
    // Scrolling down moves the content up: the view centre moves down by delta / scale.
    expect(a.v.y - b.v.y).toBeCloseTo(100 / b.s, 3);
    expect(a.v.x).toBeCloseTo(b.v.x, 3);
  });

  test("horizontal scroll (deltaX) pans horizontally", async ({ app }) => {
    await setup(app);
    const b = await view(app);
    await wheel(app, { deltaX: 60, deltaY: 0 });
    const a = await view(app);
    expect(a.s).toBeCloseTo(b.s, 6);
    expect(a.v.x - b.v.x).toBeCloseTo(60 / b.s, 3);
    expect(a.v.y).toBeCloseTo(b.v.y, 3);
  });

  test("diagonal scroll pans both axes at once", async ({ app }) => {
    await setup(app);
    const b = await view(app);
    await wheel(app, { deltaX: -30, deltaY: 40 });
    const a = await view(app);
    expect(a.v.x - b.v.x).toBeCloseTo(-30 / b.s, 3);
    expect(a.v.y - b.v.y).toBeCloseTo(40 / b.s, 3);
  });

  test("Shift+wheel with only deltaY pans horizontally", async ({ app }) => {
    await setup(app);
    const b = await view(app);
    await wheel(app, { deltaX: 0, deltaY: 50, shiftKey: true });
    const a = await view(app);
    expect(a.v.x - b.v.x).toBeCloseTo(50 / b.s, 3);
    expect(a.v.y).toBeCloseTo(b.v.y, 3);
  });

  test("line-mode and page-mode deltas are converted to pixels", async ({ app }) => {
    await setup(app);
    const b = await view(app);
    await wheel(app, { deltaX: 0, deltaY: 3, deltaMode: 1 });
    const a = await view(app);
    expect(a.v.y - b.v.y).toBeCloseTo((3 * 16) / b.s, 3);
    const h = await app.evaluate(() => document.getElementById("network").clientHeight);
    await wheel(app, { deltaX: 0, deltaY: 0.5, deltaMode: 2 });
    const c = await view(app);
    expect(c.v.y - a.v.y).toBeCloseTo((0.5 * h) / b.s, 2);
  });

  test("the wheel event is cancelled so the page does not scroll", async ({ app }) => {
    await setup(app);
    expect(await wheel(app, { deltaY: 30 })).toBe(true);
  });

  test("scrolling does not leave the inline label editor behind its node", async ({ app }) => {
    await setup(app);
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"]); document.activeElement.blur(); });
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeVisible();
    await wheel(app, { deltaX: 80, deltaY: 120 }, { x: 100, y: 100 });
    await app.waitForTimeout(100);
    const p = await nodePagePos(app, "a");
    const b = await app.locator("#inline-editor").boundingBox();
    expect(Math.abs(b.x + b.width / 2 - p.x), "editor x").toBeLessThan(b.width / 2 + 2);
    expect(Math.abs(b.y + b.height / 2 - p.y), "editor y").toBeLessThan(b.height / 2 + 2);
  });

  test("a wheel event in the middle of a node drag does not break the drag", async ({ app }) => {
    await setup(app);
    const p = await nodePagePos(app, "a");
    await app.mouse.move(p.x, p.y);
    await app.mouse.down();
    await app.mouse.move(p.x + 40, p.y + 40, { steps: 4 });
    // A real wheel event during a drag reports the held button.
    await wheel(app, { deltaX: 20, deltaY: 20, buttons: 1 });
    await app.mouse.move(p.x + 80, p.y + 60, { steps: 4 });
    await app.mouse.up();
    const q = await nodePagePos(app, "a");
    expect(Math.abs(q.x - (p.x + 80))).toBeLessThan(6);
    expect(Math.abs(q.y - (p.y + 60))).toBeLessThan(6);
    expect(await app.evaluate(() => window.__apme.nodes.get("a")._pinned)).toBe(true);
  });
});

test.describe("pinch and Ctrl/Cmd+wheel zoom in proportion to the gesture (#34)", () => {
  test("a pinch event (ctrl+wheel, deltaY 1..5) zooms by 1..5%", async ({ app }) => {
    await setup(app);
    for (const d of [1, 3, 5]) {
      const s0 = await scale(app);
      await wheel(app, { deltaY: -d, ctrlKey: true });
      const r = (await scale(app)) / s0;
      expect(r, `deltaY ${d}`).toBeGreaterThan(1 + d * 0.008);
      expect(r, `deltaY ${d}`).toBeLessThan(1 + d * 0.012);
    }
  });

  test("one mouse-wheel notch (ctrl, deltaY 100) zooms about 10 to 15%", async ({ app }) => {
    await setup(app);
    const s0 = await scale(app);
    await wheel(app, { deltaY: -100, ctrlKey: true });
    const r = (await scale(app)) / s0;
    expect(r).toBeGreaterThan(1.09);
    expect(r).toBeLessThan(1.16);
  });

  test("Cmd+wheel zooms too, and the direction follows the sign", async ({ app }) => {
    await setup(app);
    const s0 = await scale(app);
    await wheel(app, { deltaY: 40, metaKey: true });
    const s1 = await scale(app);
    expect(s1).toBeLessThan(s0);
    await wheel(app, { deltaY: -40, metaKey: true });
    expect(await scale(app)).toBeGreaterThan(s1);
  });

  test("zoom is anchored at the pointer: the point under it stays put", async ({ app }) => {
    await setup(app);
    const at = { x: 900, y: 200 };
    const before = await canvasAt(app, at.x, at.y);
    await wheel(app, { deltaY: -10, ctrlKey: true }, at);
    await wheel(app, { deltaY: -10, ctrlKey: true }, at);
    await wheel(app, { deltaY: 8, ctrlKey: true }, at);
    const after = await canvasAt(app, at.x, at.y);
    expect(after.x).toBeCloseTo(before.x, 2);
    expect(after.y).toBeCloseTo(before.y, 2);
  });

  test("the pinch wheel event is cancelled so the page does not zoom", async ({ app }) => {
    await setup(app);
    expect(await wheel(app, { deltaY: -2, ctrlKey: true })).toBe(true);
  });

  test("ctrl+wheel zooms rather than pans", async ({ app }) => {
    await setup(app);
    const b = await view(app);
    await wheel(app, { deltaX: 0, deltaY: -10, ctrlKey: true }, { x: 640, y: 375 });
    const a = await view(app);
    expect(a.s).not.toBeCloseTo(b.s, 4);
  });
});

test.describe("Safari trackpad pinch (gesture events) zooms the map (#35)", () => {
  test("gesture events are cancelled so the page does not zoom", async ({ app }) => {
    await setup(app);
    expect(await gesture(app, "gesturestart", 1, 300, 300)).toBe(true);
    expect(await gesture(app, "gesturechange", 1.2, 300, 300)).toBe(true);
    expect(await gesture(app, "gestureend", 1.2, 300, 300)).toBe(true);
  });

  test("scale is cumulative from gesturestart", async ({ app }) => {
    await setup(app);
    const s0 = await scale(app);
    await gesture(app, "gesturestart", 1, 300, 300);
    await gesture(app, "gesturechange", 1.5, 300, 300);
    await gesture(app, "gesturechange", 2, 300, 300);
    expect(await scale(app)).toBeCloseTo(s0 * 2, 4);
    await gesture(app, "gesturechange", 0.5, 300, 300);
    expect(await scale(app)).toBeCloseTo(s0 * 0.5, 4);
    await gesture(app, "gestureend", 0.5, 300, 300);
    // A new gesture starts from the current zoom.
    await gesture(app, "gesturestart", 1, 300, 300);
    await gesture(app, "gesturechange", 1.2, 300, 300);
    expect(await scale(app)).toBeCloseTo(s0 * 0.5 * 1.2, 4);
  });

  test("zoom is anchored at the gesture point", async ({ app }) => {
    await setup(app);
    const at = { x: 700, y: 250 };
    const s0 = await scale(app);
    const before = await canvasAt(app, at.x, at.y);
    await gesture(app, "gesturestart", 1, at.x, at.y);
    await gesture(app, "gesturechange", 1.7, at.x, at.y);
    expect(await scale(app)).toBeGreaterThan(s0 * 1.6);
    const after = await canvasAt(app, at.x, at.y);
    expect(after.x).toBeCloseTo(before.x, 2);
    expect(after.y).toBeCloseTo(before.y, 2);
  });
});

test.describe("zoom limits apply to every zoom path (#38)", () => {
  test("wheel zoom out stops at the minimum, zoom in stops at the maximum", async ({ app }) => {
    await setup(app);
    for (let i = 0; i < 120; i++) await wheel(app, { deltaY: -100, ctrlKey: true });
    const hi = await scale(app);
    expect(hi).toBeLessThanOrEqual(6);
    expect(hi).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < 300; i++) await wheel(app, { deltaY: 100, ctrlKey: true });
    const lo = await scale(app);
    expect(lo).toBeGreaterThanOrEqual(0.002);
    expect(lo).toBeLessThanOrEqual(0.004);
  });

  test("Safari gesture zoom is clamped both ways", async ({ app }) => {
    await setup(app);
    await gesture(app, "gesturestart", 1, 300, 300);
    await gesture(app, "gesturechange", 1e6, 300, 300);
    const hi = await scale(app);
    expect(hi).toBeLessThanOrEqual(6);
    expect(hi).toBeGreaterThanOrEqual(3);   // it did zoom, up to the limit
    await gesture(app, "gesturechange", 1e-9, 300, 300);
    const lo = await scale(app);
    expect(lo).toBeGreaterThanOrEqual(0.002);
    expect(lo).toBeLessThanOrEqual(0.004);
  });

  test("fit of a map beyond the coordinate cap is clamped to the minimum", async ({ app }) => {
    await setup(app);
    await app.evaluate(() => {
      window.__apme.nodes.update([{ id: "a", x: -2000000, y: 0 }, { id: "b", x: 2000000, y: 900000 }]);
    });
    await app.keyboard.press("f");
    await app.waitForTimeout(500);
    expect(await scale(app)).toBeGreaterThanOrEqual(0.002);
  });

  test("the largest allowed map (+-100,000) still fits the canvas", async ({ app }) => {
    await setup(app);
    await app.evaluate(() => {
      window.__apme.nodes.update([{ id: "a", x: -100000, y: -100000 }, { id: "b", x: 100000, y: 100000 }]);
    });
    await app.keyboard.press("f");
    await app.waitForTimeout(500);
    const r = await app.evaluate(() => {
      const net = window.__apme.network, el = document.getElementById("network");
      const tl = net.canvasToDOM({ x: -100000, y: -100000 }), br = net.canvasToDOM({ x: 100000, y: 100000 });
      return { w: el.clientWidth, h: el.clientHeight, tl, br };
    });
    expect(r.tl.x).toBeGreaterThanOrEqual(0);
    expect(r.tl.y).toBeGreaterThanOrEqual(0);
    expect(r.br.x).toBeLessThanOrEqual(r.w);
    expect(r.br.y).toBeLessThanOrEqual(r.h);
  });

  test.describe("touch pinch", () => {
    test.use({ hasTouch: true, isMobile: false, viewport: { width: 1024, height: 768 } });
    test.skip(({ browserName }) => browserName !== "chromium", "CDP touch is Chromium only");

    const send = (cdp, type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i })) });

    test("a two-finger touch pinch still zooms, and is clamped to the maximum", async ({ app }) => {
      await setup(app);
      const cdp = await app.context().newCDPSession(app);
      const s0 = await scale(app);
      const c = { x: 500, y: 600 };
      await send(cdp, "touchStart", [{ x: c.x - 10, y: c.y }, { x: c.x + 10, y: c.y }]);
      for (let i = 1; i <= 30; i++) {
        await send(cdp, "touchMove", [{ x: c.x - 10 - i * 14, y: c.y }, { x: c.x + 10 + i * 14, y: c.y }]);
        await app.waitForTimeout(16);
      }
      await send(cdp, "touchEnd", []);
      await app.waitForTimeout(100);
      const s1 = await scale(app);
      expect(s1, "pinch out zooms in").toBeGreaterThan(s0 * 1.3);
      expect(s1, "clamped to the maximum").toBeLessThanOrEqual(6);
    });
  });
});

test.describe("popups and editors keep the map still", () => {
  test("wheel over the colour picker, note editor, export panel, toolbar and inline editor", async ({ app }) => {
    await setup(app);
    const before = await view(app);
    const same = async (what) => {
      const a = await view(app);
      expect(a.s, what).toBeCloseTo(before.s, 6);
      expect(a.v.x, what).toBeCloseTo(before.v.x, 3);
      expect(a.v.y, what).toBeCloseTo(before.v.y, 3);
    };
    const p = await nodePagePos(app, "a");
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.locator("#color-picker")).toBeVisible();
    let box = await app.locator("#color-picker").boundingBox();
    await app.mouse.move(box.x + 20, box.y + 20);
    await app.mouse.wheel(30, -200);
    await app.waitForTimeout(100);
    await same("picker");
    await app.keyboard.press("Escape");
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"]); document.activeElement.blur(); });
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    box = await app.locator("#note-editor textarea").boundingBox();
    await app.mouse.move(box.x + 20, box.y + 20);
    await app.mouse.wheel(30, -200);
    await app.waitForTimeout(100);
    await same("note editor");
    await app.keyboard.press("Escape");
    await app.click("#btn-export");
    box = await app.locator("#export-panel").boundingBox();
    await app.mouse.move(box.x + 20, box.y + 20);
    await app.mouse.wheel(30, -200);
    await app.waitForTimeout(100);
    await same("export panel");
    await app.keyboard.press("Escape");
    await app.mouse.move(700, 20);
    await app.mouse.wheel(30, -200);
    await app.waitForTimeout(100);
    await same("toolbar");
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"]); document.activeElement.blur(); });
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    box = await app.locator("#inline-editor").boundingBox();
    await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await app.mouse.wheel(30, -200);
    await app.waitForTimeout(100);
    await same("inline editor");
  });
});

test.describe("right-click still opens the pickers (#42)", () => {
  test("right-click on a node opens the colour picker", async ({ app }) => {
    await setup(app);
    const p = await nodePagePos(app, "a");
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.locator("#color-picker")).toBeVisible();
  });

  test("a contextmenu event (two-finger trackpad click) on a node opens the colour picker", async ({ app }) => {
    await setup(app);
    const p = await nodePagePos(app, "a");
    await app.evaluate(([x, y]) => {
      const el = document.querySelector("#network canvas");
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
    }, [p.x, p.y]);
    await expect(app.locator("#color-picker")).toBeVisible();
  });

  test("right-click on an edge opens the label editor", async ({ app }) => {
    await setup(app);
    const a = await nodePagePos(app, "a");
    const b = await nodePagePos(app, "b");
    await app.mouse.click((a.x + b.x) / 2, (a.y + b.y) / 2, { button: "right" });
    await expect(app.locator("#inline-editor")).toBeVisible();
  });
});

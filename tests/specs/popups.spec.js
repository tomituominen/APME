// Keyboard, focus and popup behaviour found in the bug sweep (one test per
// GitHub issue unless noted).
const { test, expect, loadMermaid, nodeIdByLabel, nodePagePos, onDialog } = require("../helpers/app");

const GRAPH = [
  "flowchart RL",
  '%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0],"b":[-1000,0]}}',
  '  m(("Root"))',
  '  a["A"]',
  '  b["B"]',
  "  m --- a",
  "  a --- b",
].join("\n");

/** Load GRAPH, select the node labelled `label`, and leave focus on the page. */
async function setup(app, label = "A") {
  await loadMermaid(app, GRAPH);
  await app.waitForTimeout(100);
  const id = await nodeIdByLabel(app, label);
  await app.evaluate((i) => {
    window.__apme.network.selectNodes([i]);
    if (document.activeElement) document.activeElement.blur();
  }, id);
  return id;
}

const nodeCount = (app) => app.evaluate(() => window.__apme.nodes.length);

test("saving a note for a node deleted meanwhile adds no ghost node (#16)", async ({ app }) => {
  const id = await setup(app, "B");
  await app.keyboard.press("e");
  await expect(app.locator("#note-editor")).toBeVisible();
  await app.keyboard.type("hello");
  await app.evaluate((i) => window.__apme.nodes.remove(i), id);
  // The editor closes with its node (#17), so there is no Save to click.
  await expect(app.locator("#note-editor")).toBeHidden();
  await app.keyboard.press("Enter");
  expect(await nodeCount(app)).toBe(2);
});

test.describe("the note editor closes like the other popups (#17)", () => {
  for (const button of ["save", "cancel"]) {
    test(`Escape with focus on its ${button} button`, async ({ app }) => {
      const id = await setup(app);
      await app.keyboard.press("e");
      await expect(app.locator("#note-editor textarea")).toBeFocused();
      await app.keyboard.type("draft");
      await app.focus(`#note-editor button.${button}`);
      await app.keyboard.press("Escape");
      await expect(app.locator("#note-editor")).toBeHidden();
      expect(await app.evaluate((i) => window.__apme.nodes.get(i)._note || "", id)).toBe("");
      expect(await nodeCount(app)).toBe(3);
    });
  }

  test("when its node is deleted", async ({ app }) => {
    const id = await setup(app);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    await app.evaluate((i) => window.__apme.nodes.remove(i), id);
    await expect(app.locator("#note-editor")).toBeHidden();
  });

  test("the colour picker also closes when its node is deleted", async ({ app }) => {
    await setup(app);
    const p = await nodePagePos(app, "b");
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.locator("#color-picker")).toBeVisible();
    await app.evaluate(() => window.__apme.network.selectNodes(["b"]));
    await app.keyboard.press("Delete");
    expect(await app.evaluate(() => window.__apme.nodes.get("b"))).toBeNull();
    await expect(app.locator("#color-picker")).toBeHidden();
  });
});

test.describe("shortcuts keep working after toolbar clicks and popups (#18)", () => {
  test("after clicking New", async ({ app }) => {
    await setup(app);
    onDialog(app, (d) => d.accept());   /* "discard changes?" if asked */
    await app.click("#btn-new");
    await app.keyboard.press("n");
    expect(await nodeCount(app)).toBe(1);
  });

  test("after toggling Export shut", async ({ app }) => {
    await setup(app);
    await app.click("#btn-export");
    await app.click("#btn-export");
    await expect(app.locator("#export-panel")).toBeHidden();
    await app.keyboard.press("n");
    expect(await nodeCount(app)).toBe(4);
  });

  test("after closing Export with Escape", async ({ app }) => {
    await setup(app);
    await app.click("#btn-export");
    await expect(app.locator("#export-panel .ep-download")).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(app.locator("#export-panel")).toBeHidden();
    expect(await app.evaluate(() => document.activeElement === document.body)).toBe(true);
    await app.keyboard.press("n");
    expect(await nodeCount(app)).toBe(4);
  });

  test("after picking a colour", async ({ app }) => {
    const id = await setup(app);
    const p = await app.evaluate((i) => {
      const net = window.__apme.network;
      const d = net.canvasToDOM(net.getPositions([i])[i]);
      const r = document.getElementById("network").getBoundingClientRect();
      return { x: r.left + d.x, y: r.top + d.y };
    }, id);
    await app.mouse.click(p.x, p.y, { button: "right" });
    await app.locator("#color-picker .swatch").nth(2).click();
    await expect(app.locator("#color-picker")).toBeHidden();
    await app.evaluate((i) => window.__apme.network.selectNodes([i]), id);
    await app.keyboard.press("n");
    expect(await nodeCount(app)).toBe(4);
  });
});

test.describe("graph keys are ignored while a button or link has focus (#15)", () => {
  const graphState = (app) => app.evaluate(() => ({
    nodes: window.__apme.nodes.length,
    edges: window.__apme.edges.length,
    selected: window.__apme.network.getSelectedNodes(),
  }));

  for (const sel of ["#btn-new", "#btn-open", "#btn-save", "#btn-export", "a.brand"]) {
    test(`on ${sel}`, async ({ app }) => {
      await setup(app);
      const before = await graphState(app);
      // Keep the brand link from opening a tab on Enter.
      await app.evaluate(() => document.querySelector("a.brand").addEventListener("click", (e) => e.preventDefault()));
      for (const key of ["Delete", "Backspace", "ArrowLeft", "Enter", "Tab"]) {
        await app.focus(sel);
        await app.keyboard.press(key);
        expect(await graphState(app), `${key} on ${sel}`).toEqual(before);
      }
      await expect(app.locator("#inline-editor")).toBeHidden();
    });
  }

  test("Backspace there can't trigger the browser's Back (#27)", async ({ app }) => {
    await setup(app);
    await app.evaluate(() => {
      window.__bs = [];
      window.addEventListener("keydown", (e) => { if (e.key === "Backspace") window.__bs.push(e.defaultPrevented); });
    });
    for (const sel of ["#btn-new", "#btn-save", "a.brand"]) {
      await app.focus(sel);
      await app.keyboard.press("Backspace");
    }
    expect(await app.evaluate(() => window.__bs)).toEqual([true, true, true]);
    expect(app.url()).toBe("http://apme.test/");
  });

  test("on the Export panel's Download button", async ({ app }) => {
    await setup(app);
    const before = await graphState(app);
    await app.click("#btn-export");
    await expect(app.locator("#export-panel .ep-download")).toBeFocused();
    await app.keyboard.press("Delete");
    await app.keyboard.press("Backspace");
    expect(await graphState(app)).toEqual(before);
  });
});

for (const how of ["hovered", "right-clicked"]) {
  test(`deleting the ${how} node logs no console errors (#26)`, async ({ app }) => {
    await setup(app);
    const p = await nodePagePos(app, "b");
    if (how === "hovered") await app.mouse.move(p.x, p.y);
    else await app.mouse.click(p.x, p.y, { button: "right" });
    await app.evaluate(() => window.__apme.network.selectNodes(["b"]));
    await app.keyboard.press("Delete");
    expect(await app.evaluate(() => window.__apme.nodes.get("b"))).toBeNull();
    await app.evaluate(() => window.__apme.visRedrawNow());
    // the fixture fails the test on any console error
  });
}

test.describe("keys that confirm an IME composition stay in the editor (#19)", () => {
  /** Send a keydown the way an input method does mid-composition. With
      safari: true, as Safari reports the key that ends a composition
      (isComposing false, keyCode 229). */
  const imeKey = (app, selector, key, safari = false) => app.evaluate(([sel, k, s]) => {
    const el = document.querySelector(sel);
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    const e = new KeyboardEvent("keydown", { key: k, isComposing: !s, bubbles: true, cancelable: true });
    if (s) Object.defineProperty(e, "keyCode", { get: () => 229 });
    el.dispatchEvent(e);
  }, [selector, key, safari]);

  for (const [key, safari] of [["Enter", false], ["Escape", false], ["Tab", false], ["Enter", true]]) {
    test(`label editor: ${key}${safari ? " (Safari keyCode 229)" : ""}`, async ({ app }) => {
      await setup(app);
      await app.keyboard.press("r");
      const ed = app.locator("#inline-editor");
      await expect(ed).toBeFocused();
      await imeKey(app, "#inline-editor", key, safari);
      await expect(ed).toBeVisible();
      expect(await nodeCount(app)).toBe(3);
    });
  }

  for (const [key, safari] of [["Enter", false], ["Escape", false], ["Enter", true]]) {
    test(`note editor: ${key}${safari ? " (Safari keyCode 229)" : ""}`, async ({ app }) => {
      const id = await setup(app);
      await app.keyboard.press("e");
      const ta = app.locator("#note-editor textarea");
      await expect(ta).toBeFocused();
      await app.keyboard.type("draft");
      await imeKey(app, "#note-editor textarea", key, safari);
      await expect(app.locator("#note-editor")).toBeVisible();
      expect(await app.evaluate((i) => window.__apme.nodes.get(i)._note || "", id)).toBe("");
    });
  }

  test("a plain Enter after the composition still saves", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await imeKey(app, "#inline-editor", "Enter");
    await app.keyboard.press("Enter");
    await expect(app.locator("#inline-editor")).toBeHidden();
  });
});

test.describe("popups open at their anchor and stay inside the canvas (#20)", () => {
  const box = (app, sel) => app.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    const c = document.getElementById("canvas-wrap").getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, cl: c.left, ct: c.top, cr: c.right, cb: c.bottom };
  }, sel);
  const inside = (r) => {
    expect(r.l).toBeGreaterThanOrEqual(r.cl);
    expect(r.t).toBeGreaterThanOrEqual(r.ct);
    expect(r.r).toBeLessThanOrEqual(r.cr);
    expect(r.b).toBeLessThanOrEqual(r.cb);
  };
  /** Pan so node `id` sits `dy` px below the centre of the canvas. */
  const panTo = async (app, id, dy) => {
    // vis-network notices a window resize late and then re-centres the view,
    // which would undo the pan: wait until its canvas has the new size.
    await app.waitForFunction(() => {
      const c = document.querySelector("#network canvas");
      return c && Math.abs(c.height / devicePixelRatio - document.getElementById("network").clientHeight) < 1;
    });
    await app.evaluate(([i, d]) => {
      const n = window.__apme.network;
      n.moveTo({ position: n.getPositions([i])[i], offset: { x: 0, y: d }, scale: 1, animation: false });
    }, [id, dy]);
    await app.waitForTimeout(100);
  };

  test("the colour picker opens at the click point", async ({ app }) => {
    await setup(app);
    const p = await nodePagePos(app, "a");
    await app.mouse.click(p.x, p.y, { button: "right" });
    const r = await box(app, "#color-picker");
    expect(Math.abs(r.l - (p.x + 6))).toBeLessThan(2);
    expect(Math.abs(r.t - (p.y + 6))).toBeLessThan(2);
  });

  for (const dy of [190, -190]) {
    test(`the colour picker near the ${dy > 0 ? "bottom" : "top"} of a small window`, async ({ app }) => {
      await app.setViewportSize({ width: 600, height: 500 });
      await setup(app);
      await panTo(app, "a", dy);
      const p = await nodePagePos(app, "a");
      await app.mouse.click(p.x, p.y, { button: "right" });
      await expect(app.locator("#color-picker")).toBeVisible();
      inside(await box(app, "#color-picker"));
      await app.locator("#color-picker .note-action").click();
      await expect(app.locator("#note-editor")).toBeVisible();
      inside(await box(app, "#note-editor"));
    });
  }

  test("the note editor (E) near the bottom of a small window", async ({ app }) => {
    await app.setViewportSize({ width: 600, height: 500 });
    await setup(app);
    await panTo(app, "a", 190);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    inside(await box(app, "#note-editor"));
  });

  test("the export panel still opens under the Export button", async ({ app }) => {
    await setup(app);
    await app.click("#btn-export");
    const b = await app.locator("#btn-export").boundingBox();
    const r = await box(app, "#export-panel");
    expect(Math.abs(r.t - (b.y + b.height + 6))).toBeLessThan(2);
  });
});

test.describe("opening one popup closes the others (#21)", () => {
  const openPicker = async (app) => {
    const p = await nodePagePos(app, "a");
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.locator("#color-picker")).toBeVisible();
  };
  const blur = (app) => app.evaluate(() => document.activeElement && document.activeElement.blur());

  test("colour picker, then E", async ({ app }) => {
    await setup(app);
    await openPicker(app);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    await expect(app.locator("#color-picker")).toBeHidden();
  });

  test("colour picker, then R", async ({ app }) => {
    await setup(app);
    await openPicker(app);
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await expect(app.locator("#color-picker")).toBeHidden();
  });

  test("export panel, then E", async ({ app }) => {
    await setup(app);
    await app.click("#btn-export");
    await expect(app.locator("#export-panel")).toBeVisible();
    await blur(app);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    await expect(app.locator("#export-panel")).toBeHidden();
  });

  test("note editor, then Export from the keyboard", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor textarea")).toBeFocused();
    await app.focus("#btn-export");
    await app.keyboard.press("Enter");
    await expect(app.locator("#export-panel")).toBeVisible();
    await expect(app.locator("#note-editor")).toBeHidden();
  });
});

test.describe("connect mode (C) ends cleanly (#22)", () => {
  const connecting = (app) => expect(app.locator("#network"));

  test("when its source node is deleted", async ({ app }) => {
    await setup(app, "B");
    await app.keyboard.press("c");
    await connecting(app).toHaveClass(/adding-edge/);
    await app.keyboard.press("Delete");
    await connecting(app).not.toHaveClass(/adding-edge/);
    // Read once: the status flash clears itself (#79).
    expect(await app.locator("#status").textContent()).not.toContain("Connect from");
  });

  test("when the source is removed by undo", async ({ app }) => {
    await setup(app, "B");
    await app.keyboard.press("Tab");           // chain a new node off B
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.type("New");
    await app.keyboard.press("Enter");
    await app.keyboard.press("c");             // connect from the new node
    await connecting(app).toHaveClass(/adding-edge/);
    await app.keyboard.press("ControlOrMeta+z");
    expect(await nodeCount(app)).toBe(3);
    await connecting(app).not.toHaveClass(/adding-edge/);
  });

  for (const key of ["r", "e"]) {
    test(`when ${key.toUpperCase()} opens an editor`, async ({ app }) => {
      await setup(app);
      await app.keyboard.press("c");
      await connecting(app).toHaveClass(/adding-edge/);
      await app.keyboard.press(key);
      await connecting(app).not.toHaveClass(/adding-edge/);
      await app.keyboard.press("Escape");
      await connecting(app).not.toHaveClass(/adding-edge/);
    });
  }
});

test.describe("Cmd/Ctrl+S and Cmd/Ctrl+O work in the note editor (#73)", () => {
  test("Save saves the note, then the map", async ({ app }) => {
    const id = await setup(app, "B");
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor textarea")).toBeFocused();
    await app.keyboard.type("typed just before saving");
    onDialog(app, (d) => (d.type() === "prompt" ? d.accept("noted.md") : d.dismiss()));
    const [download] = await Promise.all([
      app.waitForEvent("download"),
      app.keyboard.press("ControlOrMeta+s"),
    ]);
    await expect(app.locator("#note-editor")).toBeHidden();
    expect(await app.evaluate((i) => window.__apme.nodes.get(i)._note, id)).toBe("typed just before saving");
    const saved = require("fs").readFileSync(await download.path(), "utf8");
    expect(saved).toContain("typed just before saving");
  });

  test("Open saves the note, then opens", async ({ app }) => {
    const id = await setup(app, "B");
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor textarea")).toBeFocused();
    await app.keyboard.type("kept");
    const asked = [];
    onDialog(app, (d) => { asked.push(d.message()); return d.accept(); });
    const [chooser] = await Promise.all([
      app.waitForEvent("filechooser"),
      app.keyboard.press("ControlOrMeta+o"),
    ]);
    expect(chooser).toBeTruthy();
    expect(asked).toEqual(["Discard your unsaved changes and open another file?"]);
    expect(await app.evaluate((i) => window.__apme.nodes.get(i)._note, id)).toBe("kept");
  });
});

test.describe("Toolbar buttons commit an open label editor first (#83)", () => {
  async function typeUncommitted(app, label) {
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.press("ControlOrMeta+a");
    await app.keyboard.type(label);
  }

  test("Save writes the typed label, as one undo step", async ({ app }) => {
    const id = await setup(app, "B");
    await typeUncommitted(app, "Typed");
    onDialog(app, (d) => (d.type() === "prompt" ? d.accept("typed.md") : d.dismiss()));
    const [download] = await Promise.all([
      app.waitForEvent("download"),
      app.locator("#btn-save").click(),
    ]);
    await expect(app.locator("#inline-editor")).toBeHidden();
    const saved = require("fs").readFileSync(await download.path(), "utf8");
    expect(saved).toContain('["Typed"]');
    expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(false);
    await app.evaluate(() => window.__apme.undo());
    expect(await app.evaluate((i) => window.__apme.nodes.get(i).label, id)).toBe("B");
  });

  test("Open asks before dropping the typed label", async ({ app }) => {
    const id = await setup(app, "B");
    await typeUncommitted(app, "Typed");
    const asked = [];
    onDialog(app, (d) => { asked.push(d.message()); return d.dismiss(); });
    await app.locator("#btn-open").click();
    expect(asked).toEqual(["Discard your unsaved changes and open another file?"]);
    expect(await app.evaluate((i) => window.__apme.nodes.get(i).label, id)).toBe("Typed");
  });
});

test.describe("Closing the note editor any way but Esc or Cancel keeps the note (#92)", () => {
  async function typeNote(app, label, text) {
    const id = await setup(app, label);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor textarea")).toBeFocused();
    await app.keyboard.type(text);
    return id;
  }
  const note = (app, id) => app.evaluate((i) => window.__apme.nodes.get(i)._note || "", id);

  test("a click on the canvas saves it, as one undo step", async ({ app }) => {
    const id = await typeNote(app, "B", "kept on click");
    const box = await app.locator("#network").boundingBox();
    await app.mouse.click(box.x + 30, box.y + box.height - 30);
    await expect(app.locator("#note-editor")).toBeHidden();
    expect(await note(app, id)).toBe("kept on click");
    await app.evaluate(() => window.__apme.undo());
    expect(await note(app, id)).toBe("");
  });

  test("Save in the toolbar saves it into the file", async ({ app }) => {
    const id = await typeNote(app, "B", "kept on Save");
    onDialog(app, (d) => (d.type() === "prompt" ? d.accept("noted.md") : d.dismiss()));
    const [download] = await Promise.all([
      app.waitForEvent("download"),
      app.locator("#btn-save").click(),
    ]);
    expect(await note(app, id)).toBe("kept on Save");
    expect(require("fs").readFileSync(await download.path(), "utf8")).toContain("kept on Save");
  });

  test("another popup opening from the keyboard saves it", async ({ app }) => {
    const id = await typeNote(app, "B", "kept on switch");
    await app.evaluate(() => document.querySelector("#network .vis-network").focus());
    await app.keyboard.press("x");
    await expect(app.locator("#export-panel")).toBeVisible();
    await expect(app.locator("#note-editor")).toBeHidden();
    expect(await note(app, id)).toBe("kept on switch");
  });

  test("Cancel still discards it", async ({ app }) => {
    const id = await typeNote(app, "B", "thrown away");
    await app.locator("#note-editor button.cancel").click();
    await expect(app.locator("#note-editor")).toBeHidden();
    expect(await note(app, id)).toBe("");
  });

  test("an unchanged note closes without a save", async ({ app }) => {
    const id = await typeNote(app, "B", "");
    const box = await app.locator("#network").boundingBox();
    await app.mouse.click(box.x + 30, box.y + box.height - 30);
    await expect(app.locator("#note-editor")).toBeHidden();
    expect(await app.locator("#status").textContent()).not.toContain("Note");
    expect(await app.evaluate((i) => "_note" in window.__apme.nodes.get(i), id)).toBe(false);
  });
});

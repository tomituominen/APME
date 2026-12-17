// Keyboard-only shortcuts: Open, Export, deselect and connect mode.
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

/** Load GRAPH, select the node labelled `label`, leave focus on the page. */
async function setup(app, label = "A") {
  await loadMermaid(app, GRAPH);
  await app.waitForTimeout(100);
  await app.evaluate(() => window.__apme.markSaved());
  const id = await nodeIdByLabel(app, label);
  await app.evaluate((i) => {
    window.__apme.network.selectNodes([i]);
    if (document.activeElement) document.activeElement.blur();
  }, id);
  return id;
}

/** Record whether the page-level handler preventDefault()ed each keydown. */
async function trackPrevented(app) {
  await app.evaluate(() => {
    window.__prevented = [];
    window.addEventListener("keydown", (e) => window.__prevented.push([e.key, e.defaultPrevented]));
  });
}
const prevented = (app, key) =>
  app.evaluate((k) => (window.__prevented.filter((p) => p[0] === k).pop() || [])[1], key);

const selected = (app) => app.evaluate(() => {
  const s = window.__apme.network.getSelection();
  return { nodes: s.nodes.length, edges: s.edges.length };
});
const edgeCount = (app) => app.evaluate(() => window.__apme.edges.length);
const nodeCount = (app) => app.evaluate(() => window.__apme.nodes.length);
const target = (app) => app.evaluate(() => window.__apme.connectTarget());
const connecting = (app) => expect(app.locator("#network"));

test.describe("Open, Export and Escape shortcuts (#43)", () => {
  test("Cmd/Ctrl+O opens the file picker", async ({ app }) => {
    await setup(app);
    await trackPrevented(app);
    await Promise.all([app.waitForEvent("filechooser"), app.keyboard.press("ControlOrMeta+o")]);
    expect(await prevented(app, "o")).toBe(true);
  });

  test("Cmd/Ctrl+O asks before discarding unsaved changes", async ({ app }) => {
    const id = await setup(app);
    await app.evaluate((i) => window.__apme.nodes.update({ id: i, label: "EDITED" }), id);
    const asked = [];
    onDialog(app, (d) => { asked.push(d.message()); return d.dismiss(); });
    let picked = false;
    app.on("filechooser", () => { picked = true; });
    await app.keyboard.press("ControlOrMeta+o");
    await app.waitForTimeout(200);
    expect(asked).toEqual(["Discard your unsaved changes and open another file?"]);
    expect(picked).toBe(false);
  });

  test("Cmd/Ctrl+O in the label editor commits the label, then opens", async ({ app }) => {
    const id = await setup(app);
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.type("Renamed");
    // The commit makes the document dirty, so the unsaved-changes prompt appears; accept it.
    onDialog(app, (d) => d.accept());
    await Promise.all([app.waitForEvent("filechooser"), app.keyboard.press("ControlOrMeta+o")]);
    expect(await app.evaluate((i) => window.__apme.nodes.get(i).label, id)).toBe("Renamed");
    await expect(app.locator("#inline-editor")).toBeHidden();
  });

  test("X opens the Export panel", async ({ app }) => {
    await setup(app);
    await trackPrevented(app);
    await app.keyboard.press("x");
    await expect(app.locator("#export-panel")).toBeVisible();
    await expect(app.locator("#export-panel .ep-download")).toBeFocused();
    expect(await prevented(app, "x")).toBe(true);
  });

  test("guard: X types normally in the label editor", async ({ app }) => {
    const id = await setup(app);
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.type("Xray");
    await app.keyboard.press("Enter");
    expect(await app.evaluate((i) => window.__apme.nodes.get(i).label, id)).toBe("Xray");
    await expect(app.locator("#export-panel")).toBeHidden();
  });

  test("Escape clears the node selection", async ({ app }) => {
    await setup(app);
    expect((await selected(app)).nodes).toBe(1);
    await trackPrevented(app);
    await app.keyboard.press("Escape");
    expect(await selected(app)).toEqual({ nodes: 0, edges: 0 });
    expect(await prevented(app, "Escape")).toBe(true);
  });

  test("Escape clears a selected line", async ({ app }) => {
    await setup(app);
    await app.evaluate(() => {
      const e = window.__apme.edges.get()[0];
      window.__apme.network.setSelection({ nodes: [], edges: [e.id] });
    });
    expect((await selected(app)).edges).toBe(1);
    await app.keyboard.press("Escape");
    expect(await selected(app)).toEqual({ nodes: 0, edges: 0 });
  });

  test("guard: Escape with nothing selected does nothing harmful", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("Escape");
    await app.keyboard.press("Escape");
    expect(await nodeCount(app)).toBe(3);
  });

  test("Escape closes the Export panel without deselecting", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("x");
    await expect(app.locator("#export-panel")).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(app.locator("#export-panel")).toBeHidden();
    expect((await selected(app)).nodes).toBe(1);
    await app.keyboard.press("Escape");
    expect((await selected(app)).nodes).toBe(0);
  });

  test("guard: Escape closes the note editor without deselecting", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(app.locator("#note-editor")).toBeHidden();
    expect((await selected(app)).nodes).toBe(1);
  });

  test("guard: Escape closes the label editor without deselecting", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(app.locator("#inline-editor")).toBeHidden();
    expect((await selected(app)).nodes).toBe(1);
  });

  test("guard: Escape closes the colour picker without deselecting", async ({ app }) => {
    const id = await setup(app);
    const p = await nodePagePos(app, id);
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.locator("#color-picker")).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(app.locator("#color-picker")).toBeHidden();
    expect((await selected(app)).nodes).toBe(1);
  });

  test("Escape cancels connect mode without deselecting the source", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await connecting(app).toHaveClass(/adding-edge/);
    await app.keyboard.press("Escape");
    await connecting(app).not.toHaveClass(/adding-edge/);
    expect((await selected(app)).nodes).toBe(1);
    await app.keyboard.press("Escape");
    expect((await selected(app)).nodes).toBe(0);
  });
});

test.describe("Connect mode keyboard flow (#41)", () => {
  test("arrows pick a target and Enter draws exactly one edge", async ({ app }) => {
    const b = await setup(app, "B");
    const a = await nodeIdByLabel(app, "A");
    const before = await edgeCount(app);
    await app.keyboard.press("c");
    await connecting(app).toHaveClass(/adding-edge/);
    expect(await target(app)).toBeNull();
    await app.keyboard.press("ArrowRight");     // RL layout: A lies right of B
    expect(await target(app)).toBe(a);
    await expect(app.locator("#status")).toContainText("Enter");
    await app.keyboard.press("Enter");
    await connecting(app).not.toHaveClass(/adding-edge/);
    expect(await target(app)).toBeNull();
    expect(await nodeCount(app)).toBe(3);
    expect(await edgeCount(app)).toBe(before + 1);
    const added = await app.evaluate(([x, y]) =>
      window.__apme.edges.get().filter((e) => e.from === x && e.to === y).length, [b, a]);
    expect(added).toBe(1);
  });

  test("Enter with no target creates no node and stays in connect mode", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await app.keyboard.press("Enter");
    expect(await nodeCount(app)).toBe(3);
    expect(await edgeCount(app)).toBe(2);
    await connecting(app).toHaveClass(/adding-edge/);
    await expect(app.locator("#status")).toContainText("arrow keys");
  });

  test("the status text mentions the keys", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await expect(app.locator("#status")).toContainText("arrow keys and Enter");
  });

  test("stepping back onto the source clears the target", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowLeft");
    expect(await target(app)).not.toBeNull();
    await app.keyboard.press("ArrowRight");
    expect(await target(app)).toBeNull();
    await app.keyboard.press("Enter");
    expect(await edgeCount(app)).toBe(2);
    await connecting(app).toHaveClass(/adding-edge/);
  });

  test("the real selection stays on the source while picking", async ({ app }) => {
    const a = await setup(app, "A");
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowLeft");
    expect(await app.evaluate(() => window.__apme.network.getSelectedNodes())).toEqual([a]);
  });

  test("the highlight clears on Escape", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowLeft");
    expect(await target(app)).not.toBeNull();
    await app.keyboard.press("Escape");
    expect(await target(app)).toBeNull();
    await connecting(app).not.toHaveClass(/adding-edge/);
  });

  test("the highlight clears on clicking empty canvas", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowLeft");
    expect(await target(app)).not.toBeNull();
    const box = await app.locator("#network").boundingBox();
    await app.mouse.click(box.x + box.width / 2, box.y + box.height - 20);
    expect(await target(app)).toBeNull();
    await connecting(app).not.toHaveClass(/adding-edge/);
    expect(await edgeCount(app)).toBe(2);
  });

  test("the highlight is cleared when the source is deleted", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowLeft");
    await app.keyboard.press("Delete");
    expect(await target(app)).toBeNull();
    await connecting(app).not.toHaveClass(/adding-edge/);
  });

  test("the target is drawn as a ring on the canvas", async ({ app }) => {
    await setup(app);
    const b = await nodeIdByLabel(app, "B");
    const ring = async () => {
      const p = await nodePagePos(app, b);
      return app.evaluate(({ x, y }) => {
        // Count amber pixels around the node in the network canvas.
        const c = document.querySelector("#network canvas");
        const r = c.getBoundingClientRect();
        const sx = c.width / r.width, sy = c.height / r.height;
        const d = c.getContext("2d").getImageData(
          Math.max(0, Math.floor((x - 120 - r.left) * sx)), Math.max(0, Math.floor((y - 60 - r.top) * sy)),
          Math.floor(240 * sx), Math.floor(120 * sy)).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 220 && d[i + 1] > 140 && d[i + 1] < 210 && d[i + 2] < 90) n++;
        return n;
      }, p);
    };
    const none = await ring();
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowLeft");
    await app.waitForTimeout(150);
    expect(await ring()).toBeGreaterThan(none + 50);
  });
});

// S at the origin, A to its right, C further right, and B placed so that it is
// the nearest node left of A but outside S's rightward cone. Without a trail,
// Right from S reaches A but Left from A lands on B, not back on S.
const NAV = [
  "flowchart LR",
  '%% APM-DATA: {"v":1,"dir":"LR","master":"s","pos":{"s":[0,0],"a":[200,0],"b":[60,90],"c":[400,0]}}',
  '  s(("S"))',
  '  a["A"]',
  '  b["B"]',
  '  c["C"]',
].join("\n");

test.describe("arrow keys retrace their steps (#48)", () => {
  const selected = (app) => app.evaluate(() => window.__apme.network.getSelectedNodes()[0]);
  async function start(app, id = "s") {
    await loadMermaid(app, NAV);
    await app.evaluate((i) => {
      window.__apme.network.selectNodes([i]);
      if (document.activeElement) document.activeElement.blur();
    }, id);
  }

  test("Right then Left returns to the starting node", async ({ app }) => {
    await start(app);
    await app.keyboard.press("ArrowRight");
    expect(await selected(app)).toBe("a");
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("s");
  });

  test("Right, Right, Left, Left walks back the same way", async ({ app }) => {
    await start(app);
    const seen = [];
    for (const k of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft"]) {
      await app.keyboard.press(k);
      seen.push(await selected(app));
    }
    expect(seen).toEqual(["a", "c", "a", "s"]);
  });

  test("guard: a fresh selection starts without a trail", async ({ app }) => {
    await start(app);
    await app.keyboard.press("ArrowRight");
    // Jump to C directly, then step Left onto A: the S-to-A step is no longer
    // the trail, so Left from A takes the nearest node (B), not S.
    await app.evaluate(() => window.__apme.network.selectNodes(["c"]));
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("a");
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("b");
  });

  test("guard: no step back to a node that has been dragged out of that direction", async ({ app }) => {
    await start(app);
    await app.keyboard.press("ArrowRight");
    await app.evaluate(() => window.__apme.network.moveNode("s", 300, 0));
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("b");
  });

  test("connect mode: Right then Left goes back to having no target", async ({ app }) => {
    await start(app);
    await app.keyboard.press("c");
    await app.keyboard.press("ArrowRight");
    expect(await target(app)).toBe("a");
    await app.keyboard.press("ArrowLeft");
    expect(await target(app)).toBe(null);
  });
});

test.describe("the arrow-key trail is dropped when the selection changes otherwise (#51)", () => {
  const selected = (app) => app.evaluate(() => window.__apme.network.getSelectedNodes()[0]);
  async function click(app, id) {
    const p = await nodePagePos(app, id);
    await app.mouse.click(p.x, p.y);
  }
  async function start(app) {
    await loadMermaid(app, NAV);
    await app.evaluate(() => {
      window.__apme.network.selectNodes(["s"]);
      if (document.activeElement) document.activeElement.blur();
    });
  }

  test("clicking another node and then A again forgets the step from S", async ({ app }) => {
    await start(app);
    await app.keyboard.press("ArrowRight");
    expect(await selected(app)).toBe("a");
    await click(app, "c");
    expect(await selected(app)).toBe("c");
    await click(app, "a");
    expect(await selected(app)).toBe("a");
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("b");
  });

  test("opening a file that reuses the ids forgets the trail", async ({ app }) => {
    await start(app);
    await app.keyboard.press("ArrowRight");
    await loadMermaid(app, NAV);
    await app.evaluate(() => {
      window.__apme.network.selectNodes(["a"]);
      if (document.activeElement) document.activeElement.blur();
    });
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("b");
  });

  test("undo forgets the trail even though it keeps the same node selected", async ({ app }) => {
    await start(app);
    await app.keyboard.press("ArrowRight");
    expect(await selected(app)).toBe("a");
    // An undoable edit that leaves A selected, so trackSelection sees no change.
    await app.evaluate(() => { window.__apme.nodes.update({ id: "a", label: "A2" }); });
    await app.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await app.keyboard.press("ControlOrMeta+z");
    expect(await app.evaluate(() => window.__apme.nodes.get("a").label)).toBe("A");
    expect(await selected(app)).toBe("a");
    await app.keyboard.press("ArrowLeft");
    expect(await selected(app)).toBe("b");
  });
});

test.describe("Delete after New or Open, and for lines", () => {
  const ONE = 'flowchart RL\n  m(("M"))\n  a["Alpha"]\n  b["Bravo"]\n  c["Charlie"]\n  m --- a\n  m --- b\n  m --- c\n';
  const selNodes = (app) => app.evaluate(() => window.__apme.network.getSelectedNodes());
  const click = async (app, id) => { const p = await nodePagePos(app, id); await app.mouse.click(p.x, p.y); };

  test("Delete doesn't select a node from the previously open map (#69)", async ({ app }) => {
    await loadMermaid(app, ONE, "one.md");
    await click(app, "a");
    await click(app, "b");
    // Another map that reuses the ids, as n1, n2... maps do.
    await loadMermaid(app, ONE.replace("Alpha", "Ann").replace("Bravo", "Bob").replace("Charlie", "Cid"), "two.md");
    expect(await selNodes(app), "nothing selected after the load").toEqual([]);
    await click(app, "c");
    await app.keyboard.press("Delete");
    expect(await nodeCount(app)).toBe(3);
    expect(await selNodes(app)).toEqual([]);
  });

  test("deleting a line keeps the view and selects nothing (#71)", async ({ app }) => {
    await loadMermaid(app, ONE, "one.md");
    await click(app, "a");
    const eid = await app.evaluate(() => window.__apme.edges.get().find((e) => e.to === "c").id);
    const mid = await app.evaluate((id) => {
      const net = window.__apme.network;
      const d = net.canvasToDOM(net.body.edges[id].edgeType.getPoint(0.5));
      const r = document.getElementById("network").getBoundingClientRect();
      return { x: r.left + d.x, y: r.top + d.y };
    }, eid);
    await app.mouse.click(mid.x, mid.y);
    expect(await app.evaluate(() => window.__apme.network.getSelectedEdges())).toEqual([eid]);
    const view = await app.evaluate(() => window.__apme.network.getViewPosition());
    await trackPrevented(app);
    await app.keyboard.press("Delete");
    expect(await prevented(app, "Delete")).toBe(true);
    await app.waitForTimeout(300);   // a focus animation would be 180 ms
    expect(await edgeCount(app)).toBe(2);
    expect(await selNodes(app)).toEqual([]);
    expect(await app.evaluate(() => window.__apme.network.getViewPosition())).toEqual(view);
  });
});

test.describe("the master node can't be deleted (#80)", () => {
  // x points INTO the master, so a cascade from x used to reach it.
  const MAP = 'flowchart RL\n  m(("M"))\n  a["A"]\n  b["B"]\n  x["X"]\n  m --- a\n  a --- b\n  x --- m\n';
  const ids = (app) => app.evaluate(() => window.__apme.nodes.getIds().sort());
  async function del(app, sel) {
    await app.evaluate((s) => {
      window.__apme.network.selectNodes(s, false);   // nodes only, like a click
      if (document.activeElement) document.activeElement.blur();
    }, sel);
    await app.keyboard.press("Delete");
    return app.locator("#status").textContent();   // read once: it's a flash
  }

  test("Delete on the master alone keeps it and says why", async ({ app }) => {
    await loadMermaid(app, MAP);
    expect(await del(app, ["m"])).toBe("The master node can't be deleted.");
    expect(await ids(app)).toEqual(["a", "b", "m", "x"]);
  });

  test("Delete on the master and another node deletes only the other", async ({ app }) => {
    await loadMermaid(app, MAP);
    expect(await del(app, ["m", "a"])).toContain("the master node can't be deleted");
    expect(await ids(app)).toEqual(["m", "x"]);
  });

  test("the cascade from a node with a line into the master stops there", async ({ app }) => {
    await loadMermaid(app, MAP);
    await del(app, ["x"]);
    expect(await ids(app)).toEqual(["a", "b", "m"]);
    expect(await app.evaluate(() => window.__apme.nodes.get("m")._master)).toBe(true);
  });

  test("cancelling the first node of an empty map still removes it", async ({ app }) => {
    await app.locator("#network").focus();
    await app.keyboard.press("n");
    await expect(app.locator("#inline-editor")).toBeFocused();
    expect(await app.evaluate(() => window.__apme.nodes.get()[0]._master)).toBe(true);
    await app.keyboard.press("Escape");
    expect(await nodeCount(app)).toBe(0);
  });
});

test.describe("Enter, the arrows and Delete leave Cmd, Ctrl and Alt to the browser (#89)", () => {
  for (const key of ["Control+Enter", "Meta+Enter", "Alt+Enter"]) {
    test(`${key} adds no node`, async ({ app }) => {
      await setup(app);
      await trackPrevented(app);
      await app.keyboard.press(key);
      await app.waitForTimeout(100);
      expect(await nodeCount(app)).toBe(3);
      await expect(app.locator("#inline-editor")).toBeHidden();
      expect(await prevented(app, "Enter")).toBe(false);
    });
  }

  for (const key of ["Control+Backspace", "Meta+Backspace", "Alt+Delete"]) {
    test(`${key} deletes nothing`, async ({ app }) => {
      await setup(app);
      await app.keyboard.press(key);
      await app.waitForTimeout(100);
      expect(await nodeCount(app)).toBe(3);
    });
  }

  for (const key of ["Alt+ArrowDown", "Control+ArrowRight", "Meta+ArrowDown"]) {
    test(`${key} keeps the selection and its default`, async ({ app }) => {
      const id = await setup(app);
      await trackPrevented(app);
      await app.keyboard.press(key);
      expect(await prevented(app, key.split("+")[1])).toBe(false);
      expect(await app.evaluate(() => window.__apme.network.getSelectedNodes())).toEqual([id]);
    });
  }

  test("Shift still works: Shift+Enter adds a sibling", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("Shift+Enter");
    await expect(app.locator("#inline-editor")).toBeVisible();
    expect(await nodeCount(app)).toBe(4);
  });
});

test.describe("shortcuts work on non-Latin keyboard layouts (#91)", () => {
  /** Dispatch a keydown as a Russian layout sends it: a Cyrillic key, the Latin key's code. */
  const press = (app, init) => app.evaluate((init) => {
    const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    (document.activeElement || document.body).dispatchEvent(e);
    return e.defaultPrevented;
  }, init);

  test("Ctrl+S saves", async ({ app }) => {
    await setup(app);
    const asked = [];
    onDialog(app, (d) => { asked.push(d.type()); return d.dismiss(); });
    expect(await press(app, { key: "ы", code: "KeyS", ctrlKey: true })).toBe(true);
    await expect.poll(() => asked).toEqual(["prompt"]);
  });

  test("Ctrl+Z undoes and Ctrl+Shift+Z redoes", async ({ app }) => {
    await setup(app);
    await app.keyboard.press("n");
    await app.keyboard.type("New");
    await app.keyboard.press("Enter");
    expect(await nodeCount(app)).toBe(4);
    expect(await press(app, { key: "я", code: "KeyZ", ctrlKey: true })).toBe(true);
    expect(await nodeCount(app)).toBe(3);
    expect(await press(app, { key: "Я", code: "KeyZ", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(await nodeCount(app)).toBe(4);
  });

  test("the letter shortcuts work: N adds a node", async ({ app }) => {
    await setup(app);
    expect(await press(app, { key: "т", code: "KeyN" })).toBe(true);
    await expect(app.locator("#inline-editor")).toBeVisible();
    expect(await nodeCount(app)).toBe(4);
  });

  test("Option and AltGr letters are still left alone", async ({ app }) => {
    await setup(app);
    expect(await press(app, { key: "ß", code: "KeyS", altKey: true, metaKey: true })).toBe(false);
    expect(await press(app, { key: "ñ", code: "KeyN", altKey: true })).toBe(false);
    expect(await nodeCount(app)).toBe(3);
  });
});

test("the first Enter on Export opens it after a press dragged off the button (#90)", async ({ app }) => {
  await setup(app);
  const panel = app.locator("#export-panel");
  const btn = app.locator("#btn-export");
  await btn.click();
  await expect(panel).toBeVisible();
  const b = await btn.boundingBox();
  await app.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await app.mouse.down();
  await app.mouse.move(b.x + b.width / 2, b.y + 300);
  await app.mouse.up();
  await expect(panel).toBeHidden();
  await btn.focus();
  await app.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  // A second mouse click on the button still closes it.
  await btn.click();
  await expect(panel).toBeHidden();
});

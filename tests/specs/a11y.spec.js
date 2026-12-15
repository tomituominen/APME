// Keyboard focus after popups close (#37) and screen-reader semantics (#39).
const { test, expect, loadMermaid, nodeIdByLabel, nodePagePos } = require("../helpers/app");

const GRAPH = 'flowchart RL\n  m(("Master"))\n  a["Alpha"]\n  m --- a\n';

// vis-network's focusable container inside the #network region.
const canvas = (page) => page.locator("#network .vis-network");

/** Leave a draft in storage, then reload so the recovery banner shows. */
async function bannerUp(app) {
  await loadMermaid(app, GRAPH, "draft.md");
  await app.evaluate(() => {
    window.__apme.nodes.update({ id: "a", label: "EDITED" });
    window.__apme.flushAutosave();
  });
  await app.reload();
  await app.waitForFunction(() => !!window.__apme);
  await expect(app.locator("#recovery-banner")).toBeVisible();
}

/** Right-click a node by label to open the colour picker. */
async function openPicker(app, label = "Alpha") {
  await loadMermaid(app, GRAPH);
  await app.waitForTimeout(100);
  const p = await nodePagePos(app, await nodeIdByLabel(app, label));
  await app.mouse.click(p.x, p.y, { button: "right" });
  await expect(app.locator("#color-picker")).toBeVisible();
}

test.describe("focus after closing popups (#37)", () => {
  test("Escape in the export panel returns focus to the Export button", async ({ app }) => {
    await app.locator("#btn-export").focus();
    await app.keyboard.press("Enter");
    await expect(app.locator("#export-panel")).toBeVisible();
    await expect(app.locator("#export-panel .ep-download")).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(app.locator("#export-panel")).toBeHidden();
    await expect(app.locator("#btn-export")).toBeFocused();
  });

  test("Escape in the export panel opened with X keeps focus off the toolbar buttons", async ({ app }) => {
    await app.keyboard.press("x");
    await expect(app.locator("#export-panel")).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(app.locator("#export-panel")).toBeHidden();
    // Nothing had focus to give back; a toolbar button must not get it (it would block graph shortcuts).
    expect(await app.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test("Restore on the recovery banner moves focus to the canvas region", async ({ app }) => {
    await bannerUp(app);
    await app.locator("#recovery-banner button.rb-primary").focus();
    await app.keyboard.press("Enter");
    await expect(app.locator("#recovery-banner")).toHaveCount(0);
    await expect(canvas(app)).toBeFocused();
  });

  test("Discard on the recovery banner moves focus to the canvas region", async ({ app }) => {
    await bannerUp(app);
    await app.getByRole("button", { name: "Discard" }).focus();
    await app.keyboard.press("Enter");
    await expect(app.locator("#recovery-banner")).toHaveCount(0);
    await expect(canvas(app)).toBeFocused();
  });

  test("Escape in the note editor returns focus to the canvas it was opened from", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => window.__apme.network.selectNodes(["a"]));
    await canvas(app).focus();
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor")).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(app.locator("#note-editor")).toBeHidden();
    await expect(canvas(app)).toBeFocused();
  });

  test("Escape in the colour picker returns focus to the canvas it was opened from", async ({ app }) => {
    await openPicker(app);
    await app.locator("#color-picker button.swatch").first().focus();
    await app.keyboard.press("Escape");
    await expect(app.locator("#color-picker")).toBeHidden();
    await expect(canvas(app)).toBeFocused();
  });
});

test.describe("screen reader semantics (#39)", () => {
  test("status pill is a polite live region and receives messages", async ({ app }) => {
    const status = app.getByRole("status");
    await expect(status).toHaveAttribute("aria-live", "polite");
    await expect(status).toHaveText("");
    await app.keyboard.press("ControlOrMeta+z");
    await expect(status).toHaveText("Nothing to undo");
  });

  test("recovery banner is announced as an alert with a name", async ({ app }) => {
    await bannerUp(app);
    await expect(app.getByRole("alert", { name: "Crash recovery" })).toBeVisible();
  });

  test("canvas region has a role, a name and a shortcut description", async ({ app }) => {
    const net = app.getByRole("application", { name: "Attack path map canvas" });
    await expect(net).toHaveCount(1);
    await expect(net).toHaveAccessibleDescription(/new node.*chain.*sibling.*connect.*note/);
  });

  test("curve dropdown has an accessible name", async ({ app }) => {
    await expect(app.locator("#curve-select")).toHaveAccessibleName("Line curve style");
    await expect(app.getByRole("combobox", { name: "Line curve style" })).toHaveCount(1);
  });

  test("label editor says whether it edits a node or a line", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => window.__apme.network.selectNodes(["a"]));
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await expect(app.locator("#inline-editor")).toHaveAccessibleName("Node label");
    await app.keyboard.press("Escape");

    const ep = await app.evaluate(() => {
      const id = window.__apme.edges.getIds()[0];
      const net = window.__apme.network;
      const pos = net.getPositions(["m", "a"]);
      const mid = net.canvasToDOM({ x: (pos.m.x + pos.a.x) / 2, y: (pos.m.y + pos.a.y) / 2 });
      const r = document.getElementById("network").getBoundingClientRect();
      return { id, x: r.left + mid.x, y: r.top + mid.y };
    });
    await app.mouse.click(ep.x, ep.y, { button: "right" });
    await expect(app.locator("#inline-editor")).toBeVisible();
    await expect(app.locator("#inline-editor")).toHaveAccessibleName("Line label");
  });

  test("note textarea has an accessible name", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => window.__apme.network.selectNodes(["a"]));
    await app.keyboard.press("e");
    await expect(app.locator("#note-editor textarea")).toHaveAccessibleName('Note for "Alpha"');
  });

  test("colour picker items are menu items with colour names and checked state", async ({ app }) => {
    await openPicker(app);
    const menu = app.getByRole("menu", { name: /colour/i });
    await expect(menu.getByRole("menuitemradio")).toHaveCount(8 + 3);
    await expect(menu.getByRole("menuitemradio", { name: "Red" })).toHaveAttribute("aria-checked", "false");
    await expect(menu.getByRole("menuitemradio", { name: "Box" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemradio", { name: "Circle" })).toHaveAttribute("aria-checked", "false");
    await expect(menu.getByRole("menuitem", { name: "Add a note" })).toHaveCount(1);

    await menu.getByRole("menuitemradio", { name: "Red" }).click();
    await expect(app.getByRole("status")).toContainText("Set colour Red");
    // Reopen: the checked state follows the node's colour.
    const p = await nodePagePos(app, await nodeIdByLabel(app, "Alpha"));
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.getByRole("menuitemradio", { name: "Red" })).toHaveAttribute("aria-checked", "true");
    await expect(app.getByRole("menuitemradio", { name: "Slate blue (default)" })).toHaveAttribute("aria-checked", "false");
    await app.getByRole("menuitemradio", { name: "Slate blue (default)" }).click();
    await expect(app.getByRole("status")).toContainText("Set colour Slate blue");
    await app.mouse.click(p.x, p.y, { button: "right" });
    await expect(app.getByRole("menuitemradio", { name: "Slate blue (default)" })).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("focus after the label editor closes (#46)", () => {
  async function renameAlpha(app) {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => window.__apme.network.selectNodes(["a"]));
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
  }

  test("Escape hands focus to the canvas region", async ({ app }) => {
    await renameAlpha(app);
    await app.keyboard.press("Escape");
    await expect(app.locator("#inline-editor")).toBeHidden();
    await expect(canvas(app)).toBeFocused();
  });

  test("Enter commits and hands focus to the canvas region, where shortcuts still work", async ({ app }) => {
    await renameAlpha(app);
    await app.keyboard.type("Beta");
    await app.keyboard.press("Enter");
    await expect(canvas(app)).toBeFocused();
    expect(await app.evaluate(() => window.__apme.nodes.get("a").label)).toBe("Beta");
    const before = await app.evaluate(() => window.__apme.nodes.length);
    await app.keyboard.press("n");
    await expect(app.locator("#inline-editor")).toBeFocused();
    expect(await app.evaluate(() => window.__apme.nodes.length)).toBe(before + 1);
  });

  test("cancelling an empty new node hands focus to the canvas region", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await app.keyboard.press("n");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(canvas(app)).toBeFocused();
  });

  test("guard: clicking another control commits without stealing its focus", async ({ app }) => {
    await renameAlpha(app);
    await app.locator("#curve-select").focus();
    await expect(app.locator("#inline-editor")).toBeHidden();
    await expect(app.locator("#curve-select")).toBeFocused();
  });
});

test.describe("shortcut hint on small screens (#47)", () => {
  test("hidden at phone width, but still describes the canvas", async ({ app }) => {
    await app.setViewportSize({ width: 390, height: 844 });
    await expect(app.locator("#shortcut-hint")).toBeHidden();
    await expect(app.locator("#network")).toHaveAccessibleDescription(/new node/);
  });

  test("guard: shown on desktop", async ({ app }) => {
    await expect(app.locator("#shortcut-hint")).toBeVisible();
  });

  test("keys are never split across lines when the hint wraps", async ({ app }) => {
    // Before the fix keys like "drag line" or "right-click" split at
    // ordinary desktop widths too (about 650, 880, 990, 1100, 1250 px).
    const split = [];
    for (let w = 641; w <= 1400; w += 7) {
      await app.setViewportSize({ width: w, height: 800 });
      const s = await app.evaluate(() =>
        [...document.querySelectorAll("#shortcut-hint .kbd")]
          .filter((k) => k.getClientRects().length > 1).map((k) => k.textContent));
      if (s.length) split.push(w + ": " + s.join(", "));
    }
    expect(split).toEqual([]);
  });
});

test.describe("no focus frame around the canvas (#50)", () => {
  test("a window switch after a rename does not bring the frame back (#54)", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"]); if (document.activeElement) document.activeElement.blur(); });
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.press("Enter");
    await expect(canvas(app)).toBeFocused();
    // A window switch fires blur on the canvas while it stays the active element.
    await canvas(app).evaluate((el) => el.dispatchEvent(new FocusEvent("blur")));
    expect(hidden(await outline(app))).toBe(true);
  });

  test("a window switch after Tabbing in keeps the frame (#54, #57)", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => { window.__apme.network.unselectAll(); if (document.activeElement) document.activeElement.blur(); });
    await app.locator("#curve-select").focus();
    await app.keyboard.press("Tab");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(false);
    await canvas(app).evaluate((el) => el.dispatchEvent(new FocusEvent("blur")));
    expect(hidden(await outline(app))).toBe(false);
  });

  test("a mouse click on a node then arrow keys and F leave no frame (#57)", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.waitForTimeout(100);
    const p = await nodePagePos(app, await nodeIdByLabel(app, "Alpha"));
    await app.mouse.click(p.x, p.y);
    await expect(canvas(app)).toBeFocused();
    await app.keyboard.press("ArrowRight");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
    await app.keyboard.press("f");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
  });

  test("a mouse click on empty canvas then a key leaves no frame (#57)", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.waitForTimeout(100);
    const box = await canvas(app).boundingBox();
    await app.mouse.click(box.x + box.width - 20, box.y + box.height - 20);
    await expect(canvas(app)).toBeFocused();
    await app.keyboard.press("ArrowRight");
    expect(hidden(await outline(app))).toBe(true);
  });

  // Decision: a mouse interaction ends the keyboard-entry state. The click puts
  // the selection ring on a node, which shows where focus is, so a frame that
  // survived the click would be the same noise as in #57.
  test("Tab in, then a mouse click on a node and an arrow key: the frame is gone (#57)", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.waitForTimeout(100);
    await app.evaluate(() => { window.__apme.network.unselectAll(); if (document.activeElement) document.activeElement.blur(); });
    await app.locator("#curve-select").focus();
    await app.keyboard.press("Tab");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(false);
    const p = await nodePagePos(app, await nodeIdByLabel(app, "Alpha"));
    await app.mouse.click(p.x, p.y);
    await app.keyboard.press("ArrowRight");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
  });

  test("Restore on the recovery banner leaves the canvas without an outline", async ({ app }) => {
    await bannerUp(app);
    await app.locator("#recovery-banner button", { hasText: /restore/i }).focus();
    await app.keyboard.press("Enter");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
  });

  const outline = (page) => canvas(page).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: cs.outlineWidth };
  });
  const hidden = (o) => o.style === "none" || parseFloat(o.width) === 0;

  test("after renaming with R, type, Enter the canvas is focused without an outline", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"]); if (document.activeElement) document.activeElement.blur(); });
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.type("Beta");
    await app.keyboard.press("Enter");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
  });

  test("after Escape from the colour picker the canvas has no outline", async ({ app }) => {
    await openPicker(app);
    await app.locator("#color-picker button.swatch").first().focus();
    await app.keyboard.press("Escape");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
  });

  test("Tabbing into the canvas from a toolbar control shows an outline", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => { window.__apme.network.unselectAll(); if (document.activeElement) document.activeElement.blur(); });
    await app.locator("#curve-select").focus();
    await app.keyboard.press("Tab");
    await expect(canvas(app)).toBeFocused();
    expect(await canvas(app).evaluate((el) => el.matches(":focus-visible"))).toBe(true);
    expect(hidden(await outline(app))).toBe(false);
  });

  test("the frame is back after Tabbing out and in again following a rename", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await app.evaluate(() => { window.__apme.network.selectNodes(["a"]); if (document.activeElement) document.activeElement.blur(); });
    await app.keyboard.press("r");
    await expect(app.locator("#inline-editor")).toBeFocused();
    await app.keyboard.type("Beta");
    await app.keyboard.press("Enter");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(true);
    // Move on to the curve dropdown (Shift+Tab on the canvas would chain a node
    // off the selection), then Tab back in: now it is the user's own doing.
    await app.locator("#curve-select").focus();
    await expect(canvas(app)).not.toBeFocused();
    await app.keyboard.press("Tab");
    await expect(canvas(app)).toBeFocused();
    expect(hidden(await outline(app))).toBe(false);
  });

  test("guard: a toolbar button focused from the keyboard keeps its focus outline", async ({ app }) => {
    await loadMermaid(app, GRAPH);
    await canvas(app).focus();
    await app.keyboard.press("Shift");
    await app.locator("#btn-new").focus();
    const info = await app.evaluate(() => {
      const el = document.activeElement, cs = getComputedStyle(el);
      return { tag: el.tagName, fv: el.matches(":focus-visible"), style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(info.tag).toBe("BUTTON");
    expect(info.fv).toBe(true);
    expect(hidden(info)).toBe(false);
  });
});

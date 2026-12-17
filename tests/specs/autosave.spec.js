const { test, expect, loadMermaid, newTab, onDialog, typeLabel, AUTOSAVE_KEY } = require("../helpers/app");

const GRAPH = 'flowchart RL\n  m(("Master"))\n  a["Alpha"]\n  m --- a\n';

/** Every autosave draft in storage (each tab has its own key). */
function drafts(page) {
  return page.evaluate((k) => Object.keys(localStorage)
    .filter((key) => key === k || key.startsWith(k + ":"))
    .map((key) => JSON.parse(localStorage.getItem(key))), AUTOSAVE_KEY);
}

/** The only draft in storage, or null; fails if there are several. */
async function draft(page) {
  const all = await drafts(page);
  expect(all.length, "number of drafts").toBeLessThanOrEqual(1);
  return all[0] || null;
}

async function reload(page) {
  await page.reload();
  await page.waitForFunction(() => !!window.__apme);
}

/** Load GRAPH, then make an unsaved edit and flush it to storage. */
async function makeDirtyDraft(page, label = "EDITED") {
  await loadMermaid(page, GRAPH, "draft.md");
  await page.evaluate((l) => {
    window.__apme.nodes.update({ id: "a", label: l });
    window.__apme.flushAutosave();
  }, label);
}

test("no draft for an empty canvas or a freshly loaded (clean) graph", async ({ app }) => {
  await app.evaluate(() => window.__apme.flushAutosave());
  expect(await draft(app)).toBeNull();

  await loadMermaid(app, GRAPH, "clean.md");
  await app.evaluate(() => window.__apme.flushAutosave());
  expect(await draft(app)).toBeNull();
});

test("an unsaved edit writes a draft; saving removes it", async ({ app }) => {
  await makeDirtyDraft(app);
  const d = await draft(app);
  expect(d).not.toBeNull();
  expect(d.filename).toBe("draft.md");
  expect(typeof d.savedAt).toBe("number");
  expect(d.mermaid).toContain('a["EDITED"]');

  // markSaved() is what Save/Open/New call: the graph now matches a file.
  await app.evaluate(() => { window.__apme.markSaved(); window.__apme.flushAutosave(); });
  expect(await draft(app)).toBeNull();
});

test("edits are autosaved without an explicit flush (debounced)", async ({ app }) => {
  await loadMermaid(app, GRAPH, "draft.md");
  await app.evaluate(() => window.__apme.nodes.update({ id: "a", label: "DEBOUNCED" }));
  await expect.poll(async () => (await draft(app))?.mermaid ?? "", { timeout: 3000 })
    .toContain('a["DEBOUNCED"]');
});

test("after a reload, Restore brings back the exact unsaved work", async ({ app }) => {
  await makeDirtyDraft(app, "CRASH-EDIT");
  await reload(app);

  const banner = app.locator("#recovery-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Recovered unsaved work of "draft.md"');
  expect(await app.evaluate(() => window.__apme.nodes.length), "canvas empty until Restore").toBe(0);

  await banner.locator("button.rb-primary").click();
  await expect(banner).toBeHidden();
  const state = await app.evaluate(() => ({
    label: window.__apme.nodes.get("a").label,
    count: window.__apme.nodes.length,
    unsaved: window.__apme.hasUnsavedChanges(),
  }));
  expect(state).toEqual({ label: "CRASH-EDIT", count: 2, unsaved: true });
  await expect(app.locator("#status")).toContainText("Recovered unsaved work");
});

test("Restore keeps a draft that won't load, and its banner (#76)", async ({ app }) => {
  await makeDirtyDraft(app);
  // Spoil the stored draft as the page loads (a reload flushes the good
  // one first): text with no nodes, as from a hand edit or a format change.
  await app.addInitScript((k) => {
    for (const key of Object.keys(localStorage)) {
      if (key !== k && !key.startsWith(k + ":")) continue;
      const d = JSON.parse(localStorage.getItem(key));
      d.mermaid = "flowchart RL\n";
      localStorage.setItem(key, JSON.stringify(d));
    }
  }, AUTOSAVE_KEY);
  await reload(app);

  const alerts = [];
  onDialog(app, (d) => { alerts.push(d.message()); return d.dismiss(); });
  const banner = app.locator("#recovery-banner");
  await banner.locator("button.rb-primary").click();
  await expect.poll(() => alerts).toEqual(["Mermaid file contained no nodes or edges."]);
  await expect(app.locator("#status")).toHaveText("Couldn't restore the draft");
  await expect(banner).toBeVisible();
  expect((await draft(app))?.mermaid, "the draft is kept").toBe("flowchart RL\n");

  // ...and can still be discarded.
  await banner.locator("button:not(.rb-primary)").click();
  await expect(banner).toBeHidden();
  expect(await draft(app)).toBeNull();
});

test("Discard drops the draft for good", async ({ app }) => {
  await makeDirtyDraft(app);
  await reload(app);

  const banner = app.locator("#recovery-banner");
  await banner.locator("button:not(.rb-primary)").click();
  await expect(banner).toBeHidden();
  expect(await draft(app)).toBeNull();
  expect(await app.evaluate(() => window.__apme.nodes.length)).toBe(0);

  await reload(app);
  await app.waitForTimeout(500); // the banner would appear after the open-tabs check
  await expect(banner).toHaveCount(0);
});

test("each tab keeps its own draft; another tab can't delete it (#9)", async ({ app, context }) => {
  await makeDirtyDraft(app, "TAB-A");

  // Tab B opens while A is still open: no banner for A's live work, and
  // B going clean, loading a file or hiding must leave A's draft alone.
  const b = await newTab(context);
  await b.waitForTimeout(500);
  await expect(b.locator("#recovery-banner")).toHaveCount(0);
  await b.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await loadMermaid(b, GRAPH, "b.md");
  await b.evaluate(() => window.__apme.flushAutosave());
  expect((await draft(app)).mermaid).toContain("TAB-A");
  await b.close();

  // Once A is gone (closed or crashed), the next tab offers its work.
  await app.close();
  const c = await newTab(context);
  await expect(c.locator("#recovery-banner")).toBeVisible();
  await c.locator("#recovery-banner button.rb-primary").click();
  expect(await c.evaluate(() => window.__apme.nodes.get("a").label)).toBe("TAB-A");
  await c.close();
});

test("the offered draft survives new edits until Restore or Discard (#12)", async ({ app }) => {
  await makeDirtyDraft(app, "CRASHED");
  await reload(app);
  await expect(app.locator("#recovery-banner")).toBeVisible();

  // Ignore the banner and start a new map.
  await app.keyboard.press("n");
  await typeLabel(app, "Fresh");
  await app.evaluate(() => window.__apme.flushAutosave());
  const all = (await drafts(app)).map((d) => d.mermaid);
  expect(all.some((m) => m.includes("CRASHED")), "the offered draft").toBe(true);
  expect(all.some((m) => m.includes("Fresh")), "the new work's own draft").toBe(true);

  // Reloading offers the newest unsaved work; the older draft is still kept.
  await reload(app);
  await expect(app.locator("#recovery-banner")).toBeVisible();
  expect((await drafts(app)).length).toBe(2);
});

test("Restore asks before replacing new unsaved work (#11)", async ({ app }) => {
  await makeDirtyDraft(app, "CRASHED");
  await reload(app);
  const banner = app.locator("#recovery-banner");
  await expect(banner).toBeVisible();
  await app.keyboard.press("n");
  await typeLabel(app, "Fresh");

  const asked = [];
  onDialog(app, (d) => { asked.push(d.message()); return d.dismiss(); });
  await banner.locator("button.rb-primary").click();
  expect(asked).toEqual(["Replace your current unsaved map with the recovered draft?"]);
  const labels = () => app.evaluate(() => window.__apme.nodes.get().map((n) => n.label));
  expect(await labels(), "kept on Cancel").toEqual(["Fresh"]);
  await expect(banner).toBeVisible();

  onDialog(app, (d) => d.accept());
  await banner.locator("button.rb-primary").click();
  expect(await labels()).toContain("CRASHED");
  await expect(banner).toBeHidden();
});

test("saving drops the draft straight away (#14)", async ({ app }) => {
  await makeDirtyDraft(app);
  expect(await draft(app)).not.toBeNull();
  onDialog(app, (d) => (d.type() === "prompt" ? d.accept("saved.md") : d.dismiss()));
  await Promise.all([app.waitForEvent("download"), app.locator("#btn-save").click()]);
  expect(await draft(app)).toBeNull();
});

test("emptying a map counts as unsaved and keeps its draft (#25)", async ({ app }) => {
  await makeDirtyDraft(app, "BEFORE-DELETE");
  await app.evaluate(() => {
    const A = window.__apme;
    A.edges.remove(A.edges.getIds());
    A.nodes.remove(A.nodes.getIds());
    A.flushAutosave();
  });
  expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(true);
  expect((await draft(app)).mermaid).toContain("BEFORE-DELETE");

  // A loaded, never-edited map emptied: also unsaved.
  await loadMermaid(app, GRAPH, "clean.md");
  await app.evaluate(() => {
    window.__apme.edges.remove(window.__apme.edges.getIds());
    window.__apme.nodes.remove(window.__apme.nodes.getIds());
  });
  expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(true);
});

test("a fresh canvas stays clean after adding and deleting a node (#25)", async ({ app }) => {
  await app.keyboard.press("n");
  await typeLabel(app, "Temp");
  expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(true);
  await app.evaluate(() => { window.__apme.nodes.remove(window.__apme.nodes.getIds()); window.__apme.flushAutosave(); });
  expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(false);
  expect(await draft(app)).toBeNull();
});

test.describe("layout keys are autosaved (#72)", () => {
  // No stored positions, so nothing is pinned and D / A only move nodes.
  const DEEP = [
    "flowchart RL",
    '  m(("Master"))', '  c1["C1"]', '  c2["C2"]', '  g1["G1"]', '  g2["G2"]',
    "  m --- c1", "  m --- c2", "  c1 --- g1", "  c1 --- g2",
  ].join("\n");
  const exported = (app) => app.evaluate(() => window.__apme.exportMermaid());

  async function start(app) {
    await loadMermaid(app, DEEP, "deep.md");
    // Store the laid-out positions in the DataSet first: storing them is a
    // DataSet change that would schedule a draft by itself.
    await app.evaluate(() => {
      window.__apme.network.storePositions();
      window.__apme.markSaved();
      window.__apme.flushAutosave();
    });
    expect(await draft(app)).toBeNull();
    await app.locator("#network").focus();
  }

  test("D (flip direction)", async ({ app }) => {
    await start(app);
    await app.keyboard.press("d");
    // Wait for the draft before exporting: exportMermaid() stores positions,
    // which is itself a change that schedules a draft.
    await expect.poll(() => draft(app), { timeout: 3000 }).not.toBeNull();
    const d = await draft(app);
    expect(d.mermaid).toContain('"dir":"LR"');
    expect(d.mermaid).toBe(await exported(app));
  });

  test("A (auto layout)", async ({ app }) => {
    await start(app);
    // Put a node out of place without pinning it, so A has work to do.
    await app.evaluate(() => {
      window.__apme.network.moveNode("c1", 300, 900);
      window.__apme.network.storePositions();
      window.__apme.markSaved();
      window.__apme.flushAutosave();
    });
    await app.keyboard.press("a");
    // The draft is written after the animation: it matches the final map.
    await expect.poll(() => draft(app), { timeout: 3000 }).not.toBeNull();
    expect((await draft(app)).mermaid).toBe(await exported(app));
  });
});

test.describe("Saving removes older drafts of the same file (#84)", () => {
  async function save(page, name) {
    onDialog(page, (d) => (d.type() === "prompt" ? d.accept(name) : d.accept()));
    await Promise.all([page.waitForEvent("download"), page.locator("#btn-save").click()]);
    await page.waitForTimeout(500); // the open-tabs check before the cleanup
  }

  test("an older draft isn't offered again after Restore and Save", async ({ app }) => {
    await makeDirtyDraft(app, "OLDER");
    await reload(app);                         // leave the OLDER banner alone
    await makeDirtyDraft(app, "NEWER");
    await reload(app);
    const banner = app.locator("#recovery-banner");
    await banner.locator("button.rb-primary").click();
    expect(await app.evaluate(() => window.__apme.nodes.get("a").label)).toBe("NEWER");
    await save(app, "draft.md");
    expect(await drafts(app)).toEqual([]);
    await reload(app);
    await app.waitForTimeout(500);
    await expect(banner).toHaveCount(0);
  });

  test("the offer of a same-file draft goes with it", async ({ app }) => {
    await makeDirtyDraft(app, "CRASHED");
    await reload(app);
    const banner = app.locator("#recovery-banner");
    await expect(banner).toBeVisible();
    await makeDirtyDraft(app, "LATER");       // the same file, edited again
    await save(app, "draft.md");
    await expect(banner).toHaveCount(0);
    expect(await drafts(app)).toEqual([]);
  });

  test("drafts of other files and of open tabs are kept", async ({ app, context }) => {
    // A closed tab's draft of another file.
    await loadMermaid(app, GRAPH, "other.md");
    await app.evaluate(() => { window.__apme.nodes.update({ id: "a", label: "OTHER" }); window.__apme.flushAutosave(); });
    await reload(app);
    // An open tab's unsaved draft of the same file.
    const b = await newTab(context);
    await makeDirtyDraft(b, "OPEN-TAB");
    // A new map (default name) left by a closed tab.
    await app.evaluate(() => {
      localStorage.setItem("apme:autosave:v1:gone", JSON.stringify({ v: 1, mermaid: 'flowchart RL\n  m(("Master"))\n  a["UNNAMED"]\n  m --- a\n', filename: "attack-path.md", savedAt: Date.now() - 1000 }));
    });

    await makeDirtyDraft(app, "SAVED");
    await save(app, "draft.md");
    const left = (await drafts(app)).map((d) => d.mermaid);
    expect(left.some((m) => m.includes("OTHER")), "another file's draft").toBe(true);
    expect(left.some((m) => m.includes("OPEN-TAB")), "an open tab's draft").toBe(true);
    expect(left.some((m) => m.includes("UNNAMED")), "a default-named draft").toBe(true);
    expect(left.some((m) => m.includes("SAVED")), "this tab's own draft").toBe(false);
    await b.close();
  });
});

test.describe("a save only removes drafts of tabs that closed (#95)", () => {
  const labels = (page) => page.evaluate((k) => Object.keys(localStorage)
    .filter((key) => key.startsWith(k + ":"))
    .map((key) => JSON.parse(localStorage.getItem(key)))
    .map((d) => d.mermaid.match(/a\["([^"]*)"\]/)[1] + (d.closed ? " (closed)" : "")), AUTOSAVE_KEY);
  async function saveIn(page, name) {
    await page.evaluate((n) => { window.prompt = () => n; }, name);
    await Promise.all([page.waitForEvent("download"), page.locator("#btn-save").click()]);
    await page.waitForTimeout(500); // the open-tabs check before the cleanup
  }

  test("a tab that stops answering (frozen) keeps its draft", async ({ app, context }) => {
    await makeDirtyDraft(app, "FROZEN");
    // What a frozen tab looks like to the others: it never answers the ping.
    await app.evaluate(() => { BroadcastChannel.prototype.postMessage = function () {}; });
    const b = await newTab(context);
    await makeDirtyDraft(b, "B-SAVED");
    await saveIn(b, "draft.md");
    expect(await labels(b)).toEqual(["FROZEN"]);
    await b.close();
  });

  test("a tab that unloads marks its draft, and a save then removes it", async ({ app, context }) => {
    const a = await newTab(context);
    await makeDirtyDraft(a, "CLOSED");
    // A reload unloads the page as closing it does (pagehide, not persisted);
    // the test browsers don't all run unload events on page.close().
    await reload(a);
    await expect.poll(() => labels(app)).toEqual(["CLOSED (closed)"]);
    await a.close();
    await makeDirtyDraft(app, "SAVED");
    await saveIn(app, "draft.md");
    expect(await labels(app)).toEqual([]);
  });

  test("a crashed tab's draft (never marked) survives the save and is offered", async ({ app }) => {
    await app.evaluate(() => {
      localStorage.setItem("apme:autosave:v1:crashed", JSON.stringify({ v: 1, mermaid: 'flowchart RL\n  m(("Master"))\n  a["CRASHED"]\n  m --- a\n', filename: "draft.md", savedAt: Date.now() - 1000 }));
    });
    await makeDirtyDraft(app, "SAVED");
    await saveIn(app, "draft.md");
    expect(await labels(app)).toEqual(["CRASHED"]);
    await reload(app);
    await app.locator("#recovery-banner button.rb-primary").click();
    expect(await app.evaluate(() => window.__apme.nodes.get("a").label)).toBe("CRASHED");
  });
});

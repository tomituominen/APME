// Save and Open through the real UI. The test page is not a secure context,
// so these exercise the fallback paths (filename prompt + download, hidden
// file input), which is also what Firefox, Safari and file:// users get.
const fs = require("fs");
const { test, expect, loadMermaid, onDialog, readRepoFile } = require("../helpers/app");

const SAMPLE = readRepoFile("sample-graph.md");

test("Save downloads the exported Mermaid file", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  onDialog(app, (d) => (d.type() === "prompt" ? d.accept("my-map.md") : d.dismiss()));

  const [download] = await Promise.all([
    app.waitForEvent("download"),
    app.locator("#btn-save").click(),
  ]);
  expect(download.suggestedFilename()).toBe("my-map.md");
  const saved = fs.readFileSync(await download.path(), "utf8");
  expect(saved).toBe(await app.evaluate(() => window.__apme.exportMermaid()));
  expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(false);
});

test("Open loads the file chosen in the file picker", async ({ app }) => {
  await app.locator("#file-input").setInputFiles({
    name: "sample-graph.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(SAMPLE),
  });
  await expect.poll(() => app.evaluate(() => window.__apme.nodes.length)).toBe(6);
  await expect(app.locator("#status")).toContainText("Loaded sample-graph.md");
});

test("Open asks before discarding unsaved changes (#10)", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "sample-graph.md");
  await app.evaluate(() => window.__apme.nodes.update({ id: "n5", label: "UNSAVED" }));

  const asked = [];
  onDialog(app, (d) => { asked.push(d.message()); return d.dismiss(); });
  let picked = false;
  app.on("filechooser", () => { picked = true; });
  await app.locator("#btn-open").click();
  await app.waitForTimeout(200);
  expect(asked).toEqual(["Discard your unsaved changes and open another file?"]);
  expect(picked, "no file picker after Cancel").toBe(false);
  expect(await app.evaluate(() => window.__apme.nodes.get("n5").label)).toBe("UNSAVED");

  onDialog(app, (d) => d.accept());
  await Promise.all([app.waitForEvent("filechooser"), app.locator("#btn-open").click()]);
});

test("opening a file that isn't a map leaves Save's target alone (#67)", async ({ app }) => {
  // Stand in for the File System Access API: each picker hands out a fake
  // handle and every write is recorded.
  await app.evaluate((sample) => {
    window.__writes = [];
    const handle = (name, text) => ({
      name,
      getFile: async () => new File([text], name),
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
      createWritable: async () => ({
        write: async () => { window.__writes.push(name); },
        close: async () => {},
      }),
    });
    window.__next = [handle("map.md", sample)];
    window.showOpenFilePicker = async () => window.__next;
    window.showSaveFilePicker = async () => handle("picked.md", "");
    window.__readme = [handle("README.md", "# Readme\n\nJust prose, no diagram.\n")];
  }, SAMPLE);
  await app.locator("#btn-open").click();
  await expect.poll(() => app.evaluate(() => window.__apme.nodes.length)).toBe(6);

  const alerts = [];
  onDialog(app, (d) => { alerts.push(d.message()); return d.dismiss(); });
  await app.evaluate(() => { window.__next = window.__readme; });
  await app.locator("#btn-open").click();
  await expect.poll(() => alerts).toEqual(["Mermaid file contained no nodes or edges."]);
  expect(await app.evaluate(() => window.__apme.nodes.length), "the map is still there").toBe(6);

  await app.locator("#btn-save").click();
  await expect.poll(() => app.evaluate(() => window.__writes)).toEqual(["map.md"]);
});

test("after New, Save suggests the default name, not the old file's (#74)", async ({ app }) => {
  await loadMermaid(app, SAMPLE, "prod-incident.md");
  const dialogs = [];
  onDialog(app, (d) => {
    dialogs.push([d.type(), d.defaultValue()]);
    return d.type() === "confirm" ? d.accept() : d.dismiss();
  });
  await app.locator("#btn-new").click();
  await app.locator("#network").focus();
  await app.keyboard.press("n");
  await expect(app.locator("#inline-editor")).toBeFocused();
  await app.keyboard.type("Fresh");
  await app.keyboard.press("Enter");
  await app.locator("#btn-save").click();
  await expect.poll(() => dialogs.length).toBe(2);
  expect(dialogs[1]).toEqual(["prompt", "attack-path.md"]);
});

test.describe("Open and Save report real errors instead of falling back (#75)", () => {
  // A fake File System Access API: `opts.read` / `opts.write` make reading
  // or writing the picked file fail; `opts.picker` makes the pickers fail.
  function fakeFS(page, opts) {
    return page.evaluate(([sample, opts]) => {
      // Read at call time, so a handle picked earlier follows later settings.
      window.__fail = opts;
      if (window.__calls) return;
      window.__calls = [];
      const o = new Proxy({}, { get: (_, k) => window.__fail[k] });
      const fail = (name) => { const e = new Error(name + " (test)"); e.name = name; return e; };
      const handle = (name) => ({
        name,
        getFile: async () => { if (o.read) throw fail(o.read); return new File([sample], name); },
        queryPermission: async () => "granted",
        requestPermission: async () => "granted",
        createWritable: async () => {
          window.__calls.push("write " + name);
          if (o.write) throw fail(o.write);
          return { write: async () => {}, close: async () => {} };
        },
      });
      window.showOpenFilePicker = async () => { if (o.picker) throw fail(o.picker); return [handle("map.md")]; };
      window.showSaveFilePicker = async () => { if (o.picker) throw fail(o.picker); return handle("picked.md"); };
    }, [SAMPLE, opts]);
  }

  test("a file that can't be read is reported, with no second chooser", async ({ app }) => {
    await fakeFS(app, { read: "NotFoundError" });
    const alerts = [];
    onDialog(app, (d) => { alerts.push(d.message()); return d.dismiss(); });
    let chooser = false;
    app.on("filechooser", () => { chooser = true; });
    await app.locator("#btn-open").click();
    await expect.poll(() => alerts.length).toBe(1);
    expect(alerts[0]).toContain("Couldn't open map.md");
    await app.waitForTimeout(300);
    expect(chooser).toBe(false);
  });

  async function openThenFailWrites(app) {
    await fakeFS(app, {});
    await app.locator("#btn-open").click();
    await expect.poll(() => app.evaluate(() => window.__apme.nodes.length)).toBe(6);
    await app.evaluate(() => window.__apme.nodes.update({ id: "n5", label: "EDITED" }));
    await fakeFS(app, { write: "NotAllowedError" });
  }

  test("a failed write is reported; declining the copy leaves the map unsaved with its file", async ({ app }) => {
    await openThenFailWrites(app);
    const dialogs = [];
    onDialog(app, (d) => { dialogs.push([d.type(), d.message()]); return d.dismiss(); });

    await app.locator("#btn-save").click();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0][0]).toBe("confirm");
    expect(dialogs[0][1]).toContain("Couldn't save map.md");
    expect(dialogs[0][1]).toContain("Download a copy instead?");
    expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(true);

    // Save again goes to the same file, not to a filename prompt.
    await app.locator("#btn-save").click();
    await expect.poll(() => dialogs.length).toBe(2);
    expect(dialogs.map((d) => d[0])).toEqual(["confirm", "confirm"]);
    expect(await app.evaluate(() => window.__calls)).toEqual(["write map.md", "write map.md"]);
  });

  test("after a failed write, the user can download a copy", async ({ app }) => {
    await openThenFailWrites(app);
    const dialogs = [];
    onDialog(app, (d) => {
      dialogs.push(d.type());
      return d.type() === "prompt" ? d.accept("copy.md") : d.accept();
    });
    const [download] = await Promise.all([
      app.waitForEvent("download"),
      app.locator("#btn-save").click(),
    ]);
    expect(dialogs).toEqual(["confirm", "prompt"]);
    expect(download.suggestedFilename()).toBe("copy.md");
    const saved = fs.readFileSync(await download.path(), "utf8");
    expect(saved).toContain("EDITED");
    expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(false);
  });

  test("a picker that can't be used still falls back", async ({ app }) => {
    await loadMermaid(app, SAMPLE, "map.md");
    await fakeFS(app, { picker: "SecurityError" });
    const dialogs = [];
    onDialog(app, (d) => { dialogs.push(d.type()); return d.dismiss(); });
    await app.locator("#btn-save").click();
    await expect.poll(() => dialogs).toEqual(["prompt"]);

    await app.evaluate(() => window.__apme.markSaved());
    const [chooser] = await Promise.all([
      app.waitForEvent("filechooser"),
      app.locator("#btn-open").click(),
    ]);
    expect(chooser).toBeTruthy();
  });
});

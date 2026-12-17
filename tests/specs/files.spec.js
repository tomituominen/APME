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

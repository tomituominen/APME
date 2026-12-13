// Keyboard, focus and popup behaviour found in the bug sweep (one test per
// GitHub issue unless noted).
const { test, expect, loadMermaid, nodeIdByLabel } = require("../helpers/app");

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
  await app.click("#note-editor button.save");
  expect(await nodeCount(app)).toBe(2);
  await expect(app.locator("#note-editor")).toBeHidden();
});

// Save/load edge cases found in the bug sweep (one test per GitHub issue).
// Each loads a file, saves it, reloads the saved text and checks that
// nothing changed or went missing.
const { test, expect, loadMermaid, onDialog } = require("../helpers/app");

const save = (page) => page.evaluate(() => window.__apme.exportMermaid());

/** Labels, dotted style and bends of every edge, in file order. */
function edgeState(page) {
  return page.evaluate(() => {
    const A = window.__apme;
    return A.edges.get().map((e) => ({
      label: e.label || "",
      dotted: A.edgeIsDotted(e),
      bend: e._bend ? [+e._bend.u.toFixed(2), +e._bend.v.toFixed(2)] : null,
    }));
  });
}

const PARALLEL = [
  "flowchart LR",
  '  a["A"]',
  '  b["B"]',
  '  a ---|"one"| b',
  '  a ---|"two"| b',
  '  a -.-|"three"| b',
].join("\n");

test("parallel edges keep their own bends through save and reload (#1)", async ({ app }) => {
  await loadMermaid(app, PARALLEL);
  // Bend the middle edge only, then all three differently.
  for (const bends of [[null, [0.2, 0.4], null], [[0.1, 0.2], [0.2, 0.4], [0.3, 0.6]]]) {
    await app.evaluate((bs) => {
      const A = window.__apme;
      A.edges.get().forEach((e, i) => A.edges.update({ id: e.id, _bend: bs[i] ? { u: bs[i][0], v: bs[i][1] } : null }));
    }, bends);
    await loadMermaid(app, await save(app));
    expect((await edgeState(app)).map((e) => e.bend)).toEqual(bends);
  }
});

test("dotted style lands on the right parallel edge (#2)", async ({ app }) => {
  await loadMermaid(app, PARALLEL);
  const expected = [["one", false], ["two", false], ["three", true]];
  expect((await edgeState(app)).map((e) => [e.label, e.dotted])).toEqual(expected);
  await loadMermaid(app, await save(app));
  expect((await edgeState(app)).map((e) => [e.label, e.dotted])).toEqual(expected);
});

test("labels ending in a backslash survive save and reload (#3)", async ({ app }) => {
  await loadMermaid(app, 'flowchart LR\n  a(("x"))\n  b["y"]\n  c[("z")]\n  a --- b\n  b --- c');
  await app.evaluate(() => {
    const A = window.__apme;
    A.nodes.update([{ id: "a", label: "C:\\dir\\" }, { id: "b", label: "box\\" }, { id: "c", label: "db \\ \\" }]);
    A.edges.update({ id: A.edges.getIds()[0], label: "p\\" });
  });
  const first = await save(app);
  await loadMermaid(app, first);
  const labels = await app.evaluate(() => ({
    nodes: window.__apme.nodes.get().map((n) => n.label),
    edge: window.__apme.edges.get()[0].label,
  }));
  expect(labels).toEqual({ nodes: ["C:\\dir\\", "box\\", "db \\ \\"], edge: "p\\" });
  expect(await save(app)).toBe(first);
});

test("a noted node keeps trailing spaces in its label (#4)", async ({ app }) => {
  await loadMermaid(app, 'flowchart LR\n  a["x"]\n  b["y"]\n  a --- b');
  await app.evaluate(() => window.__apme.nodes.update([
    { id: "a", label: "trail ", _note: "n1", title: "n1" },
    { id: "b", label: "Step ①", _note: "n2", title: "n2" },
  ]));
  const first = await save(app);
  await loadMermaid(app, first);
  expect(await app.evaluate(() => window.__apme.nodes.get().map((n) => n.label))).toEqual(["trail ", "Step ①"]);
  expect(await save(app)).toBe(first);
});

test("a renamed prototype-name id never merges with an existing id (#5)", async ({ app }) => {
  await loadMermaid(app, [
    "flowchart LR",
    '  constructor["A"]',
    '  constructor_apme["B"]',
    '  constructor_apme2["C"]',
    "  constructor --- constructor_apme",
    "  constructor_apme --- constructor_apme2",
  ].join("\n"));
  const g = await app.evaluate(() => ({
    labels: window.__apme.nodes.get().map((n) => n.label).sort(),
    loops: window.__apme.edges.get().filter((e) => e.from === e.to).length,
    edges: window.__apme.edges.length,
  }));
  expect(g).toEqual({ labels: ["A", "B", "C"], loops: 0, edges: 2 });
});

test("ids starting with an underscore are imported (#6)", async ({ app }) => {
  await loadMermaid(app, 'flowchart LR\n  x["A"]\n  _y["B"]\n  __proto__["C"]\n  x --- _y\n  _y --- __proto__');
  const first = await save(app);
  for (const text of [null, first]) {
    if (text) await loadMermaid(app, text);
    const g = await app.evaluate(() => ({
      labels: window.__apme.nodes.get().map((n) => n.label).sort(),
      edges: window.__apme.edges.length,
      prototypeIntact: Object.getPrototypeOf({}) === Object.prototype && !("C" in {}),
    }));
    expect(g).toEqual({ labels: ["A", "B", "C"], edges: 2, prototypeIntact: true });
  }
});

test("the curve comes from the file being opened, never the previous one (#7)", async ({ app }) => {
  const curve = () => app.evaluate(() => document.getElementById("curve-select").value);
  const withCurve = '%%{init: {"flowchart": {"curve": "linear"}}}%%\nflowchart RL\n  a["A"]\n  b["B"]\n  a --- b';
  await loadMermaid(app, withCurve);
  expect(await curve()).toBe("linear");

  // A plain file (no init line) gets the default.
  await loadMermaid(app, 'flowchart RL\n  a["A"]\n  b["B"]\n  a --- b');
  expect(await curve()).toBe("bumpX");
  expect(await save(app)).toContain('"curve": "bumpX"');

  // A rejected file (no nodes) changes nothing and leaves the map clean.
  onDialog(app, (d) => d.accept());
  await app.evaluate((t) => window.__apme.loadMermaid(t, "empty.md"),
    '%%{init: {"flowchart": {"curve": "step"}}}%%\nflowchart RL\n');
  expect(await curve()).toBe("bumpX");
  expect(await app.evaluate(() => window.__apme.hasUnsavedChanges())).toBe(false);
});

test("a plain file's flowchart LR header is honoured (#24)", async ({ app }) => {
  const dir = async () => (/^flowchart (\w+)$/m.exec(await save(app)) || [])[1];
  const body = '\n  a(("Root"))\n  b["B"]\n  a --- b';
  await loadMermaid(app, "flowchart LR" + body);
  expect(await dir()).toBe("LR");
  // Root on the left in LR.
  const lr = await app.evaluate(() => window.__apme.network.getPositions(["a", "b"]));
  expect(lr.a.x).toBeLessThan(lr.b.x);

  for (const [header, expected] of [["graph RL", "RL"], ["graph TD", "RL"], ["flowchart BT", "RL"]]) {
    await loadMermaid(app, header + body);
    expect(await dir(), header).toBe(expected);
  }
  // APM-DATA's direction wins over the header.
  await loadMermaid(app, 'flowchart RL\n%% APM-DATA: {"v":1,"dir":"LR"}' + body);
  expect(await dir()).toBe("LR");
});

test.describe("common plain-Mermaid edge forms are imported (#8)", () => {
  const edgesOf = (app) => app.evaluate(() => window.__apme.edges.get()
    .map((e) => `${e.from}>${e.to}${e.label ? ":" + e.label : ""}${window.__apme.edgeIsDotted(e) ? " dotted" : ""}`));
  const cases = [
    ["no spaces", "A-->B\nB---C\nC-.->D", ["A>B", "B>C", "C>D dotted"]],
    ["thick and two-way", "A ==> B\nB <--> C\nC === D", ["A>B", "B>C", "C>D"]],
    ["chains", "A --> B --> C", ["A>B", "B>C"]],
    ["groups", "A & B --> C", ["A>C", "B>C"]],
    ["text labels", "A -- uses --> B\nB -. maybe .-> C\nC -->|pipe| D", ["A>B:uses", "B>C:maybe dotted", "C>D:pipe"]],
    ["semicolons", "A-->B; B-->C;", ["A>B", "B>C"]],
    ["inline nodes", 'A[Start] --> B(("Goal"))\nB --> C{Choice}', ["A>B", "B>C"]],
  ];
  for (const [name, body, expected] of cases) {
    test(name, async ({ app }) => {
      await loadMermaid(app, "flowchart LR\n" + body);
      expect(await edgesOf(app)).toEqual(expected);
      const first = await save(app);
      await loadMermaid(app, first);
      expect(await save(app), "stable after a save").toBe(first);
    });
  }

  test("inline node shapes and labels are kept", async ({ app }) => {
    await loadMermaid(app, 'flowchart LR\nA[Start] --> B(("Goal"))\nB --> C[("Store")]');
    const nodes = await app.evaluate(() => window.__apme.nodes.get().map((n) => [n.id, n.label]));
    expect(nodes).toEqual([["A", "Start"], ["B", "Goal"], ["C", "Store"]]);
  });

  test("lines it can't read are reported, not silently dropped", async ({ app }) => {
    await loadMermaid(app, "flowchart LR\n  A --> B\n  A --x?? B\n  linkStyle 0 stroke:#f00\n  subgraph S\n  end", "odd.md");
    await expect(app.locator("#status")).toContainText("skipped 1 line it couldn't read");
  });
});

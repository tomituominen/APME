// Save/load edge cases found in the bug sweep (one test per GitHub issue).
// Each loads a file, saves it, reloads the saved text and checks that
// nothing changed or went missing.
const { test, expect, loadMermaid, onDialog, readRepoFile } = require("../helpers/app");

const save = (page) => page.evaluate(() => window.__apme.exportMermaid());
// The status line is a flash that clears itself, so read it once instead of
// waiting for a "doesn't contain" check, which would pass once it is gone (#79).
const statusText = (page) => page.locator("#status").textContent();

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

test.describe("';' splits statements only outside label text (#28)", () => {
  const graph = (app) => app.evaluate(() => ({
    nodes: window.__apme.nodes.get().map((n) => n.id + "=" + n.label).sort(),
    edges: window.__apme.edges.get().map((e) => e.from + ">" + e.to + (e.label ? ":" + e.label : "")).sort(),
  }));

  test("inside brackets, parentheses, braces and |edge text|", async ({ app }) => {
    await loadMermaid(app, ["flowchart RL", "  C[a; b]", "  C --> D", "  E((c; d)) --> F{e; f}", "  G -->|x; y| H"].join("\n"), "semi.md");
    expect(await graph(app)).toEqual({
      nodes: ["C=a; b", "D=D", "E=c; d", "F=e; f", "G=G", "H=H"],
      edges: ["C>D", "E>F", "G>H:x; y"],
    });
    expect(await statusText(app)).not.toContain("skipped");
  });

  test("still splits between quoted statements", async ({ app }) => {
    await loadMermaid(app, ['flowchart RL', '  a["p; q"]; b["r"];', "  a --> b;"].join("\n"), "q.md");
    expect(await graph(app)).toEqual({ nodes: ["a=p; q", "b=r"], edges: ["a>b"] });
  });
});

test("ids that start with an ignored keyword still load (#8)", async ({ app }) => {
  await loadMermaid(app, ["flowchart RL", '  end-user["End user"] --> endpoint', '  class1["C1"]', "  subgraph1 --> direction_x", "  class1 --> click_a"].join("\n"), "kw.md");
  const ids = await app.evaluate(() => window.__apme.nodes.getIds().sort());
  expect(ids).toEqual(["class1", "click_a", "direction_x", "end-user", "endpoint", "subgraph1"]);
  expect(await app.evaluate(() => window.__apme.edges.length)).toBe(3);
  expect(await statusText(app)).not.toContain("skipped");
});

test("the sample map and a full export load with no skipped lines (#8)", async ({ app }) => {
  await loadMermaid(app, readRepoFile("sample-graph.md"), "sample-graph.md");
  expect(await statusText(app)).not.toContain("skipped");
  await loadMermaid(app, ['flowchart LR', '  m(("Root"))', '  a["A"]', '  b[("Store")]', "  m --- a", "  a -.- b", "  style a fill:#b35c00"].join("\n"));
  await app.evaluate(() => {
    const A = window.__apme;
    A.nodes.update({ id: "a", _note: "note one", title: "note one" });
    const e = A.edges.get().find((x) => x.from === "a");
    A.edges.update({ id: e.id, _bend: { u: 0.5, v: 0.2 } });
  });
  await app.locator("#curve-select").selectOption("linear");
  await loadMermaid(app, await save(app), "full.md");
  expect(await statusText(app)).not.toContain("skipped");
});

test.describe("edge bends are limited to 5 edge lengths (#29)", () => {
  const FILE = (bends) => [
    "flowchart RL",
    `%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":{"m":[0,0],"a":[-500,0],"b":[-1000,0]},"bends":${JSON.stringify(bends)}}`,
    '  m(("Root"))', '  a["A"]', '  b["B"]', "  m --- a", "  a --- b",
  ].join("\n");
  const bends = (app) => app.evaluate(() => Object.fromEntries(window.__apme.edges.get()
    .map((e) => [e.from + "|" + e.to, e._bend ? [e._bend.u, e._bend.v] : null])));

  test("extreme values in a file are capped", async ({ app }) => {
    await loadMermaid(app, FILE({ "m|a": [0.5, 1e6], "a|b": [-1e300, -7] }), "wild.md");
    expect(await bends(app)).toEqual({ "m|a": [0.5, 5], "a|b": [-5, -5] });
    const b = await app.evaluate(() => window.__apme.exportBounds({ aura: false }));
    // nodes span 1000 units; a capped bend can add at most 2.5 edge lengths
    expect(b.w).toBeLessThan(5000);
    expect(b.h).toBeLessThan(5000);
  });

  test("bends within the limit load and save unchanged", async ({ app }) => {
    const file = FILE({ "m|a": [0.25, -0.5], "a|b": [-5, 5] });
    await loadMermaid(app, file, "ok.md");
    expect(await bends(app)).toEqual({ "m|a": [0.25, -0.5], "a|b": [-5, 5] });
    const md = await save(app);
    await loadMermaid(app, md, "ok.md");
    expect(await save(app)).toBe(md);
  });

  test("dragging a line far away stops at the limit", async ({ app }) => {
    await loadMermaid(app, FILE({}), "drag.md");
    await app.waitForTimeout(100);
    // Zoom far out so the screen edge is many edge lengths from the line.
    await app.evaluate(() => window.__apme.network.moveTo({ position: { x: -250, y: 0 }, scale: 0.05, animation: false }));
    await app.waitForTimeout(100);
    const mid = await app.evaluate(() => {
      const n = window.__apme.network;
      const d = n.canvasToDOM({ x: -250, y: 0 });
      const r = document.getElementById("network").getBoundingClientRect();
      return { x: r.left + d.x, y: r.top + d.y, bottom: r.bottom };
    });
    await app.mouse.move(mid.x, mid.y);
    await app.mouse.down();
    await app.mouse.move(mid.x, mid.y + 40, { steps: 4 });
    await app.mouse.move(mid.x, mid.bottom - 5, { steps: 8 });
    await app.mouse.up();
    const [u, v] = (await bends(app))["m|a"];
    expect(Math.abs(u)).toBeLessThanOrEqual(5);
    expect(Math.abs(v)).toBe(5);
  });
});

test.describe("node positions are limited to ±100,000 (#32)", () => {
  const FILE = (pos) => [
    "flowchart RL",
    `%% APM-DATA: {"v":1,"dir":"RL","master":"m","pos":${JSON.stringify(pos).replace(/"(-?[0-9.e+]+)"/g, "$1")}}`,
    '  m(("Root"))', '  a["A"]', '  b["B"]', "  m --- a", "  a --- b",
  ].join("\n");
  const positions = (app) => app.evaluate(() => {
    const p = window.__apme.network.getPositions();
    return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [v.x, v.y]]));
  });

  test("extreme values in a file are capped, and the map still fits and exports", async ({ app }) => {
    await loadMermaid(app, FILE({ m: [0, 0], a: ["-1e300", 7], b: ["1e12", "-1e12"] }), "far.md");
    expect(await positions(app)).toEqual({ m: [0, 0], a: [-100000, 7], b: [100000, -100000] });
    await app.waitForTimeout(100);
    expect(await app.evaluate(() => window.__apme.network.getScale())).toBeGreaterThan(0.001);
    await app.evaluate(() => window.__apme.renderExportImage("dark"));   // threw before the fix
  });

  test("positions within the limit load and save unchanged", async ({ app }) => {
    await loadMermaid(app, FILE({ m: [0, 0], a: [-100000, 100000], b: [99999, -5] }), "ok.md");
    expect(await positions(app)).toEqual({ m: [0, 0], a: [-100000, 100000], b: [99999, -5] });
    const md = await save(app);
    await loadMermaid(app, md, "ok.md");
    expect(await save(app)).toBe(md);
  });

  test("a node dragged beyond the limit is pulled back to it", async ({ app }) => {
    await loadMermaid(app, FILE({ m: [0, 0], a: [-500, 0], b: [-1000, 0] }), "drag.md");
    // A real drag that far needs extreme zoom-out, where the node is under a
    // pixel wide; move it as vis-network would, then end the drag.
    await app.evaluate(() => {
      const n = window.__apme.network;
      n.moveNode("b", -5e6, 2e5);
      n.emit("dragEnd", { nodes: ["b"], edges: [] });
    });
    expect((await positions(app)).b).toEqual([-100000, 100000]);
    expect(await app.evaluate(() => { const b = window.__apme.nodes.get("b"); return [b.x, b.y, !!b._pinned]; })).toEqual([-100000, 100000, true]);
  });
});

test.describe("noted labels at the length limit survive save and reload (#78)", () => {
  // Export appends " ①" (or " (21)" past 20 notes), which pushed labels
  // near the 1,000-character cap over it on reload.
  for (const [len, notes] of [[1000, 1], [999, 1], [996, 21], [1000, 21]]) {
    test(`${len} characters, ${notes} note${notes > 1 ? "s" : ""}`, async ({ app }) => {
      const lines = ["flowchart RL", '  m(("M"))'];
      const noteMap = {};
      for (let i = 1; i <= notes; i++) {
        lines.push(`  n${i}["N${i}"]`, `  m --- n${i}`);
        noteMap[`n${i}`] = `note ${i}`;
      }
      lines.splice(1, 0, `%% APM-DATA: ${JSON.stringify({ v: 1, dir: "RL", master: "m", pos: {}, bends: {}, notes: noteMap })}`);
      await loadMermaid(app, lines.join("\n"));
      // The last noted node gets the longest marker; give it the long label.
      const long = "x".repeat(len - 3) + "end";
      await app.evaluate(([id, l]) => window.__apme.nodes.update({ id, label: l }), [`n${notes}`, long]);
      await loadMermaid(app, await save(app));
      const got = await app.evaluate((id) => window.__apme.nodes.get(id), `n${notes}`);
      expect(got.label.length).toBe(len);
      expect(got.label).toBe(long);
      expect(got._note).toBe(`note ${notes}`);
      // Read once: the status flash clears itself, so a waiting
      // not-contains check would pass once it is gone.
      expect(await app.locator("#status").textContent()).not.toContain("truncated");
    });
  }

  test("an unnoted label is still capped at 1,000 characters", async ({ app }) => {
    await loadMermaid(app, `flowchart RL\n  m(("M"))\n  a["${"y".repeat(1005)}"]\n  m --- a\n`);
    expect(await app.evaluate(() => window.__apme.nodes.get("a").label.length)).toBe(1000);
    await expect(app.locator("#status")).toContainText("1 over-long label truncated");
  });
});

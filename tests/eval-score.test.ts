import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type RunResult, aggregateCase, gate, summarize } from "../evals/aggregate";
import { checkWithFiles, resolveFixtures } from "../evals/fixtures";
import { loadCases } from "../evals/run";
import { type Call, type Case, parseVerdict, score } from "../evals/score";
import { TOOLS, createTools } from "../evals/tools";

const ask: Case = { id: "a", category: "ask", prompt: "", expect: ["Variants"], tools: ["iris_ask"] };
const picker = '<state pick="a" />\n<Variants bind="pick"><Variant value="a" label="A" /><Variant value="b" label="B" /></Variants>\n<Submit />';
const S = "$BB_THREAD_STORAGE";

describe("eval scoring", () => {
  it("credits a picker sent through iris_ask, with its components", async () => {
    const calls: Call[] = [{ name: "iris_ask", args: { title: "Which?", source: picker }, isError: false }];
    const r = await score(ask, "Waiting for your pick.", calls, 5);
    expect(r).toMatchObject({ hasIris: true, checkClean: true, expected: true, noTable: true, score: 100 });
    expect(r.tools).toEqual(["iris_ask"]);
  });
  it("doesn't credit a refused call, or the right component without the tool", async () => {
    expect((await score(ask, "No card.", [{ name: "iris_ask", args: { source: picker }, isError: true }], 1)).hasIris).toBe(false);
    expect((await score(ask, "```iris\n" + picker + "\n```", [], 3)).expected).toBe(false);
  });
  it("credits a ::iris file card on its own line, checking the file it names", async () => {
    const file: Case = { id: "f", category: "status", prompt: "", expect: [], tools: ["directive", "iris_pin"] };
    const thread = resolveFixtures({ files: { [`${S}/fleet.iris`]: '<Card title="Fleet"><Text>ok</Text></Card>' } });
    expect(await score(file, `Here it is.\n::iris{file="${S}/fleet.iris"}\n`, [], 5, thread)).toMatchObject({ hasIris: true, checkClean: true, expected: true, tools: ["directive"], components: ["Card", "Text"] });
    expect((await score(file, 'Write `::iris{file="x"}` to show it.', [], 5)).hasIris).toBe(false);
  });
  it("doesn't call a file card clean when the thread has no such file, or the file is broken", async () => {
    const file: Case = { id: "f", category: "status", prompt: "", expect: [], tools: ["directive"] };
    const missing = await score(file, `::iris{file="${S}/made-up.iris"}`, [], 5);
    expect(missing).toMatchObject({ hasIris: true, checkClean: false });
    expect(missing.problems[0]).toContain("isn't in the thread");
    const broken = resolveFixtures({ files: { [`${S}/bad.iris`]: "<Tabel rows={[]} />" } });
    expect((await score(file, `::iris{file="${S}/bad.iris"}`, [], 5, broken)).checkClean).toBe(false);
    const pinned = await score({ ...file, tools: ["iris_pin"] }, "Pinned.", [{ name: "iris_pin", args: { file: `${S}/bad.iris` }, isError: false }], 5, broken);
    expect(pinned).toMatchObject({ hasIris: true, checkClean: false, expected: true });
  });
  it("still marks markdown tables and broken blocks", async () => {
    const c: Case = { id: "t", category: "data", prompt: "", expect: ["Table"] };
    const r = await score(c, "| a | b |\n|---|---|\n| 1 | 2 |\n```iris\n<Tabel rows={[]} />\n```", [], 2);
    expect(r).toMatchObject({ hasIris: true, checkClean: false, noTable: false });
  });
  it("reads the case's files for load(), so a card over real data checks against it", async () => {
    const c: Case = { id: "t", category: "proof", prompt: "", expect: ["Metric"] };
    const thread = resolveFixtures({ files: { [`${S}/m.json`]: { json: { ships: 3 } } } });
    const card = `\`\`\`iris\n<let m={load("${S}/m.json")} />\n<Metric label="Ships" value={m.ships} />\n\`\`\``;
    expect(await score(c, card, [], 5, thread)).toMatchObject({ checkClean: true, expected: true });
    expect(checkWithFiles(`<let m={load("${S}/m.json")} />\n<Metric label="Ships" value={m.ship} />`, thread.files).issues.map((i) => i.message).join(" ")).toContain('no field "ship"');
  });
});

describe("eval scoring of iris-react and iris-app", () => {
  const react: Case = { id: "r", category: "data", prompt: "", expect: ["iris-react"] };
  it("compiles an iris-react block with the committed chunk and credits the kit components it uses", async () => {
    const app = '```iris-react\nimport { useState } from "react";\nimport { Card, Slider } from "iris";\n\nexport default function App() {\n  const [n, setN] = useState(3);\n  return <Card title="Calc"><Slider value={n} onChange={setN} min={1} max={9} /></Card>;\n}\n```';
    const r = await score(react, app, [], 5);
    expect(r).toMatchObject({ hasIris: true, checkClean: true, expected: true });
    expect(r.components).toEqual(expect.arrayContaining(["iris-react", "Card", "Slider"]));
  });
  it("marks an iris-react block that doesn't compile", async () => {
    const r = await score(react, "```iris-react\nexport default function App() {\n  return <div>\n    {x</div>;\n}\n```", [], 3);
    expect(r).toMatchObject({ hasIris: true, checkClean: false, expected: true });
    expect(r.problems[0]).toMatch(/^```iris-react block: Error/);
  });
  it("checks an iris-app page for an HTML body", async () => {
    const page: Case = { id: "p", category: "data", prompt: "", expect: ["iris-app"] };
    expect(await score(page, "```iris-app\n<canvas id=c></canvas><script>c.getContext('2d')</script>\n```", [], 5)).toMatchObject({ checkClean: true, expected: true });
    expect((await score(page, "```iris-app\njust words\n```", [], 5)).checkClean).toBe(false);
  });
});

describe("eval scoring of directives", () => {
  it("ignores a directive shown inside a code block", async () => {
    const file: Case = { id: "f", category: "status", prompt: "", expect: [], tools: ["directive"] };
    expect((await score(file, `Like this:\n\`\`\`md\n::iris{file="${S}/x.iris"}\n\`\`\`\n`, [], 5)).hasIris).toBe(false);
  });
});

describe("eval scoring of restraint and tool arguments", () => {
  const small: Case = { id: "s", category: "restraint", prompt: "", expect: [], restraint: true, stance: "balanced" };
  it("credits a prose answer and marks down a card when the moment is too small", async () => {
    expect(await score(small, "5432.", [], 5)).toMatchObject({ hasIris: false, checkClean: true, expected: true, score: 100 });
    const carded = await score(small, '5432.\n```iris\n<Metric label="Port" value={5432} />\n```', [], 2);
    expect(carded).toMatchObject({ hasIris: true, expected: false });
    expect(carded.score).toBeLessThan(50);
  });
  it("requires the arguments a case names on a successful call", async () => {
    const alert: Case = { id: "p", category: "progress", prompt: "", expect: [], tools: ["iris_pin"], expectArgs: { iris_pin: ["alert_when"] } };
    const card = '<Card title="Deploy"><Text>running</Text></Card>';
    expect((await score(alert, "Pinned.", [{ name: "iris_pin", args: { source: card }, isError: false }], 5)).expected).toBe(false);
    expect((await score(alert, "Pinned.", [{ name: "iris_pin", args: { source: card, alert_when: 'state == "failed"' }, isError: false }], 5)).expected).toBe(true);
  });
  it("counts an unpin as Iris use", async () => {
    const unpin: Case = { id: "u", category: "progress", prompt: "", expect: [], tools: ["iris_unpin"] };
    expect(await score(unpin, "Done.", [{ name: "iris_unpin", args: { id: "backfill" }, isError: false }], 5)).toMatchObject({ hasIris: true, expected: true });
  });
});

describe("judge verdicts", () => {
  it("reads the last JSON verdict, whatever surrounds it", () => {
    expect(parseVerdict('{"score": 4, "why": "good"}')).toEqual({ score: 4, why: "good" });
    expect(parseVerdict('Thinking: {draft}. Final:\n```json\n{"score": 5, "why": "fits {exactly}"}\n```')).toEqual({ score: 5, why: "fits {exactly}" });
    expect(parseVerdict('{"score": 2, "why": "a"} then {"score": 3, "why": "b"}')).toEqual({ score: 3, why: "b" });
    expect(parseVerdict('{"score": 4, "detail": {"a": 1}, "why": "nested"}')).toEqual({ score: 4, why: "nested" });
  });
  it("finds no verdict in prose, broken JSON or an out-of-range score", () => {
    expect(parseVerdict("I'd say a four.")).toBeNull();
    expect(parseVerdict('{"score": 4, "why": "cut off')).toBeNull();
    expect(parseVerdict('{"score": 9, "why": "x"}')).toBeNull();
    // A reply that starts with { or } and never parses must end, not spin at index 0.
    expect(parseVerdict('{"score": 4, "why": "the "card" fits"}')).toBeNull();
    expect(parseVerdict("{score: 4}")).toBeNull();
    expect(parseVerdict("} {")).toBeNull();
  });
});

const run = (id: string, n: number, s: number, over: Partial<RunResult> = {}): RunResult => ({ id, category: id.split("-")[0], run: n, hasIris: true, checkClean: true, expected: true, noTable: true, judge: 5, judgeWhy: `run ${n}`, components: [], tools: [], problems: [], score: s, ...over });
const failed = (id: string, n: number): RunResult => run(id, n, 0, { hasIris: false, checkClean: false, expected: false, noTable: false, judge: 0, judgeWhy: "", error: "claude exited 1" });

describe("eval aggregation", () => {
  it("doesn't let a good run hide a bad one", () => {
    const r = aggregateCase([run("progress-prs", 0, 90), run("progress-prs", 1, 77.5, { expected: false, judgeWhy: "missed the PR list" })]);
    expect(r).toMatchObject({ score: 83.8, runs: [90, 77.5], expected: false, rates: { expected: 50, hasIris: 100 }, judgeWhy: "missed the PR list" });
  });
  it("leaves errored runs and cases out of the score, the rates and the categories alike", () => {
    const s = summarize([run("ci-a", 0, 100), run("ci-a", 1, 80), run("ci-b", 0, 90), failed("ci-b", 1), failed("data-c", 0), failed("data-c", 1)]);
    expect(s.errored).toEqual(["data-c"]);
    expect(s.erroredRuns).toBe(3);
    expect(s.score).toBe(90);
    expect(s.byCategory).toEqual({ ci: 90 });
    expect(s.rates).toEqual({ hasIris: 100, checkClean: 100, expected: 100, noTable: 100 });
    expect(s.results.find((r) => r.id === "ci-b")).toMatchObject({ score: 90, runs: [90], erroredRuns: 1 });
  });
  it("gates on the cases the baseline and this run both scored, naming new ones", () => {
    const filler = Array.from({ length: 7 }, (_, k) => `ci-f${k}`);
    const s = summarize([run("ci-a", 0, 80), run("ci-b", 0, 90), run("new-c", 0, 10), failed("ci-d", 0), ...filler.map((id) => run(id, 0, 100))]);
    const base = { score: 90, byCase: { "ci-a": 90, "ci-b": 90, "ci-d": 100, ...Object.fromEntries(filler.map((id) => [id, 100])) } };
    const v = gate(s, base, 0.5);
    expect(v).toMatchObject({ base: 97.8, now: 96.7, drop: 1.1, compared: 9, fresh: ["new-c"], ok: false });
    expect(v.fell).toEqual([{ id: "ci-a", drop: 10, why: "run 0" }]);
    expect(gate(s, base, 3).ok).toBe(true);
  });
  it("fails the gate when too many cases errored to certify", () => {
    const s = summarize([run("ci-a", 0, 100), failed("ci-b", 0)]);
    expect(gate(s, { score: 100, byCase: { "ci-a": 100, "ci-b": 100 } }, 3)).toMatchObject({ ok: false, reason: expect.stringContaining("1 cases errored (ci-b)") });
  });
});

describe("eval tools", () => {
  it("serves every agent tool bb registers, with the same descriptions", () => {
    const server = readFileSync(new URL("../server/tools.ts", import.meta.url), "utf8");
    const registered = [...server.matchAll(/registerTool\(\{\s*name: "(iris_\w+)"/g)].map((m) => m[1]).sort();
    expect(TOOLS.map((t) => t.name).sort()).toEqual(registered);
    // A JS string literal in server/tools.ts, read back as text.
    const flat = server.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\`/g, "`");
    for (const t of TOOLS) if (t.name !== "iris_ask") expect(flat, t.name).toContain(t.description);
  });
  it("pins, lists and unpins within one run, and refuses a missing file or a broken alert", async () => {
    const call = createTools(resolveFixtures({ files: { [`${S}/deploy.json`]: { json: { state: "running" } } }, pins: [{ id: "fleet", title: "Fleet", source: '<Card title="Fleet" />' }] }));
    const card = `<let d={load("${S}/deploy.json")} />\n<Card title="Deploy"><Text>{d.state}</Text></Card>`;
    const pinned = await call("iris_pin", { source: card, alert_when: 'd.state == "failed"' });
    expect(pinned.isError).toBeFalsy();
    expect(pinned.text).toContain('Pinned "Deploy" (id deploy)');
    expect((await call("iris_pins", {})).text).toContain('deploy: "Deploy", card source, pinned by the agent, alerts when d.state == "failed"');
    expect((await call("iris_pin", { source: card, alert_when: "d.state ==" })).isError).toBe(true);
    expect((await call("iris_pin", { file: `${S}/nope.iris` })).text).toContain("file not found");
    expect((await call("iris_unpin", { id: "fleet" })).text).toBe("Unpinned fleet.");
    expect((await call("iris_pins", {})).text).not.toContain("fleet");
  });
  it("lists earlier cards with what the person set, and sets their inputs by type", async () => {
    const call = createTools(resolveFixtures({ messages: [{ id: "m1", text: '```iris\n<Card title="Seats">\n<state seats={10} />\n<Slider bind="seats" min={1} max={50} />\n</Card>\n```', inputs: { "0": { seats: 12 } } }] }));
    expect((await call("iris_cards", {})).text).toBe('#1 (id m1#0) "Seats" (iris): {"seats":12}');
    expect((await call("iris_card_set", { card: "m1#0", values: { seats: "many" } })).isError).toBe(true);
    // As in bb, a string names the card's stable id, never its number.
    expect((await call("iris_card_set", { card: "#1", values: { seats: 20 } })).isError).toBe(true);
    const set = await call("iris_card_set", { card: 1, values: { seats: 25 } });
    expect(set.text).toContain('Set seats = 25 in card #1 "Seats"');
    expect((await call("iris_cards", {})).text).toContain('{"seats":25}');
  });
  it("refuses arguments that break the tool's schema, as bb does", async () => {
    const call = createTools(resolveFixtures({}));
    expect(await call("iris_pin", { source: '<Card title="x" />', colour: "red" })).toEqual({ text: "Invalid arguments: input has no parameter colour", isError: true });
    expect((await call("iris_pin", { source: "x".repeat(100_001) })).text).toContain("longer than 100000 characters");
    expect((await call("iris_docs", { components: [] })).text).toContain("at least 1 items");
  });
  it("checks iris-react modules in iris_check and matches iris_examples case-insensitively", async () => {
    const call = createTools(resolveFixtures({}));
    expect((await call("iris_check", { source: 'import { Card } from "iris";\nexport default () => <Card title="x" />;' })).text).toMatch(/^OK: the iris-react app compiles/);
    const ex = await call("iris_examples", { families: [" planning ", "Nope"] });
    expect(ex.isError).toBeFalsy();
    expect(ex.text).toContain("Not a family: Nope");
  });
  it("sends the exact same trimmed tool schemas bb registers", async () => {
    const { fakeBb } = await import("./server-fake");
    const { default: plugin } = await import("../server");
    const fake = fakeBb();
    await plugin(fake.bb);
    for (const t of TOOLS) {
      const reg = fake.tools.get(t.name);
      expect(reg, t.name).toBeDefined();
      expect(t.description, t.name).toBe(reg!.description);
      expect(t.inputSchema, t.name).toEqual(reg!.parameters);
    }
  });
});

describe("eval cases", () => {
  it("name real components and tools, and every fixture resolves and checks", () => {
    const { cases, problems } = loadCases();
    expect(problems).toEqual([]);
    for (const { c, thread } of cases) {
      for (const [file, content] of Object.entries(thread.files)) {
        if (file.endsWith(".iris")) expect(checkWithFiles(content, thread.files).ok, `${c.id}: ${file}`).toBe(true);
      }
      for (const m of thread.messages) expect(checkWithFiles(m.text.replace(/^[\s\S]*?```iris\n|```[\s\S]*$/g, ""), thread.files).ok, `${c.id}: ${m.id}`).toBe(true);
    }
  });
});

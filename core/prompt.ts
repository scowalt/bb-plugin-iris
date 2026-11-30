import { BB_SOURCES } from "./bb-data";
// Everything agents are told about Iris, generated from the catalog so the
// prompt, the validator and the renderers can never disagree. Kept small on
// purpose, since every session pays for it: the rules, and an index of every
// component with its prop names. Types, meanings and examples load on demand
// through iris_docs and iris_examples. bb caps each instruction section at
// 4,096 characters, so the index is split across those two tools.

import { CATALOG, GROUPS, type ComponentSpec, type PropSpec } from "./catalog";
import { reactGuide } from "./react-kit";
import { RECIPES_FAMILY, recipesText } from "./recipes";

export const SECTION_LIMIT = 4096;

export type Stance = "eager" | "balanced";

export function mainInstructions(stance: Stance): string {
  const when =
    stance === "eager"
      ? "Reach for Iris whenever any part of a reply can be shown instead of told: numbers, comparisons, trends, flows, plans, code results, tests, diffs, logs, timelines, next steps. In doubt, show it."
      : "Use Iris when a part of a reply reads better as UI than as prose: numbers, comparisons, tables, trends, flows, plans, test and build results, diffs. Short answers stay prose.";
  return `# Iris: live UI in your replies
This chat renders \`\`\`iris blocks as live UI in the person's bb theme. ${when} The first sentence gives the verdict (\"is it ready?\" gets yes or no), then only what the card can't show, such as the cause. Never restate in prose the numbers, names, risks or steps the card shows. Put the block in your final message, never mid-turn.

## Syntax: JSX
- Tags are components: <Card title="Tests">...</Card>. Strings in quotes, the rest in braces: value={486} onClick={() => ...}.
- <state seats={10} /> declares values inputs change; <let total={seats * 29} /> derives values. Inputs bind by name: <Slider bind="seats" />.
- Expressions are JavaScript (arrows, ternaries, template strings, JSX inside): {rows.map((r) => <Item title={r.name} />)}. Put spaces around < and >.
- Helpers: fmt(x, "usd"|"percent"|"ms"|"bytes"|"duration"|"compact"|"date"), round(x, d), sum(list, key), avg, median, sortBy(list, key, "desc"), groupBy, countBy, unique, range(n), plural(n, "test").
- Files: load("$BB_THREAD_STORAGE/tests.json") reads JSON, JSONL, CSV or TSV from the workspace or thread storage; {raw: true} gives text, {fallback: x} gives x on failure. load("plugin:<id>/<name>") reads a bb plugin's data; load("bb:thread") and other bb: sources read bb's live data (iris_docs(["bb"])).
- Handlers assign state (onClick={() => count += 1}) or act: insert(text) fills the composer, send(text) sends it, copy(text), openFile(path, line), openUrl(url), explain(topic).
- Text between tags is Markdown; Mermaid, code, diffs, logs and traces go verbatim inside them.

## Rules
- One Card per idea. <Card state="live"> re-reads its load() files every 2 s (plugin: 10 s) for running jobs. A card you keep rewriting: save it to a file, then ::iris{file="$BB_THREAD_STORAGE/status.iris"} on its own line follows it; iris_pin keeps one beside the chat.
- Fit the component to the data; Table is the fallback. Before/after values: Delta. Checks: Acceptance. Review notes: Findings. Colors: Swatches. Options to pick: Variants. Shots by device or theme: Screens. Before/after shots: Compare.
- TeX math goes in <Math> ($inline$, $$display$$), never in Text or code.
- Never retype data a file holds: save tool output to $BB_THREAD_STORAGE and load() it.
- Show only facts you have: no invented severities, statuses, tones or numbers, and no fact twice in a card.
- A question you need answered goes through ask mode (iris_ask for a rich pick). Choices and FollowUps only offer optional next steps after an answer.
- \`\`\`iris-react holds a TSX module whose default export is a React component, for apps with real logic (games, simulators, editors): sandboxed, no network. Import from "react", "lucide-react" (icons) and "iris" (the kit: iris_docs(["React"])).
- \`\`\`iris-app holds a full HTML page for canvas, WebGL and custom visuals: sandboxed, no network, theme CSS vars (--background --foreground --primary --border --iris-1..8), window.iris.insert/send/copy.
- Call iris_docs for a component new in this thread. Run iris_check before sending a block with load(), inputs or anything unusual, and on any iris-react app.

## Example
\`\`\`iris
<state seats={10} plan="Pro" />
<let price={(plan == "Pro" ? 29 : 12) * seats} />
<Card title="Estimate">
  <Row>
    <Segmented bind="plan" options={["Basic", "Pro"]} />
    <Slider bind="seats" min={1} max={50} label="Seats" />
  </Row>
  <Metric label="Per month" value={price} format="usd" />
</Card>
\`\`\``;
}

/** What iris_ask carries: when to ask with a picker and how it answers. */
export const ASK_INSTRUCTIONS =
  "# iris_ask\nA waiting picker for rich answers. Pass `source` (Iris markup: <state> per answer, inputs bound to them, then <Submit />), `react` (an iris-react module that calls iris.submit(value) from a click) or `html` (a full page that calls window.iris.submit(value)). Forms and plain choices always use `source`: it draws natively in every bb client. `react` and `html` are only for custom visuals (a canvas, a chart to click); a form-only page is refused. It returns the submitted JSON, or a cancellation. Keep it to one decision. Pickers that fit: Variants for designs to compare, Rank for an order, MarkUp to point at an image, DocReview for a spec, ColorInput for a color, Decision for weighing options. Example source: <state pick=\"B\" note=\"\" />\\n<Radio bind=\"pick\" label=\"Which layout?\" options={[{ value: \"A\", label: \"Sidebar\" }, { value: \"B\", label: \"Tabs\", detail: \"Recommended\" }]} />\\n<TextArea bind=\"note\" label=\"Anything to change?\" />\\n<Submit />";

export const CODE_WORK_INSTRUCTIONS = `# Iris for code work
Show tool output through its Iris component, loading the file the tool saved in $BB_THREAD_STORAGE:
- tests: vitest run --reporter=json --outputFile=$BB_THREAD_STORAGE/tests.json (or jest --json --outputFile=..., JUnit XML), then <Tests results={load("$BB_THREAD_STORAGE/tests.json")} />
- a build or command log: cmd > $BB_THREAD_STORAGE/build.log 2>&1, then <Logs text={load("$BB_THREAD_STORAGE/build.log", {raw: true})} command="npm run build" exit={2} />
- lint or type errors: eslint -f json, tsc --noEmit --pretty false, SARIF, ruff check --output-format json, then <Findings items={load(...)} /> (tsc output loads with {raw: true})
- coverage: <Coverage report={load("$BB_THREAD_STORAGE/cov/lcov.info", {raw: true})} />; before and after timings: <Benchmark />; an error with a stack: <StackTrace>
- code: <Snippet path="src/a.ts" from={10} to={40} />, never pasted; a change you describe: <Diff path="src/a.ts">unified patch</Diff>
- your work in this checkout, live from bb: <Changes /> (files and diffs; target="uncommitted" or a sha, paths={["src/"]}), <Commits />, <PullRequest />; subthreads you started: <Threads /> (or ids={[...]}); the project's worktrees: <Environments />
- a CI run: gh run view <id> --json name,displayTitle,status,conclusion,jobs,url > $BB_THREAD_STORAGE/run.json, then <Pipeline run={load("$BB_THREAD_STORAGE/run.json")} />
- a long job, live: its log: cmd > $BB_THREAD_STORAGE/job.log 2>&1, then <LiveLog file="$BB_THREAD_STORAGE/job.log" command="cmd" />; its progress: have it rewrite $BB_THREAD_STORAGE/progress.json as {"done": 412, "total": 640, "label": "Tests", "eta": 95} (eta in seconds, optional), then <LiveProgress file=... />. Both re-read every 2 s on screen, as does any load() inside <Card state="live">.
- big query results or CSVs: <DataGrid rows={load("$BB_THREAD_STORAGE/q.csv")} /> (sqlite3 -csv -header, psql --csv, duckdb -csv); a module or call graph: <Graph nodes={...} edges={[[from, to]]} />
- a review: <Findings items={[{severity, title, file, line, detail, fix}]} />
- a release in flight: keep $BB_THREAD_STORAGE/release.json current (version, build, checks, blockers), then <Release file=... /> follows it live
Tests or a build that fully passed need one sentence and no block.`;

function propLine(name: string, p: PropSpec): string {
  const type = p.values ? p.values.join("|") : p.type === "list" || p.type === "object" ? (p.shape ?? p.type) : p.type === "handler" ? "() => ..." : p.type === "state" ? '"stateName"' : p.type === "element" ? "<element/>" : p.type === "format" ? "format" : p.type;
  return `${name}${p.required ? "*" : ""}: ${type}${p.def !== undefined ? ` = ${JSON.stringify(p.def)}` : ""}. ${p.doc}`;
}

export function componentReference(c: ComponentSpec): string {
  const kids = c.children === "none" ? "" : c.children === "raw" ? " [verbatim content]" : c.children === "nodes" ? " [children]" : c.children === "markdown" ? " [markdown]" : " [text]";
  const props = Object.entries(c.props).map(([n, p]) => propLine(n, p));
  return `<${c.name}>${kids} ${c.summary}${props.length ? `\n  ${props.join("\n  ")}` : ""}`;
}

export interface IndexSection {
  /** Tool that carries this part of the index. */
  tool: "iris_docs" | "iris_examples";
  groups: string[];
  text: string;
}

/** One family's line: each component with its prop names, * marking required ones. */
function indexLine(group: string): string {
  const cs = CATALOG.filter((c) => c.group === group);
  return cs.length ? `${group}: ${cs.map((c) => `${c.name}(${Object.entries(c.props).map(([n, p]) => n + (p.required ? "*" : "")).join(" ")})`).join(" ")}` : "";
}

/**
 * The always-on component index, in two parts under the per-section cap: every component and
 * its prop names. iris_docs returns types, meanings and an example; iris_examples a family's examples.
 */
export function indexSections(): IndexSection[] {
  const heads = [
    "# Iris components\nEach component with its prop names (* = required); iris_docs([\"Chart\", \"Table\"]) returns their types, meanings and an example.\n",
    "# Iris components, continued\niris_examples([\"Planning\"]) returns a whole family's examples; [\"Recipes\"] patterns that combine them.\n",
  ];
  const lines = GROUPS.map((group) => ({ group, line: indexLine(group) })).filter((l) => l.line);
  // Families stay in catalog order; the split point is the one that leaves the larger part smallest.
  const size = (from: number, to: number) => lines.slice(from, to).reduce((n, l) => n + l.line.length + 1, 0);
  let split = 0;
  let best = Infinity;
  for (let k = 0; k <= lines.length; k++) {
    const larger = Math.max(heads[0].length + size(0, k), heads[1].length + size(k, lines.length));
    if (larger < best) [best, split] = [larger, k];
  }
  const sections: IndexSection[] = [
    { tool: "iris_docs", groups: lines.slice(0, split).map((l) => l.group), text: heads[0] + lines.slice(0, split).map((l) => `${l.line}\n`).join("") },
    { tool: "iris_examples", groups: lines.slice(split).map((l) => l.group), text: heads[1] + lines.slice(split).map((l) => `${l.line}\n`).join("") },
  ];
  for (const s of sections) if (s.text.length > SECTION_LIMIT) throw new Error(`${s.tool} index is ${s.text.length} characters, over the ${SECTION_LIMIT} cap`);
  return sections;
}

export interface ReferenceSection {
  /** Tool that carries this section. */
  tool: string;
  groups: string[];
  text: string;
}

/** Packs the component reference into sections under the per-section cap. */
export function referenceSections(): ReferenceSection[] {
  const sections: ReferenceSection[] = [];
  let cur: ReferenceSection | null = null;
  const header = (groups: string[]) => `# Iris components: ${groups.join(", ")}\n(* marks a required prop)\n`;
  for (const g of GROUPS) {
    for (const c of CATALOG.filter((x) => x.group === g)) {
      const entry = componentReference(c);
      const groups: string[] = cur ? (cur.groups.includes(g) ? cur.groups : [...cur.groups, g]) : [g];
      const body: string = cur ? `${cur.text.slice(cur.text.indexOf("\n", cur.text.indexOf("\n") + 1) + 1)}\n${entry}` : entry;
      const text: string = header(groups) + body;
      if (cur && text.length <= SECTION_LIMIT) {
        cur.groups = groups;
        cur.text = text;
      } else {
        cur = { tool: "", groups: [g], text: header([g]) + entry };
        sections.push(cur);
      }
    }
  }
  // A family too big for one section continues in the next, which gets a numbered name of its own.
  const seen = new Map<string, number>();
  sections.forEach((s, k) => {
    const base = k === 0 ? "iris_docs" : `iris_examples_${s.groups[0].toLowerCase()}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    s.tool = n === 1 ? base : `${base}_${n}`;
  });
  return sections;
}

/** The bb: live data sources and what each returns. */
export function bbDataGuide(): string {
  return [
    "# bb live data: load(\"bb:<source>\")",
    "bb's own data, read by Iris for the card's thread and re-read every 2 s inside <Card state=\"live\">. Draw it with any component.",
    ...BB_SOURCES.map((s) => `- bb:${s.name}: ${s.summary}`),
    "Example:",
    "```iris",
    "<let t={load(\"bb:thread\")} />",
    "<let kids={load(\"bb:threads?usage=1\")} />",
    "<Card title=\"This session\" state=\"live\">",
    "  <Row>",
    "    <Gauge label=\"Context\" value={t.context ? t.context.percent : 0} format=\"percent\" />",
    "    <Metric label=\"Waiting on you\" value={kids.filter((k) => k.waitingOnYou).length} />",
    "  </Row>",
    "  <Table rows={kids} columns={[\"title\", \"status\", {key: \"waitingOnYou\", label: \"Needs you\"}]} />",
    "</Card>",
    "```",
  ].join("\n");
}

export function docsFor(names: string[]): string {
  const out: string[] = [];
  for (const raw of names) {
    if (/^(react|iris-react|react apps?)$/i.test(raw.trim())) {
      out.push(reactGuide());
      continue;
    }
    if (/^(bb|bb:|bb data|live data)$/i.test(raw.trim())) {
      out.push(bbDataGuide());
      continue;
    }
    const c = CATALOG.find((x) => x.name.toLowerCase() === raw.toLowerCase() || (x.aliases ?? []).some((a) => a.toLowerCase() === raw.toLowerCase()));
    if (!c) {
      out.push(`${raw}: not an Iris component. Components: ${CATALOG.map((x) => x.name).join(", ")}; "React" gives the iris-react guide`);
      continue;
    }
    out.push(`${componentReference(c)}\nExample:\n\`\`\`iris\n${c.example}\n\`\`\``);
  }
  return out.join("\n\n");
}

export function examplesForGroups(groups: string[]): string {
  const examples = CATALOG.filter((c) => groups.includes(c.group))
    .map((c) => `${c.name}:\n\`\`\`iris\n${c.example}\n\`\`\``)
    .join("\n\n");
  return groups.includes(RECIPES_FAMILY) ? [examples, `# Recipes\n${recipesText()}`].filter(Boolean).join("\n\n") : examples;
}

/** What iris_examples takes: every component family, then the recipes. */
export function exampleFamilies(): string[] {
  return [...GROUPS.filter((g) => CATALOG.some((c) => c.group === g)), RECIPES_FAMILY];
}

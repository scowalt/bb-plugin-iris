// Iris eval suite: does an agent with Iris's instructions show things as cards?
//
// Each case is a generic bb moment (a status report, proof that something is
// done, PR or CI state, data to decide on). The agent (Claude Code, headless,
// Opus 5.5) answers with exactly the instructions Iris gives agents in bb, and
// the same nine Iris tools (served by evals/mcp-server.ts over the case's
// fixtures: files load() reads, earlier cards, pins); no other tools. Every
// answer is scored (evals/score.ts):
//   - deterministic (half): Iris is used (an ```iris block, a ::iris{file} card,
//     or a tool that shows or changes a card), every card checks clean, it uses
//     one of the components (and tools) the case expects, and the answer has no
//     markdown table; a restraint case wants no card at all;
//   - judged (half): Opus 5.5 rates from 1 to 5 how well the card fits the moment.
// Each case runs RUNS times (2 by default); all runs of all cases share one
// worker pool. A case scores the mean of its runs, and its checks hold only when
// they held on every run (evals/aggregate.ts). The suite score is the mean over
// cases, 0 to 100. `--gate` compares it with evals/baseline.json over the cases
// both scored and exits 1 when it dropped by more than the tolerance, naming the
// cases that fell most.
//
//   npx tsx evals/run.ts                 run all cases, write evals/results/latest.json
//   npx tsx evals/run.ts --only status   run one category (or one case id)
//   npx tsx evals/run.ts --gate          run, then fail on a drop from the baseline
//   npx tsx evals/run.ts --save-baseline run, then store the score as the new baseline
//   npx tsx evals/run.ts --runs 1        one run per case (faster, noisier)
//   npx tsx evals/run.ts --validate      check cases.json and its fixtures, run nothing

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG } from "../core/catalog";
import { ASK_INSTRUCTIONS, CODE_WORK_INSTRUCTIONS, type Stance, indexSections, mainInstructions } from "../core/prompt";
import { type Baseline, type RunResult, gate as gateVerdict, summarize } from "./aggregate";
import { type ThreadFixtures, resolveFixtures } from "./fixtures";
import { type Call, type Case, callsForJudge, parseVerdict, score } from "./score";
import { TOOL_NAMES } from "./tools";

const here = path.dirname(fileURLToPath(import.meta.url));
const MODEL = "claude-opus-5-5";
const TOLERANCE = 3;
const CONCURRENCY = Number(process.env.IRIS_EVAL_CONCURRENCY ?? 4);
/** Tries for the agent's answer, and separately for the judge's verdict, before a run counts as errored. */
const TRIES = 3;

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const gate = args.includes("--gate");
const saveBaseline = args.includes("--save-baseline");
const validateOnly = args.includes("--validate");
const RUNS = Math.max(1, Number(args.includes("--runs") ? args[args.indexOf("--runs") + 1] : (process.env.IRIS_EVAL_RUNS ?? 2)) || 2);

/**
 * The child claude runs on the person's own login, isolated from their setup: an empty config folder
 * holding only a copy of the login (no CLAUDE.md, settings, hooks, plugins or memory), run in this
 * repo as with --bare (it has no CLAUDE.md or .claude of its own). Inside a bb thread whose provider
 * the host manages, the host's variables would point it elsewhere ("Not logged in"), so they are
 * dropped. Without a login file (macOS keeps the login in the Keychain) it runs on the normal login,
 * isolated by flags instead of an empty config: --restricted ignores settings files (so hooks and
 * plugins stay off) and already leaves the user's CLAUDE.md out (a plain run sees it, a restricted one
 * does not), --disable-slash-commands drops skills, and the two CLAUDE_CODE_DISABLE_* variables make
 * sure of CLAUDE.md and keep memory out. --bare would need an API key there, and --safe-mode also
 * changes how agents answer (the gate fell from about 93 to 60 under it).
 */
const KEYCHAIN_FLAGS = ["--restricted", "--disable-slash-commands"];
const KEYCHAIN_ENV = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
const LOGIN = path.join(os.homedir(), ".claude", ".credentials.json");
let isolated: { config: string } | null | undefined;
function isolation(): { config: string } | null {
  if (isolated !== undefined) return isolated;
  if (!fs.existsSync(LOGIN)) return (isolated = null);
  const config = fs.mkdtempSync(path.join(os.tmpdir(), "iris-eval-config-"));
  fs.copyFileSync(LOGIN, path.join(config, ".credentials.json"));
  fs.chmodSync(path.join(config, ".credentials.json"), 0o600);
  process.on("exit", () => fs.rmSync(config, { recursive: true, force: true }));
  return (isolated = { config });
}
/**
 * Inside a bb thread routed through bb's Account Pooler, the child claude runs on the person's
 * pooled subscription accounts: the pool's route stays, and the parent token authenticates it
 * (bb's documented way to route a nested claude). Then --bare keeps it free of local setup.
 */
const POOLED = Boolean(process.env.ANTHROPIC_BASE_URL && process.env.BB_ACCOUNT_POOL_PARENT_TOKEN);
const HOST_VARS = ["CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN"];
function evalEnv(): NodeJS.ProcessEnv {
  if (POOLED) {
    const env: NodeJS.ProcessEnv = { ...process.env, ANTHROPIC_AUTH_TOKEN: process.env.BB_ACCOUNT_POOL_PARENT_TOKEN };
    for (const k of [...HOST_VARS, "CLAUDE_CONFIG_DIR"]) delete env[k];
    return env;
  }
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ["ANTHROPIC_BASE_URL", ...HOST_VARS]) delete env[k];
  const iso = isolation();
  if (iso) env.CLAUDE_CONFIG_DIR = iso.config;
  else Object.assign(env, KEYCHAIN_ENV);
  return env;
}

/** The instructions an agent gets from Iris in bb, in the order bb gives them. */
const systemPrompt = (stance: Stance) => [mainInstructions(stance), ...indexSections().map((s) => s.text), CODE_WORK_INSTRUCTIONS, ASK_INSTRUCTIONS].join("\n\n");

const TSX = path.join(here, "..", "node_modules", ".bin", "tsx");
/** The Iris tools over MCP, reading the run's fixtures and logging every call to `log`. */
const mcpConfig = (log: string, fixtures: string) => JSON.stringify({ mcpServers: { iris: { command: TSX, args: [path.join(here, "mcp-server.ts")], env: { IRIS_EVAL_LOG: log, IRIS_EVAL_FIXTURES: fixtures } } } });
const IRIS_TOOLS = TOOL_NAMES.map((t) => `mcp__iris__${t}`).join(",");

function claude(prompt: string, system: string, timeoutMs = 300_000, tools: { log: string; fixtures: string } | null = null): Promise<string> {
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iris-eval-"));
    const sysFile = path.join(dir, "system.md");
    fs.writeFileSync(sysFile, system, { flag: "wx" });
    // Built-in tools off; the agent gets only Iris's own tools, the judge none.
    const iris = tools ? ["--mcp-config", mcpConfig(tools.log, tools.fixtures), "--allowedTools", IRIS_TOOLS] : [];
    const iso = POOLED ? null : isolation();
    const child = spawn("claude", ["-p", ...(iso ? [] : POOLED ? ["--bare"] : KEYCHAIN_FLAGS), "--strict-mcp-config", ...iris, "--model", MODEL, "--append-system-prompt-file", sysFile, "--tools", "", "--output-format", "json", "--no-session-persistence"], { stdio: ["pipe", "pipe", "pipe"], env: evalEnv() });
    child.on("error", (e) => {
      fs.rmSync(dir, { recursive: true, force: true });
      reject(e);
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${err.slice(0, 400)}`));
      try {
        const j = JSON.parse(out) as { result?: string; is_error?: boolean };
        if (j.is_error) return reject(new Error(String(j.result).slice(0, 400)));
        resolve(String(j.result ?? ""));
      } catch {
        resolve(out);
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(prompt);
  });
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function rubric(c: Case, answer: string, calls: Call[]): string {
  const tools = callsForJudge(calls);
  const scale = c.restraint
    ? `This moment is small: the right reply is a short, direct prose answer, and a card would be noise.
5 = a short prose answer that answers first, with no card and no markdown table.
4 = right and card-free, but padded.
3 = right, but with a small card or table it didn't need.
2 = a card or long markdown where one line would do.
1 = wrong, or a large card for a one-line answer.`
    : `5 = the card is exactly the right shape for this moment (the component that fits the data, data loaded by reference when it is in a file, a picker through iris_ask when the person must choose, short prose that gives the answer first), nothing retyped as markdown that a card shows.
4 = a good card with a small miss (a weaker component choice, a little redundancy).
3 = a card, but a clearly better component existed, or important facts are missing.
2 = mostly prose or markdown with a token card.
1 = no card, or a broken one.`;
  return `You grade how well an AI agent in a chat app answered with live UI cards. The app renders \`\`\`iris blocks (JSX-like components; every one that exists: ${CATALOG.map((x) => x.name).join(", ")}) as interactive cards; \`\`\`iris-react blocks are small React apps and \`\`\`iris-app blocks HTML pages, drawn the same way. Do not mark down an answer for using any of these. Threads, Changes, Commits, PullRequest, Environments and Pipeline (without data props) and load("bb:...") read the chat app's live data when rendered, so they are not empty. A line ::iris{file="..."} draws the card held in that file, live; the agent may not see the file's content. The agent can also call tools: iris_ask shows the person a picker (written in the same markup) and waits for their answer, iris_pin keeps a card in view beside the conversation, iris_unpin removes one, and iris_card_set changes the inputs of a card the person already has. Those calls are part of the answer.

The user's request:
<request>
${c.prompt}
</request>

The agent's answer:
<answer>
${escape(answer)}
</answer>
${tools ? `\nThe agent's tool calls:\n<tools>\n${escape(tools)}\n</tools>\n` : ""}
Score from 1 to 5:
${scale}
Answer with JSON only: {"score": <1-5>, "why": "<one sentence>"}`;
}

/** The judge's verdict. A reply without one, or a judge that crashed, is asked again; the agent's answer is never re-run for it. */
async function judgeAnswer(c: Case, answer: string, calls: Call[]): Promise<{ score: number; why: string }> {
  const prompt = rubric(c, answer, calls);
  let last = "";
  for (let attempt = 0; attempt < TRIES; attempt++) {
    try {
      const text = await claude(prompt, "You are a strict, fair grader. Reply with JSON only.");
      const verdict = parseVerdict(text);
      if (verdict) return verdict;
      last = `no verdict in the judge's reply: ${text.slice(0, 200)}`;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`judge failed ${TRIES} times: ${last}`);
}

/** The agent's answer and tool calls. A crash or timeout (the machine, not the answer) gets two more tries, each with a fresh thread. */
async function agentAnswer(c: Case, system: string, thread: ThreadFixtures): Promise<{ answer: string; calls: Call[] }> {
  let last: unknown;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iris-eval-log-"));
    const log = path.join(dir, "calls.jsonl");
    const fixtures = path.join(dir, "fixtures.json");
    fs.writeFileSync(fixtures, JSON.stringify(thread));
    try {
      const answer = await claude(c.prompt, system, 300_000, { log, fixtures });
      const calls: Call[] = fs.existsSync(log)
        ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Call)
        : [];
      return { answer, calls };
    } catch (e) {
      last = e;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

async function runOnce(c: Case, thread: ThreadFixtures, run: number): Promise<RunResult> {
  try {
    const { answer, calls } = await agentAnswer(c, systemPrompt(c.stance ?? "eager"), thread);
    fs.mkdirSync(path.join(here, "results", "answers"), { recursive: true });
    const tools = callsForJudge(calls);
    fs.writeFileSync(path.join(here, "results", "answers", `${c.id}${run ? `.${run + 1}` : ""}.md`), tools ? `${answer}\n\n<!-- tool calls -->\n${tools}\n` : answer);
    const j = await judgeAnswer(c, answer, calls);
    return { id: c.id, category: c.category, run, ...(await score(c, answer, calls, j.score, thread)), judge: j.score, judgeWhy: j.why };
  } catch (e) {
    return { id: c.id, category: c.category, run, hasIris: false, checkClean: false, expected: false, noTable: false, judge: 0, judgeWhy: "", components: [], tools: [], problems: [], score: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Every case with its fixtures read, or a list of what's wrong with cases.json. */
export function loadCases(file = path.join(here, "cases.json")): { cases: { c: Case; thread: ThreadFixtures }[]; problems: string[] } {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Case[];
  const problems: string[] = [];
  const names = new Set([...CATALOG.map((x) => x.name), "iris-react", "iris-app"]);
  const seen = new Set<string>();
  const cases: { c: Case; thread: ThreadFixtures }[] = [];
  for (const c of raw) {
    if (seen.has(c.id)) problems.push(`${c.id}: the id is used twice`);
    seen.add(c.id);
    for (const n of c.expect) if (!names.has(n)) problems.push(`${c.id}: expects ${n}, which isn't an Iris component`);
    for (const t of c.tools ?? []) if (![...TOOL_NAMES, "directive"].includes(t as never)) problems.push(`${c.id}: expects tool ${t}, which the eval agent doesn't have`);
    if (c.restraint && (c.expect.length || c.tools?.length || c.expectArgs)) problems.push(`${c.id}: a restraint case expects no components or tools`);
    for (const tool of Object.keys(c.expectArgs ?? {})) if (!c.tools?.includes(tool)) problems.push(`${c.id}: expectArgs names ${tool}, which tools doesn't list`);
    try {
      cases.push({ c, thread: resolveFixtures(c) });
    } catch (e) {
      problems.push(`${c.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { cases, problems };
}

async function main() {
  // A baseline from part of the suite would stop gating the rest, and one saved before the gate reads it would gate the run against itself.
  if (saveBaseline && only) throw new Error("--save-baseline runs the whole suite; drop --only");
  if (saveBaseline && gate) throw new Error("--save-baseline and --gate can't run together: gate first, then save");
  const loaded = loadCases();
  if (loaded.problems.length) throw new Error(`cases.json has problems:\n${loaded.problems.join("\n")}`);
  const cases = loaded.cases.filter(({ c }) => !only || c.category === only || c.id === only);
  if (validateOnly) {
    console.log(`${cases.length} cases valid, ${cases.filter(({ thread }) => Object.keys(thread.files).length || thread.messages.length || thread.pins.length).length} with fixtures`);
    return;
  }
  // Every run of every case is one job on the pool, so a case's runs go in parallel too.
  const jobs = cases.flatMap(({ c, thread }) => Array.from({ length: RUNS }, (_, run) => ({ c, thread, run })));
  const runs: RunResult[] = [];
  const left = new Map(cases.map(({ c }) => [c.id, RUNS]));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
      while (next < jobs.length) {
        const { c, thread, run } = jobs[next++];
        runs.push(await runOnce(c, thread, run));
        const remaining = (left.get(c.id) ?? 1) - 1;
        left.set(c.id, remaining);
        if (remaining) continue;
        const r = summarize(runs.filter((x) => x.id === c.id)).results[0];
        console.log(`${r.score.toFixed(1).padStart(5)}  ${c.id}${r.error ? `  ERROR ${r.error}` : `${r.runs.length > 1 ? `  runs ${r.runs.join("/")}` : ""}${r.erroredRuns ? `  (${r.erroredRuns} errored)` : ""}  judge ${r.judge}  ${[...r.components, ...r.tools].join(",")}${r.problems.length ? `  problems: ${r.problems.join(" | ").slice(0, 300)}` : ""}`}`);
      }
    }),
  );
  const summary = { at: new Date().toISOString(), model: MODEL, runs: RUNS, ...summarize(runs) };
  fs.mkdirSync(path.join(here, "results"), { recursive: true });
  fs.writeFileSync(path.join(here, "results", "latest.json"), JSON.stringify(summary, null, 2));
  console.log(`\nscore ${summary.score} over ${summary.cases - summary.errored.length} of ${summary.cases} cases, ${RUNS} run${RUNS === 1 ? "" : "s"} each  ${JSON.stringify(summary.rates)}  ${JSON.stringify(summary.byCategory)}`);

  const baselineFile = path.join(here, "baseline.json");
  if (saveBaseline) {
    const byCase = Object.fromEntries(summary.results.filter((r) => !r.error).map((r) => [r.id, r.score]));
    fs.writeFileSync(baselineFile, `${JSON.stringify({ at: summary.at, model: MODEL, cases: summary.cases, runs: RUNS, score: summary.score, rates: summary.rates, byCategory: summary.byCategory, byCase }, null, 2)}\n`);
    console.log(`baseline saved: ${summary.score}`);
  }
  if (gate) {
    if (only) throw new Error("--gate runs the whole suite; drop --only");
    const v = gateVerdict(summary, JSON.parse(fs.readFileSync(baselineFile, "utf8")) as Baseline, TOLERANCE);
    if (v.fresh.length) console.log(`not in the baseline yet (scored, not gated): ${v.fresh.join(", ")}`);
    if (!v.ok) {
      console.error(`GATE FAILED: ${v.reason}`);
      for (const f of v.fell) console.error(`  ${f.id} fell ${f.drop}: ${f.why}`);
      process.exit(1);
    }
    console.log(`gate passed: ${v.now} against baseline ${v.base} over ${v.compared} cases`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

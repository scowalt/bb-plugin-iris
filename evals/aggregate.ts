// How eval runs add up: each case's runs into one result, the cases into the suite's summary, and
// the summary against the baseline for --gate. Kept apart from evals/run.ts so tests can hold it.
//
// - A case scores the mean of its runs that finished. Its booleans hold only when they held on every
//   such run, and its rates say on what share of runs they held, so one bad run of two shows.
// - A run that errored (the machine, not the answer) is never scored. A case with no finished run
//   is reported in `errored` and left out of the score, the rates and every category alike.
// - The gate compares only cases the baseline scored and this run scored, so a new case or an
//   errored one doesn't move the comparison; new cases are named until the baseline is saved again.
import type { Scored } from "./score";

export type Check = "hasIris" | "checkClean" | "expected" | "noTable";
export const CHECKS: readonly Check[] = ["hasIris", "checkClean", "expected", "noTable"];

/** One run of one case. */
export interface RunResult extends Scored {
  id: string;
  category: string;
  run: number;
  judge: number;
  judgeWhy: string;
  error?: string;
}

/** One case over its runs. */
export interface CaseResult {
  id: string;
  category: string;
  /** Mean score of the runs that finished, 0 when none did. */
  score: number;
  /** Each finished run's score, in run order. */
  runs: number[];
  /** Runs that errored and weren't scored. */
  erroredRuns: number;
  hasIris: boolean;
  checkClean: boolean;
  expected: boolean;
  noTable: boolean;
  /** Share of finished runs on which each check held, 0 to 100. */
  rates: Record<Check, number>;
  judge: number;
  /** The judge's reason on the lowest-scoring run: the one to read when a case falls. */
  judgeWhy: string;
  components: string[];
  tools: string[];
  problems: string[];
  /** Set when no run finished: the last run's error. */
  error?: string;
}

export interface Summary {
  cases: number;
  score: number;
  errored: string[];
  erroredRuns: number;
  rates: Record<Check, number>;
  byCategory: Record<string, number>;
  results: CaseResult[];
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const mean = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

export function aggregateCase(runs: RunResult[]): CaseResult {
  const sorted = [...runs].sort((a, b) => a.run - b.run);
  const ok = sorted.filter((r) => !r.error);
  const first = sorted[0];
  const base = { id: first.id, category: first.category, erroredRuns: sorted.length - ok.length };
  if (!ok.length) {
    const last = sorted[sorted.length - 1];
    return { ...base, score: 0, runs: [], hasIris: false, checkClean: false, expected: false, noTable: false, rates: { hasIris: 0, checkClean: 0, expected: 0, noTable: 0 }, judge: 0, judgeWhy: "", components: [], tools: [], problems: [], error: last.error };
  }
  const worst = ok.reduce((w, r) => (r.score < w.score ? r : w));
  const all = (k: Check) => ok.every((r) => r[k]);
  const share = (k: Check) => pct(ok.filter((r) => r[k]).length, ok.length);
  const union = (k: "components" | "tools" | "problems") => [...new Set(ok.flatMap((r) => r[k]))];
  return {
    ...base,
    score: mean(ok.map((r) => r.score)),
    runs: ok.map((r) => r.score),
    hasIris: all("hasIris"),
    checkClean: all("checkClean"),
    expected: all("expected"),
    noTable: all("noTable"),
    rates: { hasIris: share("hasIris"), checkClean: share("checkClean"), expected: share("expected"), noTable: share("noTable") },
    judge: mean(ok.map((r) => r.judge)),
    judgeWhy: worst.judgeWhy,
    components: union("components"),
    tools: union("tools"),
    problems: union("problems"),
  };
}

export function summarize(runs: RunResult[]): Summary {
  const byCase = new Map<string, RunResult[]>();
  for (const r of runs) byCase.set(r.id, [...(byCase.get(r.id) ?? []), r]);
  const results = [...byCase.values()].map(aggregateCase).sort((a, b) => a.id.localeCompare(b.id));
  const scored = results.filter((r) => !r.error);
  const okRuns = runs.filter((r) => !r.error && scored.some((s) => s.id === r.id));
  const rate = (k: Check) => pct(okRuns.filter((r) => r[k]).length, okRuns.length);
  const categories = [...new Set(scored.map((r) => r.category))].sort();
  return {
    cases: results.length,
    score: mean(scored.map((r) => r.score)),
    errored: results.filter((r) => r.error).map((r) => r.id),
    erroredRuns: results.reduce((n, r) => n + r.erroredRuns, 0),
    rates: { hasIris: rate("hasIris"), checkClean: rate("checkClean"), expected: rate("expected"), noTable: rate("noTable") },
    byCategory: Object.fromEntries(categories.map((cat) => [cat, mean(scored.filter((r) => r.category === cat).map((r) => r.score))])),
    results,
  };
}

export interface Baseline {
  score: number;
  byCase?: Record<string, number>;
}

export interface GateVerdict {
  ok: boolean;
  /** The baseline's and this run's mean over the cases both scored. */
  base: number;
  now: number;
  drop: number;
  compared: number;
  /** Cases this run scored that the baseline doesn't have yet. */
  fresh: string[];
  reason?: string;
  /** The cases that fell most, when the gate failed on the score. */
  fell: { id: string; drop: number; why: string }[];
}

export function gate(summary: Summary, baseline: Baseline, tolerance: number): GateVerdict {
  const byCase = baseline.byCase ?? {};
  const scored = summary.results.filter((r) => !r.error);
  const common = scored.filter((r) => byCase[r.id] !== undefined);
  const fresh = scored.filter((r) => byCase[r.id] === undefined).map((r) => r.id);
  // An old baseline without byCase compares its overall score.
  const base = common.length ? mean(common.map((r) => byCase[r.id])) : baseline.score;
  const now = common.length ? mean(common.map((r) => r.score)) : summary.score;
  const drop = round1(base - now);
  const verdict = { base, now, drop, compared: common.length, fresh, fell: [] as GateVerdict["fell"] };
  if (summary.errored.length > Math.floor(summary.cases * 0.1)) return { ...verdict, ok: false, reason: `${summary.errored.length} cases errored (${summary.errored.join(", ")}); too few scored to certify` };
  if (drop > tolerance) {
    const fell = common
      .map((r) => ({ id: r.id, drop: round1(byCase[r.id] - r.score), why: r.judgeWhy }))
      .filter((r) => r.drop > 0)
      .sort((a, b) => b.drop - a.drop)
      .slice(0, 5);
    return { ...verdict, ok: false, reason: `score ${now} is ${drop} below the baseline ${base} over ${common.length} cases (tolerance ${tolerance})`, fell };
  }
  return { ...verdict, ok: true };
}

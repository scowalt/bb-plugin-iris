// How an eval answer is scored, apart from the judge: Iris used (a block, a ::iris{file} card, or a
// tool that shows or changes a card), every card clean, the expected component and tool, no
// markdown table. Every card is checked: ```iris blocks and tool cards with the case's files read
// for load(), ```iris-react modules compiled with the committed chunk, ```iris-app pages for an
// HTML body, and ::iris{file} and pinned file cards from the case's files. A file card whose file
// the thread doesn't hold would show an error in bb, so it isn't clean.
import { cardFromFile } from "../core/pins";
import type { Stance } from "../core/prompt";
import { type CaseFixtures, EMPTY_THREAD, type ThreadFixtures, checkWithFiles, fixtureFile, isReactApp, reactReport } from "./fixtures";

export interface Case extends CaseFixtures {
  id: string;
  category: string;
  prompt: string;
  /**
   * Components of which the answer should use at least one; empty when only the tool matters.
   * "iris-react" and "iris-app" stand for a block or picker in that language.
   */
  expect: string[];
  /** Ways of showing it of which the answer should use at least one: iris_ask, iris_pin, iris_unpin, iris_card_set or directive (::iris{file}). */
  tools?: string[];
  /** Arguments a successful call of the tool must give, e.g. {"iris_pin": ["alert_when"]}. */
  expectArgs?: Record<string, string[]>;
  /** The instructions' stance, as the person set it in bb; eager when left out. */
  stance?: Stance;
  /** The moment is too small for a card: a short prose answer is right, and any Iris is a miss. */
  restraint?: boolean;
}

/** A tool call the eval agent made, as evals/mcp-server.ts logs it. */
export interface Call {
  name: string;
  args: Record<string, unknown>;
  isError: boolean;
}

export interface Scored {
  hasIris: boolean;
  checkClean: boolean;
  expected: boolean;
  noTable: boolean;
  components: string[];
  tools: string[];
  /** Cards that couldn't be checked or failed, with why. */
  problems: string[];
  score: number;
}

const FENCE = /```(iris(?:-app|-react)?)[ \t]*\n([\s\S]*?)```/g;

/** A markdown table: a header row followed by a |---| separator row. */
export function hasMarkdownTable(text: string): boolean {
  const outside = text.replace(FENCE, "");
  return /^\s*\|.*\|\s*\n\s*\|[\s:|-]*-[\s:|-]*\|\s*$/m.test(outside);
}

const DIRECTIVES = /^[ \t]*::iris\{file="([^"]+)"\}[ \t]*$/gm;
const CODE_BLOCKS = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm;

/** Tools whose successful call shows the person a card, changes one or takes one down. */
const ACTING = new Set(["iris_ask", "iris_pin", "iris_card_set", "iris_unpin"]);

type Body = { lang: "iris" | "iris-react" | "iris-app"; source: string; where: string };

/** The cards the answer and its tool calls show, and file cards whose file the thread lacks. */
function cardsShown(answer: string, calls: Call[], thread: ThreadFixtures): { bodies: Body[]; used: Set<string>; missing: string[] } {
  const bodies: Body[] = [];
  const used = new Set<string>();
  const missing: string[] = [];
  for (const [, lang, body] of answer.matchAll(FENCE)) bodies.push({ lang: lang as Body["lang"], source: body, where: `\`\`\`${lang} block` });
  const fromFile = (file: string, where: string) => {
    const content = fixtureFile(thread.files, file);
    if (content === undefined) return missing.push(`${where}: ${file} isn't in the thread`);
    const source = cardFromFile(content);
    bodies.push({ lang: isReactApp(source) ? "iris-react" : "iris", source, where: `${where} (${file})` });
  };
  // A directive written inside a code block is an example, not a card.
  for (const [, file] of answer.replace(CODE_BLOCKS, "").matchAll(DIRECTIVES)) {
    used.add("directive");
    fromFile(file, "::iris file card");
  }
  for (const c of calls) {
    if (c.isError || !ACTING.has(c.name)) continue;
    used.add(c.name);
    const a = c.args;
    if (typeof a.source === "string" && a.source) bodies.push({ lang: "iris", source: a.source, where: c.name });
    else if (typeof a.react === "string" && a.react) bodies.push({ lang: "iris-react", source: a.react, where: c.name });
    else if (typeof a.html === "string" && a.html) bodies.push({ lang: "iris-app", source: a.html, where: c.name });
    else if (typeof a.file === "string" && a.file) fromFile(a.file, c.name);
  }
  return { bodies, used, missing };
}

export async function score(c: Case, answer: string, calls: Call[], judge: number, thread: ThreadFixtures = EMPTY_THREAD): Promise<Scored> {
  const { bodies, used, missing } = cardsShown(answer, calls, thread);
  const hasIris = bodies.length > 0 || used.size > 0;
  const components = new Set<string>();
  const problems = [...missing];
  for (const b of bodies) {
    if (b.lang === "iris") {
      const report = checkWithFiles(b.source, thread.files);
      report.components.forEach((n) => components.add(n));
      const errors = report.issues.filter((i) => i.severity === "error");
      if (errors.length) problems.push(`${b.where}: ${errors.map((i) => i.message).join("; ")}`);
    } else if (b.lang === "iris-react") {
      components.add("iris-react");
      const r = await reactReport(b.source);
      if (r.ok) for (const name of /From "iris": ([^.]+)\./.exec(r.text)?.[1].split(", ") ?? []) components.add(name);
      else problems.push(`${b.where}: ${r.text}`);
    } else {
      components.add("iris-app");
      if (!/<[a-z!][^>]*>/i.test(b.source)) problems.push(`${b.where}: not an HTML page`);
    }
  }
  const checkClean = c.restraint ? problems.length === 0 : hasIris && problems.length === 0;
  const argsGiven = Object.entries(c.expectArgs ?? {}).every(([tool, names]) => calls.some((k) => !k.isError && k.name === tool && names.every((n) => k.args[n] !== undefined && k.args[n] !== "")));
  const fits = (!c.expect.length || c.expect.some((n) => components.has(n))) && (!c.tools?.length || c.tools.some((t) => used.has(t))) && argsGiven;
  const expected = c.restraint ? !hasIris : fits;
  const noTable = !hasMarkdownTable(answer);
  // Restraint: holding back is what's scored, so the first check is that no card was sent.
  const deterministic = [c.restraint ? !hasIris : hasIris, checkClean, expected, noTable].filter(Boolean).length / 4;
  return { hasIris, checkClean, expected, noTable, components: [...components], tools: [...used], problems, score: Math.round((deterministic * 0.5 + (judge / 5) * 0.5) * 1000) / 10 };
}

/** The tool calls the person would see as cards, waits or changed cards, for the judge. */
export function callsForJudge(calls: Call[]): string {
  const shown = calls.filter((c) => !c.isError && ACTING.has(c.name));
  return shown.map((c) => `${c.name}(${JSON.stringify(c.args, null, 1)})`).join("\n\n");
}

/**
 * The judge's {"score", "why"} from its reply: the last JSON object in it that has a score from 1
 * to 5, or null when there is none (prose around it, a code fence, or a broken object are fine).
 */
export function parseVerdict(text: string): { score: number; why: string } | null {
  // lastIndexOf clamps a negative start to 0, so each loop stops itself at index 0.
  for (let end = text.lastIndexOf("}"); end >= 0; end = end > 0 ? text.lastIndexOf("}", end - 1) : -1) {
    for (let start = text.lastIndexOf("{", end); start >= 0; start = start > 0 ? text.lastIndexOf("{", start - 1) : -1) {
      let j: unknown;
      try {
        j = JSON.parse(text.slice(start, end + 1));
      } catch {
        continue;
      }
      const s = j && typeof j === "object" ? Number((j as { score?: unknown }).score) : NaN;
      if (Number.isFinite(s) && s >= 1 && s <= 5) return { score: s, why: String((j as { why?: unknown }).why ?? "") };
      break;
    }
  }
  return null;
}

// What an eval case's thread holds before the agent answers: files load() and ::iris{file} cards
// read, earlier agent messages with Iris cards (for iris_cards and iris_card_set), and pins.
// evals/run.ts resolves a case's fixtures into one JSON file per run; evals/mcp-server.ts and
// evals/score.ts read it, so the agent's tools and the scorer see the same thread.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, type CheckReport } from "../core/check";
import { parseDataFile } from "../core/data";
import { tailText } from "../core/live";
import type { LoadResult } from "../core/program";

const here = path.dirname(fileURLToPath(import.meta.url));

/** A file's content: text as is, a value written as JSON, or a file under evals/fixtures/. */
export type FileFixture = string | { json: unknown } | { fixture: string };

/** An earlier agent message (its text holds the cards) and what the person set in its cards, by block index. */
export interface MessageFixture {
  id: string;
  text: string;
  inputs?: Record<string, Record<string, unknown>>;
}

/** A card already pinned beside the thread. */
export interface PinFixture {
  id: string;
  title: string;
  source?: string;
  file?: string;
  by?: "agent" | "person";
  alert?: { when: string; message?: string };
}

/** The fixtures a case may carry in evals/cases.json. */
export interface CaseFixtures {
  files?: Record<string, FileFixture>;
  messages?: MessageFixture[];
  pins?: PinFixture[];
}

/** Fixtures with every file read to text, ready for the MCP server and the scorer. */
export interface ThreadFixtures {
  files: Record<string, string>;
  messages: MessageFixture[];
  pins: PinFixture[];
}

export const EMPTY_THREAD: ThreadFixtures = { files: {}, messages: [], pins: [] };

export function resolveFixtures(c: CaseFixtures, root = path.join(here, "fixtures")): ThreadFixtures {
  const files: Record<string, string> = {};
  for (const [name, f] of Object.entries(c.files ?? {})) {
    if (typeof f === "string") files[name] = f;
    else if ("json" in f) files[name] = JSON.stringify(f.json, null, 2);
    else {
      const file = path.resolve(root, f.fixture);
      if (!file.startsWith(root + path.sep)) throw new Error(`fixture ${f.fixture} is outside evals/fixtures`);
      files[name] = readFileSync(file, "utf8");
    }
  }
  return { files, messages: c.messages ?? [], pins: c.pins ?? [] };
}

/** The thread's fixtures as the MCP server reads them: from $IRIS_EVAL_FIXTURES, or an empty thread. */
export function fixturesFromEnv(): ThreadFixtures {
  const file = process.env.IRIS_EVAL_FIXTURES;
  if (!file) return EMPTY_THREAD;
  const t = JSON.parse(readFileSync(file, "utf8")) as Partial<ThreadFixtures>;
  return { files: t.files ?? {}, messages: t.messages ?? [], pins: t.pins ?? [] };
}

/** A file by the path a card names: as written, or without a leading "./". */
export function fixtureFile(files: Record<string, string>, requested: string): string | undefined {
  return files[requested] ?? files[requested.replace(/^\.\//, "")];
}

const TAIL_CHARS = 256 * 1024;
const pending = () => new Promise<LoadResult>(() => undefined);

/**
 * What a card's load() calls read from the fixture files, keyed the way check() expects ("raw:" and
 * "tail:" prefixes), as bb reads them. A path with no fixture stays pending, as a file that doesn't
 * exist yet does.
 */
export function preloadFor(source: string, files: Record<string, string>, saved?: Record<string, unknown>): Map<string, LoadResult> {
  const asked = new Set<string>();
  check(source, { saved, load: (p, raw, tail) => (asked.add(`${tail ? "tail:" : raw ? "raw:" : ""}${p}`), pending()) });
  const preloaded = new Map<string, LoadResult>();
  for (const key of asked) {
    const raw = key.startsWith("raw:");
    const tail = key.startsWith("tail:");
    const p = raw ? key.slice(4) : tail ? key.slice(5) : key;
    const content = fixtureFile(files, p);
    if (content === undefined) continue;
    if (tail) {
      const { text, truncated } = tailText(content, TAIL_CHARS);
      preloaded.set(key, { ok: true, value: { text, size: Buffer.byteLength(content), truncated } });
    } else preloaded.set(key, raw ? { ok: true, value: content } : parseDataFile(p, content));
  }
  return preloaded;
}

/** check() with the case's files read for load(); other loads stay pending. */
export function checkWithFiles(source: string, files: Record<string, string>, saved?: Record<string, unknown>): CheckReport {
  const preloaded = preloadFor(source, files, saved);
  return check(source, { preloaded, saved, load: pending });
}

/** A TSX module (an iris-react app) rather than Iris markup, as bb tells them apart. */
export const isReactApp = (source: string) => /^\s*export\s+default\b/m.test(source) || /^\s*import\s[^;]*\bfrom\s*["'](react|iris|lucide-react)["']/m.test(source);

type Compiled = { ok: true; code: string } | { ok: false; problems: { message: string; line?: number }[] };
let compiler: Promise<(source: string) => Compiled> | null = null;

/** Compiles an iris-react module with the committed chunk the frontend loads, as iris_check does. Nothing is run. */
export async function compileReact(source: string): Promise<Compiled> {
  compiler ??= (async () => {
    const dir = path.join(here, "..", "dist", "chunks");
    const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as { entries: Record<string, string> };
    const file = manifest.entries["react-app"];
    if (!file) throw new Error("the iris-react compiler is missing from dist/chunks");
    const chunk = (await import(pathToFileURL(path.join(dir, file)).href)) as { compileApp(s: string): Compiled };
    return (s: string) => chunk.compileApp(s);
  })();
  return (await compiler)(source);
}

/** The compile result as iris_check words it. */
export async function reactReport(source: string): Promise<{ ok: boolean; text: string }> {
  let r: Compiled;
  try {
    r = await compileReact(source);
  } catch (e) {
    return { ok: false, text: `Error: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (r.ok) {
    const used = [...new Set([...r.code.matchAll(/\b_iris\.([A-Za-z]\w*)/g)].map((m) => m[1]))];
    return { ok: true, text: `OK: the iris-react app compiles.${used.length ? ` From "iris": ${used.join(", ")}.` : ""} Runtime errors show under the app with their line.` };
  }
  return { ok: false, text: r.problems.map((p) => `Error${p.line ? ` (line ${p.line})` : ""}: ${p.message}`).join("\n") };
}

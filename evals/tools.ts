// The tools an agent has in bb, as the eval agent gets them: the same names, descriptions and
// parameters server.ts registers (tests/eval-score.test.ts keeps names and descriptions in step;
// arguments are checked against these schemas, as bb refuses a call that breaks them), answered from the
// case's fixtures instead of bb. iris_ask is answered with the picker's own starting values, pins
// and card inputs live in memory for one run, and load() reads the case's files.
import { ASK_DESCRIPTION, ASK_PARAMETERS } from "../core/ask";
import { cardsInMessage, planInputs, type CardRef } from "../core/cards";
import { formatReport } from "../core/check";
import { alertSyntaxError, checkAlert } from "../core/pin-alerts";
import { MAX_ALERT_WHEN, MAX_PINS, MAX_PIN_SOURCE, type Pin, cardFromFile, cardTitle, pinId, removePin, upsertPin, validPinId } from "../core/pins";
import { CardRuntime, compile, type LoadResult } from "../core/program";
import { docsFor, exampleFamilies, examplesForGroups } from "../core/prompt";
import { type ThreadFixtures, checkWithFiles, fixtureFile, isReactApp, preloadFor, reactReport } from "./fixtures";

const families = exampleFamilies();

export const TOOLS = [
  {
    name: "iris_docs",
    description: 'Returns every prop (type, default, meaning) and a working example for the Iris components you name; "React" gives the iris-react kit, "bb" the bb: live data shapes.',
    inputSchema: { type: "object", properties: { components: { type: "array", items: { type: "string", minLength: 1, maxLength: 40 }, minItems: 1, maxItems: 10, description: 'Component names, e.g. ["Chart", "Table"]' } }, required: ["components"], additionalProperties: false },
  },
  {
    name: "iris_examples",
    description: 'Returns working Iris examples for every component in the families you name; "Recipes" gives patterns that combine components and tools (a status card that follows a file, a Variants picker).',
    inputSchema: { type: "object", properties: { families: { type: "array", items: { type: "string", enum: [...families] }, minItems: 1, maxItems: 6, description: 'Component families, e.g. ["Planning", "Charts"]' } }, required: ["families"], additionalProperties: false },
  },
  {
    name: "iris_check",
    description:
      "Checks an ```iris block before you send it: syntax, unknown components or props, missing required props, files load() can't read, errors that only appear when an input moves to its ends, and a text outline of what the person will see. An ```iris-react module is compiled and its imports checked.",
    inputSchema: { type: "object", properties: { source: { type: "string", minLength: 1, maxLength: 200_000, description: "The block's content without the ``` lines (Iris markup or an iris-react module)" } }, required: ["source"], additionalProperties: false },
  },
  { name: "iris_ask", description: ASK_DESCRIPTION, inputSchema: ASK_PARAMETERS },
  {
    name: "iris_pin",
    description:
      "Pins a live Iris card beside this thread's conversation, where it stays in view and keeps refreshing while the chat scrolls on (a build, a fleet's status, a job). Give source (Iris markup) or file (a thread storage or workspace path holding the card, re-read every 3 s, so rewriting the file updates the pin). The card is checked first; one with errors isn't pinned. Pinning again with the same id replaces the pin; its alert stays unless you give a new one. At most 5 pins per thread.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", minLength: 1, maxLength: 100_000, description: "The card's Iris markup, without the ``` lines" },
        file: { type: "string", minLength: 1, maxLength: 2000, description: "A path such as $BB_THREAD_STORAGE/status.iris whose content is the card; the pin follows the file" },
        title: { type: "string", minLength: 1, maxLength: 120, description: "Shown above the pin; default the card's title" },
        id: { type: "string", minLength: 1, maxLength: 40, description: "Stable id (lowercase, digits, dashes); default from the title" },
        alert_when: { type: "string", minLength: 1, maxLength: 500, description: 'Alert the person when this Iris expression over the card\'s names turns true, e.g. build.state == "failed" (checked every 30 s: a mark on the pin, a toast, the thread marked unread; no phone push)' },
        alert_message: { type: "string", minLength: 1, maxLength: 200, description: "What the alert says; default the card's title" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "iris_unpin",
    description: "Unpins a card from beside this thread's conversation by its id, or every pin with all: true.",
    inputSchema: { type: "object", properties: { id: { type: "string", minLength: 1, maxLength: 40, description: "The pin's id, from iris_pins" }, all: { type: "boolean", description: "Unpin every card in this thread" } }, additionalProperties: false },
  },
  {
    name: "iris_pins",
    description: "Lists the cards pinned beside this thread's conversation: id, title, source or file, and who pinned each.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "iris_cards",
    description: "Lists this thread's Iris cards, newest last, with what the person set in each (slider values, picks, typed notes, stored values), so you can act on a card's state without asking.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "iris_card_set",
    description:
      "Sets inputs in one of this thread's Iris cards: a slider, a pick, a field, any <state> it declares. Name the card by its id from iris_cards (or its #) and give the values by state name; each keeps its type. The card is checked with the new values first, and an open card redraws with them. Use it to show the person a scenario in the card they already have instead of sending a new one.",
    inputSchema: {
      type: "object",
      properties: {
        card: { type: ["integer", "string"], description: 'The card\'s id from iris_cards ("<message>#<index>", stable) or its number' },
        values: { type: "object", description: 'Input values by state name, e.g. {"seats": 20, "plan": "Pro"}', additionalProperties: true },
      },
      required: ["card", "values"],
      additionalProperties: false,
    },
  },
] as const;

export const TOOL_NAMES = TOOLS.map((t) => t.name);

export interface ToolResult {
  text: string;
  isError?: boolean;
}

const pending = { load: () => new Promise<LoadResult>(() => undefined) };

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: readonly string[]; additionalProperties?: boolean; minLength?: number; maxLength?: number; minItems?: number; maxItems?: number; minimum?: number; maximum?: number; items?: Schema; enum?: readonly unknown[] };
const kindOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

/** Why the value breaks the tool's JSON Schema, as bb refuses such a call before the tool runs; null when it fits. */
export function schemaError(schema: Schema, value: unknown, at = "input"): string | null {
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const k = kindOf(value);
    if (!types.some((t) => t === k || (t === "number" && k === "integer"))) return `${at} must be ${types.join(" or ")}`;
  }
  if (schema.enum && !schema.enum.includes(value)) return `${at} must be one of ${schema.enum.join(", ")}`;
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${at} is shorter than ${schema.minLength} characters`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${at} is longer than ${schema.maxLength} characters`;
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return `${at} is below ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${at} is above ${schema.maximum}`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${at} needs at least ${schema.minItems} items`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${at} takes at most ${schema.maxItems} items`;
    if (schema.items) for (const [i, v] of value.entries()) {
      const e = schemaError(schema.items, v, `${at}[${i}]`);
      if (e) return e;
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (o[k] === undefined) return `${at}.${k} is required`;
    for (const [k, v] of Object.entries(o)) {
      const sub = schema.properties?.[k];
      if (!sub) {
        if (schema.additionalProperties === false) return `${at} has no parameter ${k}`;
        continue;
      }
      const e = schemaError(sub, v, `${at}.${k}`);
      if (e) return e;
    }
  }
  return null;
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** One run's tools over one thread: pins and card inputs change as the agent calls them. */
export function createTools(thread: ThreadFixtures) {
  let pins: Pin[] = thread.pins.map((p) => ({ ...p, by: p.by ?? "person", at: 0 }));
  const cards: { card: CardRef; n: number; inputs: Record<string, unknown> }[] = thread.messages
    .flatMap((m) => cardsInMessage(m.id, m.text).map((card) => ({ card, inputs: { ...m.inputs?.[String(card.index)] } })))
    .map((c, k) => ({ ...c, n: k + 1 }));

  async function checkText(source: string, saved?: Record<string, unknown>): Promise<ToolResult> {
    if (isReactApp(source)) {
      const r = await reactReport(source);
      return { text: r.text, isError: !r.ok };
    }
    const report = checkWithFiles(source, thread.files, saved);
    return { text: formatReport(report), isError: report.issues.some((i) => i.severity === "error") };
  }

  const pinList = () =>
    pins.length ? pins.map((p) => `- ${p.id}: "${p.title}", ${p.file ? `follows ${p.file}` : "card source"}, pinned by ${p.by === "agent" ? "the agent" : "the person"}${p.alert ? `, alerts when ${p.alert.when}` : ""}`).join("\n") : "No pinned cards in this thread.";
  const cardList = () =>
    cards.length ? cards.map((c) => `#${c.n} (id ${c.card.message}#${c.card.index}) "${c.card.title}" (${c.card.language})${Object.keys(c.inputs).length ? `: ${JSON.stringify(c.inputs)}` : ": nothing set"}`).join("\n") : "No Iris cards in this thread yet.";

  async function pin(args: Record<string, unknown>): Promise<ToolResult> {
    const source = str(args.source);
    const file = str(args.file);
    const id = str(args.id);
    const when = str(args.alert_when);
    if (Boolean(source) === Boolean(file)) return { text: "give the card's source or a file holding it, not both", isError: true };
    if (id !== undefined && !validPinId(id)) return { text: `"${id}" can't be a pin id: use lowercase letters, digits and dashes`, isError: true };
    if (when) {
      const bad = when.length > MAX_ALERT_WHEN ? `longer than ${MAX_ALERT_WHEN} characters` : alertSyntaxError(when);
      if (bad) return { text: `the alert condition "${when}" doesn't parse: ${bad}`, isError: true };
    }
    let body = source ?? "";
    if (file) {
      const content = fixtureFile(thread.files, file);
      if (content === undefined) return { text: `couldn't read ${file}: file not found`, isError: true };
      body = cardFromFile(content);
    }
    if (isReactApp(body)) return { text: "only ```iris cards can be pinned, not iris-react apps", isError: true };
    if (body.length > MAX_PIN_SOURCE) return { text: `the card is longer than ${MAX_PIN_SOURCE.toLocaleString("en-US")} characters; pin a file it loads its data from instead`, isError: true };
    const own = checkWithFiles(body, {}, undefined);
    if (!own.ok) return { text: `The card has errors, so it wasn't pinned. Fix them and pin again.\n${formatReport(own)}`, isError: true };
    const report = formatReport(checkWithFiles(body, thread.files));
    const title = str(args.title) ?? cardTitle(body, file ? file.replace(/^.*\//, "").replace(/\.[^.]+$/, "") : "Iris card");
    const pinIdValue = id ?? pinId(title, body);
    const old = pins.find((p) => p.id === pinIdValue);
    const alert = when ? { when, message: str(args.alert_message) } : old?.alert;
    const change = upsertPin(pins, { id: pinIdValue, title, ...(file ? { file } : { source: body }), by: "agent", at: Date.now(), ...(alert ? { alert } : {}) });
    if (!change.ok) return { text: change.error, isError: true };
    pins = change.pins;
    let alertText = "";
    if (alert) {
      const held = checkAlert(body, alert.when, preloadFor(body, thread.files));
      if (!held.ok) return { text: `the alert condition "${alert.when}" doesn't work on this card: ${held.error}`, isError: true };
      alertText = ` Iris checks "${alert.when}" every 30 seconds; when it turns true the person sees an alert on the pin, a toast in bb and the thread marked unread (no phone push), until they dismiss it.`;
    }
    const follows = file ? ` It re-reads ${file} every 3 seconds while it shows, so rewrite that file to update it.` : "";
    return { text: `${change.replaced ? "Replaced" : "Pinned"} "${title}" (id ${pinIdValue}) beside this thread's conversation, ${pins.length} of ${MAX_PINS} pins. The person sees it in the thread's right panel (Info tab, under Pinned cards), marked as pinned by the agent, with Unpin.${follows}${alertText}\n\n${report}` };
  }

  function cardSet(args: Record<string, unknown>): ToolResult {
    const which = args.card;
    const values = args.values && typeof args.values === "object" && !Array.isArray(args.values) ? (args.values as Record<string, unknown>) : null;
    if ((typeof which !== "number" && typeof which !== "string") || !values) return { text: "give card (its id or #) and values (an object of input names and values)", isError: true };
    // As bb does: a number is the card's #, a string its stable id "<message>#<index>".
    const c = cards.find((x) => (typeof which === "number" ? x.n === which : `${x.card.message}#${x.card.index}` === which.replace(/^#/, "")));
    if (!c) return { text: cards.length ? `No card ${typeof which === "number" ? `#${which}` : which} here.\n${cardList()}` : "No Iris cards in this thread yet.", isError: true };
    const plan = planInputs(c.card, c.inputs, values);
    if (!plan.ok) return { text: plan.error, isError: true };
    const own = checkWithFiles(c.card.source, {}, plan.next);
    if (!own.ok) return { text: `The card errors with those values, so nothing was set.\n${formatReport(own)}`, isError: true };
    c.inputs = plan.next;
    const report = formatReport(checkWithFiles(c.card.source, thread.files, plan.next));
    return { text: `${plan.changed.length ? `Set ${plan.changed.map((k) => `${k} = ${JSON.stringify(plan.next[k])}`).join(", ")}` : "Nothing changed"} in card #${c.n} "${c.card.title}". An open card redraws with it now; the person can still change it.\n\n${report}` };
  }

  return async function call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = TOOLS.find((t) => t.name === name);
    const invalid = tool ? schemaError(tool.inputSchema as Schema, args) : null;
    if (invalid) return { text: `Invalid arguments: ${invalid}`, isError: true };
    if (name === "iris_docs") return { text: docsFor((Array.isArray(args.components) ? args.components : []).map(String)) };
    if (name === "iris_examples") {
      const known = (Array.isArray(args.families) ? args.families : []).map(String).filter((f) => (families as string[]).includes(f));
      return known.length ? { text: examplesForGroups(known) } : { text: `Name one or more families: ${families.join(", ")}`, isError: true };
    }
    if (name === "iris_check") return checkText(String(args.source ?? ""));
    if (name === "iris_ask") {
      const source = str(args.source);
      const react = str(args.react);
      const given = [source, react, str(args.html)].filter(Boolean).length;
      if (given !== 1) return { text: "Pass exactly one of source, react or html", isError: true };
      if (source) {
        const report = checkWithFiles(source, {}, undefined);
        if (!report.ok) return { text: `The picker has errors; fix them and ask again.\n${formatReport(report)}`, isError: true };
        // The person submits what the picker starts with.
        const runtime = new CardRuntime(compile(source), pending);
        return { text: JSON.stringify({ outcome: "submitted", value: runtime.answers() }) };
      }
      if (react) {
        const r = await reactReport(react);
        if (!r.ok) return { text: `The picker app has errors; fix them and ask again.\n${r.text}`, isError: true };
      }
      return { text: JSON.stringify({ outcome: "submitted", value: null }) };
    }
    if (name === "iris_pin") return pin(args);
    if (name === "iris_unpin") {
      const id = str(args.id);
      if (!id && args.all !== true) return { text: "Name the pin's id, or pass all: true", isError: true };
      if (args.all === true) {
        const removed = pins.map((p) => p.id);
        pins = [];
        return removed.length ? { text: `Unpinned ${removed.join(", ")}.` } : { text: `No pin "${id}" here.\n${pinList()}`, isError: true };
      }
      const change = removePin(pins, id ?? "");
      if (!change.ok) return { text: `No pin "${id}" here.\n${pinList()}`, isError: true };
      pins = change.pins;
      return { text: `Unpinned ${id}.` };
    }
    if (name === "iris_pins") return { text: pinList() };
    if (name === "iris_cards") return { text: cardList() };
    if (name === "iris_card_set") return cardSet(args);
    return { text: `No tool ${name}`, isError: true };
  };
}

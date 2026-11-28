// The agent tools and which threads get them. Each tool's parameters go to bb as small plain JSON
// Schema (what models read, so every byte counts in every session) and the tool validates its input
// with zod itself: bounds live in the zod schema, not repeated in the JSON one. bb never converts a
// zod schema from this plugin inside its own long-running process, where zod's shared global
// registry can outlive a broken plugin generation and fail reloads.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { ASK_DESCRIPTION, ASK_PARAMETERS, askLabels } from "../core/ask";
import { ASK_INSTRUCTIONS, CODE_WORK_INSTRUCTIONS, docsFor, exampleFamilies, examplesForGroups, indexSections, mainInstructions, type Stance } from "../core/prompt";
import { check, formatReport } from "../core/check";
import type { Cards } from "./cards";
import { cardList, setText } from "./cards";
import type { Checks } from "./checks";
import { pendingLoad } from "./checks";
import type { Pins } from "./pins";
import { pinList, pinnedText } from "./pins";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
type ToolContext = { threadId?: string | null; signal?: AbortSignal };

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

/** A tool's input parsed by its zod schema, or the tool's own error naming each bad field. */
function validated<S extends z.ZodType>(schema: S, run: (input: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>) {
  return async (input: unknown, ctx: ToolContext): Promise<ToolResult> => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return text(`Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`, true);
    return run(parsed.data, ctx);
  };
}

/** A JSON Schema object of the given properties, nothing else allowed. */
const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

/** Which threads learn Iris; read on every thread start, so a settings change applies to the next one. */
export interface Rollout {
  workers: boolean;
  trialOnly: boolean;
  skipPlugins: Set<string>;
}

export const TOOL_NAMES = ["iris_check", "iris_ask", "iris_docs", "iris_examples", "iris_pin", "iris_unpin", "iris_pins", "iris_cards", "iris_card_set"];

const CHECK_PARAMS = z.object({ source: z.string().min(1).max(200_000) });
const DOCS_PARAMS = z.object({ components: z.array(z.string().min(1).max(40)).min(1).max(10) });
const EXAMPLES_PARAMS = z.object({ families: z.array(z.string().min(1).max(40)).min(1).max(6) });
export const ASK_PARAMS = z
  .object({
    title: z.string().min(1).max(120),
    source: z.string().max(100_000).optional(),
    html: z.string().max(400_000).optional(),
    react: z.string().max(200_000).optional(),
    timeoutMinutes: z.number().int().min(1).max(10_080).optional(),
  })
  .refine((v) => [v.source, v.html, v.react].filter(Boolean).length === 1, { message: "Pass exactly one of source, react or html" });
const PIN_PARAMS = z
  .object({
    source: z.string().min(1).max(100_000).optional(),
    file: z.string().min(1).max(2000).optional(),
    title: z.string().min(1).max(120).optional(),
    id: z.string().min(1).max(40).optional(),
    alert_when: z.string().min(1).max(500).optional(),
    alert_message: z.string().min(1).max(200).optional(),
  })
  .strict();
const UNPIN_PARAMS = z.object({ id: z.string().min(1).max(40).optional(), all: z.boolean().optional() }).strict();
const SET_PARAMS = z.object({ card: z.union([z.number().int().min(1), z.string().min(1).max(200)]), values: z.record(z.string(), z.unknown()) }).strict();

function summarize(value: unknown): string {
  try {
    const t = JSON.stringify(value);
    return t.length > 400 ? `${t.slice(0, 397)}...` : t;
  } catch {
    return "";
  }
}

export function registerTools(bb: BbPluginApi, deps: { stance: Stance; rollout: () => Rollout; checks: Checks; pins: Pins; cards: Cards }) {
  const { checks, pins, cards } = deps;
  const [docsIndex, examplesIndex] = indexSections();
  const families = exampleFamilies();
  const inThread = (ctx: ToolContext): ctx is ToolContext & { threadId: string } => Boolean(ctx.threadId);
  const noThread = (name: string) => text(`${name} works only inside a thread`, true);

  bb.agents.registerTool({
    name: "iris_check",
    description: "Checks an ```iris block before you send it (syntax, components, props, load() files, inputs at their ends) and outlines what the person will see; compiles an ```iris-react module.",
    instructions: mainInstructions(deps.stance),
    parameters: object({ source: str("The block without its ``` lines") }, ["source"]),
    presentation: { label: { pending: "Checking Iris card", completed: "Checked Iris card" }, suppress: true },
    execute: validated(CHECK_PARAMS, async ({ source }, ctx) => {
      const r = await checks.checkSource(source, ctx.threadId ?? null);
      return text(r.text, !r.ok);
    }),
  });

  bb.agents.registerTool({
    name: "iris_docs",
    description: 'Every prop (type, default, meaning) and a working example for the Iris components you name; "React" gives the iris-react kit, "bb" the bb: data shapes.',
    instructions: docsIndex.text,
    parameters: object({ components: { type: "array", items: { type: "string" }, description: 'e.g. ["Chart", "Table"]' } }, ["components"]),
    presentation: { label: { pending: "Reading Iris docs", completed: "Read Iris docs" }, suppress: true },
    execute: validated(DOCS_PARAMS, async ({ components }) => text(docsFor(components))),
  });

  bb.agents.registerTool({
    name: "iris_examples",
    description: 'Working examples for whole component families (the index headings); "Recipes" for patterns that combine them.',
    instructions: examplesIndex.text,
    parameters: object({ families: { type: "array", items: { type: "string" }, description: 'e.g. ["Planning", "Charts"]' } }, ["families"]),
    presentation: { label: { pending: "Reading Iris examples", completed: "Read Iris examples" }, suppress: true },
    execute: validated(EXAMPLES_PARAMS, async ({ families: asked }) => {
      // Families match without regard to case; an unknown one is named back with the list.
      const known = asked.map((f) => families.find((x) => x.toLowerCase() === f.trim().toLowerCase())).filter((f): f is string => Boolean(f));
      if (!known.length) return text(`Name one or more families: ${families.join(", ")}`, true);
      const unknown = asked.filter((f) => !families.some((x) => x.toLowerCase() === f.trim().toLowerCase()));
      return text(`${examplesForGroups([...new Set(known)])}${unknown.length ? `\n\nNot a family: ${unknown.join(", ")}. Families: ${families.join(", ")}` : ""}`);
    }),
  });

  bb.agents.registerTool({
    name: "iris_ask",
    description: ASK_DESCRIPTION,
    instructions: ASK_INSTRUCTIONS,
    parameters: ASK_PARAMETERS,
    presentation: { label: { pending: "Waiting for your answer", completed: "Answered" } },
    execute: validated(ASK_PARAMS, async ({ title, source, html, react, timeoutMinutes }, ctx) => {
      if (source) {
        // A picker may load() a file or feed: those stay pending here, as in a pin's check, so only
        // the picker's own markup can refuse it.
        const report = check(source, { load: pendingLoad });
        if (!report.ok) return text(`The picker has errors; fix them and ask again.\n${formatReport(report)}`, true);
      }
      if (react) {
        const r = await checks.checkReact(react);
        if (!r.ok) return text(`The picker app has errors; fix them and ask again.\n${r.text}`, true);
      }
      if (!ctx.threadId) return noThread("iris_ask");
      const result = await bb.ui.requestInput(
        {
          threadId: ctx.threadId,
          rendererId: "iris-ask",
          title,
          payload: source ? { title, source } : react ? { title, react } : { title, html: html ?? "" },
          timeoutMs: (timeoutMinutes ?? 60) * 60_000,
          presentation: { label: askLabels(title) },
          describeSubmission: (value) => ({ title: askLabels(title).completed, detail: summarize(value) }),
        },
        { signal: ctx.signal },
      );
      return text(JSON.stringify(result));
    }),
  });

  // ---------- pin tools: the thread's own pins only ----------

  bb.agents.registerTool({
    name: "iris_pin",
    description: "Pins a live Iris card beside this thread's chat, where it stays in view (a build, a job, a status). Give source, or a file it re-reads every 3 s. Checked first; the same id replaces a pin; at most 5.",
    parameters: object({
      source: str("Iris markup"),
      file: str("e.g. $BB_THREAD_STORAGE/status.iris"),
      title: { type: "string" },
      id: str("a-z, 0-9, dashes"),
      alert_when: str('Alerts the person when this turns true, e.g. build.state == "failed"'),
      alert_message: { type: "string" },
    }),
    presentation: { label: { pending: "Pinning a card", completed: "Pinned a card" } },
    execute: validated(PIN_PARAMS, async (input, ctx) => {
      if (!inThread(ctx)) return noThread("iris_pin");
      const { alert_when, alert_message, ...rest } = input;
      const r = await pins.pinCard(ctx.threadId, { ...rest, by: "agent", ...(alert_when ? { alert: { when: alert_when, message: alert_message } } : {}) });
      if (!r.ok) return text(r.error, true);
      return text(pinnedText(r, (await pins.readPins(ctx.threadId)).length));
    }),
  });

  bb.agents.registerTool({
    name: "iris_unpin",
    description: "Unpins a card from beside this thread's chat by its id, or every pin with all: true.",
    parameters: object({ id: { type: "string" }, all: { type: "boolean" } }),
    presentation: { label: { pending: "Unpinning", completed: "Unpinned" } },
    execute: validated(UNPIN_PARAMS, async ({ id, all }, ctx) => {
      if (!inThread(ctx)) return noThread("iris_unpin");
      if (!id && !all) return text("Name the pin's id, or pass all: true", true);
      const r = await pins.unpinCards(ctx.threadId, id, all === true);
      return r.ok ? text(`Unpinned ${r.removed.join(", ")}.`) : text(`No pin "${id}" here.\n${pinList(await pins.readPins(ctx.threadId))}`, true);
    }),
  });

  bb.agents.registerTool({
    name: "iris_pins",
    description: "Lists the cards pinned beside this thread's chat, with their ids.",
    parameters: object({}),
    presentation: { label: { pending: "Reading pins", completed: "Read pins" }, suppress: true },
    async execute(_input: unknown, ctx: ToolContext) {
      if (!inThread(ctx)) return noThread("iris_pins");
      return text(pinList(await pins.readPins(ctx.threadId)));
    },
  });

  bb.agents.registerTool({
    name: "iris_cards",
    description: "Lists this thread's Iris cards, newest last, with what the person set in each (sliders, picks, notes).",
    parameters: object({}),
    presentation: { label: { pending: "Reading cards", completed: "Read cards" }, suppress: true },
    async execute(_input: unknown, ctx: ToolContext) {
      if (!inThread(ctx)) return noThread("iris_cards");
      return text(cardList(await cards.threadCards(ctx.threadId)));
    },
  });

  bb.agents.registerTool({
    name: "iris_card_set",
    description: "Sets <state> inputs in one of this thread's Iris cards, to show a scenario in the card the person has; values keep their types. Checked first; an open card redraws.",
    parameters: object({ card: { type: ["string", "integer"], description: "Its id from iris_cards" }, values: { type: "object", description: 'e.g. {"seats": 20}' } }, ["card", "values"]),
    presentation: { label: { pending: "Setting a card's inputs", completed: "Set a card's inputs" } },
    execute: validated(SET_PARAMS, async ({ card, values }, ctx) => {
      if (!inThread(ctx)) return noThread("iris_card_set");
      const r = await cards.setCardInputs(ctx.threadId, card, values);
      return r.ok ? text(setText(r)) : text(r.error, true);
    }),
  });

  // ---------- which threads learn Iris ----------
  // Every top-level thread is one a person reads, whoever started it (the person, a side chat, or a
  // plugin that runs its own top-level threads). Child threads spawned by agents stay off unless the
  // workers setting is on or the thread's Iris metadata says audience "person". The code-work
  // section rides along as this resolution's own instructions, so nothing is kept per thread.
  bb.agents.configure((context) => {
    const { workers, trialOnly, skipPlugins } = deps.rollout();
    const trial = context.pluginMetadata?.iris === "trial";
    const audience = context.pluginMetadata?.audience;
    const skipped = context.origin.pluginId !== null && skipPlugins.has(context.origin.pluginId);
    const forPerson = trial || audience === "person" || (context.thread.parentThreadId === null && audience !== "agent" && !skipped);
    if ((trialOnly && !trial) || (!forPerson && !workers)) return { tools: [], skills: [] };
    return { tools: TOOL_NAMES, skills: [], instructions: CODE_WORK_INSTRUCTIONS };
  });
}

// Iris backend, the plugin's entry point: settings, then the parts in server/ wired together.
// files.ts reads what load(), Snippet and the players ask for; state.ts keeps cards' saved state;
// checks.ts checks a card as the person will meet it; pins.ts and cards.ts are the thread's pinned
// and posted cards; tools.ts the agent tools and instructions; cli.ts `bb iris`; chunks.ts serves
// the frontend's on-demand chunks.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { CATALOG } from "./core/catalog";
import type { Stance } from "./core/prompt";
import { ASK_TIMEOUTS, DEFAULT_ASK_TIMEOUT } from "./core/ask";
import { cardsContract, pinsContract } from "./shared/pins-rpc";
import { createProjectSource } from "./project-source";
import { createBbSource } from "./bb-source";
import { WEB_MIGRATIONS, createWebSource } from "./web-source";
import { createFiles } from "./server/files";
import { createState } from "./server/state";
import { createChecks } from "./server/checks";
import { createPins } from "./server/pins";
import { createCards } from "./server/cards";
import { serveChunks } from "./server/chunks";
import { registerRpc } from "./server/rpc";
import { registerTools, type Rollout } from "./server/tools";
import { cliSpec } from "./server/cli";

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    stance: {
      type: "select",
      label: "How often agents draw",
      description: "Eager: agents show anything that can be shown. Balanced: UI only where it reads better than prose. Applies after a plugin reload.",
      options: ["eager", "balanced"],
      experimental_optionLabels: { eager: "Eager", balanced: "Balanced" },
      default: "eager",
    },
    rollout: {
      type: "select",
      label: "Where agents learn Iris",
      description: "Everywhere: every top-level thread, whoever started it (a person, a side chat or a plugin). Trial: only threads started with `bb iris try`, for testing next to another UI plugin.",
      options: ["everywhere", "trial"],
      experimental_optionLabels: { everywhere: "Everywhere", trial: "Trial threads only" },
      default: "everywhere",
    },
    workers: {
      type: "boolean",
      label: "Teach agent-spawned threads too",
      description: "Off: only top-level threads learn Iris; threads that agents spawn under them do not, which saves about 3,500 tokens of instructions in every worker session.",
      default: false,
    },
    skipPlugins: {
      type: "string",
      label: "Plugins whose threads skip Iris",
      description: "Plugin ids, comma-separated, whose own top-level threads don't learn Iris (helper threads no person reads). Empty: every top-level thread learns it.",
      default: "",
    },
    webLookups: {
      type: "boolean",
      label: "Web lookups",
      description: "Maps, place search and photos, fetched by Iris's server from OpenStreetMap, Photon and Wikimedia Commons and cached here. Off: Iris makes no web requests, maps show only their list of places and photos stay hidden.",
      default: true,
    },
    askTimeout: {
      type: "select",
      label: "Ask timeout",
      description: "How long an iris_ask picker waits for your answer when the agent doesn't set its own timeout.",
      options: Object.keys(ASK_TIMEOUTS),
      default: DEFAULT_ASK_TIMEOUT,
    },
  });
  const initial = await settings.get();
  const stance = (initial.stance === "balanced" ? "balanced" : "eager") as Stance;
  // Who learns Iris is read at every thread start, so a change applies to the next thread without a reload.
  const rolloutOf = (v: { workers?: unknown; rollout?: unknown; skipPlugins?: unknown }): Rollout => ({
    workers: v.workers === true,
    trialOnly: v.rollout === "trial",
    skipPlugins: new Set(String(v.skipPlugins ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
  });
  let rollout = rolloutOf(initial);
  let webLookups = initial.webLookups !== false;
  settings.onChange((next) => {
    webLookups = next.webLookups !== false;
    rollout = rolloutOf(next);
  });

  const files = createFiles(bb);
  const state = createState(bb.storage.kv);
  serveChunks(bb);

  const project = createProjectSource(bb);
  const bbData = createBbSource(bb, project);
  const db = bb.storage.database();
  bb.storage.migrate(db, WEB_MIGRATIONS);
  const web = createWebSource({ db, enabled: () => webLookups });

  registerRpc(bb, { files, state, project, bbData, web, webLookups: () => webLookups });

  const checks = createChecks({ bb, files, bbData });
  const pins = createPins({ bb, files, checks });
  const cards = createCards({ bb, checks });
  pins.startAlerts();

  bb.rpc.register(
    cardsContract,
    {
      "cards.list": async ({ threadId }) => ({ cards: await cards.threadCards(threadId) }),
      "cards.set": ({ threadId, card, values }) => cards.setCardInputs(threadId, card, values),
    },
    { experimental_discoverable: true, experimental_description: "Iris: the thread's cards, what the person set in them, and setting their inputs." },
  );

  bb.rpc.register(
    pinsContract,
    {
      "pins.list": async ({ threadId }) => ({ pins: await pins.readPins(threadId) }),
      "pins.set": ({ threadId, id, title, source, file, by, alert }) => pins.pinCard(threadId, { id, title, source, file, by: by ?? "agent", alert }),
      "pins.ack": ({ threadId, id }) => pins.ackAlerts(threadId, id),
      "pins.all": async () => ({ threads: await pins.allPins() }),
      "pins.remove": ({ threadId, id, all }) => pins.unpinCards(threadId, id, all === true),
    },
    { experimental_discoverable: true, experimental_description: "Iris: the live cards pinned beside a thread's conversation." },
  );

  // A dev copy installed under another id (bb-plugin-iris-dev-*) gets its own gallery and fence
  // language but never registers agent tools or instructions, so it can't collide with the live Iris.
  bb.cli.register(cliSpec(bb, { files, checks, pins, cards }));
  if (bb.pluginId !== "iris") {
    bb.log.info(`Iris dev instance ${bb.pluginId}: no agent tools or instructions`);
    return;
  }

  registerTools(bb, { stance, rollout: () => rollout, askTimeout: async () => (await settings.get()).askTimeout, checks, pins, cards });
  bb.log.info(`Iris loaded: ${CATALOG.length} components, stance ${stance}`);
}

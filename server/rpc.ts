// The RPCs Iris's own frontend calls. They read a thread's files and saved card state, so they
// answer clients (the app, the bb CLI) and Iris itself, never another plugin: those use the
// discoverable pins.* and cards.* RPCs.
import { experimental_PluginRpcRefusal, type BbPluginApi } from "@get-bb/plugin-sdk";
import { failure, parseChangesTarget, parsePathFilter, parseThreadIds } from "../core/project";
import type { ProjectSource } from "../project-source";
import { rpcContract } from "../shared/rpc";
import type { createWebSource } from "../web-source";
import { MAX_LIST_FILES, type Files } from "./files";
import type { createState } from "./state";

type Caller = { experimental_caller?: { kind: "plugin"; pluginId: string } | { kind: "client" } } | undefined;

/** Each handler, refusing calls from any other plugin. */
export function ownCallersOnly<H extends Record<string, (input: never, ctx: never) => unknown>>(pluginId: string, handlers: H): H {
  const out: Record<string, (input: never, ctx: never) => unknown> = {};
  for (const [name, handler] of Object.entries(handlers)) {
    out[name] = (input, ctx) => {
      const caller = (ctx as Caller)?.experimental_caller;
      if (caller?.kind === "plugin" && caller.pluginId !== pluginId) throw new experimental_PluginRpcRefusal({ code: "forbidden", message: `${name} answers Iris's own views; other plugins read pins and cards through pins.* and cards.*` });
      return handler(input, ctx);
    };
  }
  return out as H;
}

export function registerRpc(
  bb: BbPluginApi,
  deps: {
    files: Files;
    state: ReturnType<typeof createState>;
    project: ProjectSource;
    bbData: { read(threadId: string | null, spec: string): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> };
    web: ReturnType<typeof createWebSource>;
    webLookups: () => boolean;
  },
) {
  const { files, state, project, bbData, web } = deps;
  type Handlers = Parameters<typeof bb.rpc.register<typeof rpcContract>>[1];
  const handlers: Handlers = {
      load_file: ({ threadId, path: p, raw, tail }, ctx) => files.loadFile(threadId, p, raw === true, tail === true, ctx?.experimental_signal),
      bb_data: ({ threadId, spec }) => bbData.read(threadId, spec),
      load_image: ({ threadId, path: p }) => files.loadImage(threadId, p),
      load_model: ({ threadId, path: p }) => files.loadModel(threadId, p),
      file_url: ({ threadId, path: p }) => files.fileUrl(threadId, p),
      folder_files: ({ threadId, path: p, limit }) => files.folderFiles(threadId, p, Math.min(MAX_LIST_FILES, limit ?? 400)),
      async thread_info({ threadId }) {
        try {
          const r = await files.threadRoots(threadId);
          return { environmentId: r.environmentId, hostId: r.workspace?.hostId ?? r.storage?.hostId ?? null, workspacePath: r.workspace?.path ?? null, storagePath: r.storage?.path ?? null };
        } catch {
          return { environmentId: null, hostId: null, workspacePath: null, storagePath: null };
        }
      },
      state_get: ({ key }) => state.get(key),
      state_set: ({ key, state: value }) => state.set(key, value),
      async project_changes({ threadId, target, paths }) {
        const t = parseChangesTarget(target);
        if (!t.ok) return failure("invalid", t.error);
        const p = parsePathFilter(paths);
        if (!p.ok) return failure("invalid", p.error);
        return project.changes(threadId, t.value, p.value);
      },
      async project_patch({ threadId, target, path: file, revision }) {
        const t = parseChangesTarget(target);
        if (!t.ok) return failure("invalid", t.error);
        return project.patch(threadId, t.value, file, revision);
      },
      project_commits: ({ threadId }) => project.commits(threadId),
      project_pull_request: ({ threadId }) => project.pullRequest(threadId),
      project_environments: ({ threadId }) => project.environments(threadId),
      async project_threads({ threadId, ids }) {
        const parsed = parseThreadIds(ids);
        if (!parsed.ok) return failure("invalid", parsed.error);
        return project.threads(threadId, parsed.value);
      },
      web_status: () => ({ enabled: deps.webLookups() }),
      map_tile: ({ z, x, y }) => web.tile(z, x, y),
      geocode: ({ queries }, ctx) => web.geocode(queries, ctx?.experimental_signal),
      photo_search: ({ query, width }) => web.photo(query, width),
  };
  bb.rpc.register(rpcContract, ownCallersOnly(bb.pluginId, handlers));
}

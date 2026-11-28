// Checks on what an iris-app or iris-react page posts to the parent. A page is
// untrusted: anything that isn't exactly the expected shape and size is dropped.

/** Longest text a page may insert or copy, and longest link it may open. */
const MAX_INSERT = 20_000;
const MAX_URL = 2048;
/** Most bytes of localStorage a page keeps with its card, and most keys. */
const MAX_STORAGE = 200_000;
const MAX_STORAGE_KEYS = 1000;

/** A page's insert, copy or openUrl request, checked: one string argument within its limit. */
export function pageAction(data: unknown): { kind: "insert" | "copy" | "openUrl"; text: string } | null {
  if (!data || typeof data !== "object") return null;
  const { kind, args } = data as { kind?: unknown; args?: unknown };
  if (kind !== "insert" && kind !== "copy" && kind !== "openUrl") return null;
  const text = Array.isArray(args) ? args[0] : undefined;
  if (typeof text !== "string" || !text) return null;
  if (text.length > (kind === "openUrl" ? MAX_URL : MAX_INSERT)) return null;
  return { kind, text };
}

/** A page's localStorage snapshot, checked: a plain object of strings within the size limits. */
export function pageStorage(data: unknown): Record<string, string> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const out: Record<string, string> = {};
  let size = 2;
  let keys = 0;
  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== "string" || ++keys > MAX_STORAGE_KEYS) return null;
    size += k.length + v.length + 6;
    if (size > MAX_STORAGE) return null;
    out[k] = v;
  }
  return out;
}

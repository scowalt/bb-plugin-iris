// The site's hash routes, page titles, share links and keyboard steps: plain functions with no
// React or DOM, so tests cover them directly.
import { MAX_LINK_SOURCE, decode, encode } from "../shared/playground";

export type Route =
  | { page: "home" }
  /** name: a component's gallery id, or "" for the overview. The gallery checks that it exists. */
  | { page: "components"; name: string }
  | { page: "play"; shared: string | null; badLink: boolean };

export const SITE_TITLE = "Iris: live, interactive UI for bb chat";

/** #/, #/components, #/components/Chart, #/Chart and #/play?c=<code>. */
export function parseRoute(hash: string): Route {
  const route = hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  if (!route) return { page: "home" };
  if (/^play(\?|$)/i.test(route)) {
    const code = new URLSearchParams(route.split("?")[1] ?? "").get("c");
    const shared = code ? decode(code) : null;
    return { page: "play", shared: shared || null, badLink: Boolean(code) && !shared };
  }
  const sub = route.replace(/^components\/?/i, "");
  const first = sub.split("/")[0] ?? "";
  try {
    return { page: "components", name: decodeURIComponent(first) };
  } catch {
    return { page: "components", name: first };
  }
}

/** The tab title for a route, so history and bookmarks name the page. */
export function routeTitle(route: Route): string {
  if (route.page === "home") return SITE_TITLE;
  if (route.page === "play") return "Playground | Iris";
  if (!route.name) return "Components | Iris";
  return `${route.name.replace(/^react-/i, "").slice(0, 60)} | Iris components`;
}

export type ShareLink = { ok: true; url: string } | { ok: false; length: number; max: number };

/** A link that opens this markup in the playground, or how far it is over the limit a link carries. */
export function shareLink(base: string, source: string): ShareLink {
  if (source.length > MAX_LINK_SOURCE) return { ok: false, length: source.length, max: MAX_LINK_SOURCE };
  return { ok: true, url: `${base}#/play?c=${encode(source)}` };
}

/**
 * Where an arrow key moves in a row of tabs or radios: next and previous wrap, Home and End jump.
 * Null for any other key.
 */
export function stepIndex(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
  if (!step) return null;
  return (((at + step) % count) + count) % count;
}

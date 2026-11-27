// A web URL a card loads (an image, a video, a PDF) must be written out in the block: one
// built from data (a file, a plugin feed) would send that data to another server just by
// rendering. The views refuse such a URL and check() fails it, through builtWebUrl().

/** Every complete string literal in a block ("...", '...', `...` without ${}), and quoted attribute values. */
const literalCache = new Map<string, Set<string>>();
export function literalStrings(source: string): Set<string> {
  let set = literalCache.get(source);
  if (!set) {
    set = new Set<string>();
    for (const body of stringLiterals(source)) {
      set.add(body);
      // The same literal with its escapes read (\u0041, \/), as the interpreter would.
      try {
        set.add(JSON.parse(`"${body.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`));
      } catch {
        // Not a JSON-compatible escape: the literal as written is enough.
      }
    }
    if (literalCache.size > 200) literalCache.clear();
    literalCache.set(source, set);
  }
  return set;
}

const LINE_END = /[\n\r\u2028\u2029]/;

/**
 * The bodies of every complete "...", '...' and `...` literal (a template without $), in order.
 * One pass with no backtracking: a regular expression over a long run of escaped quotes took
 * seconds. Same answers as /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\$]|\\.)*)`/g:
 * a literal that never closes on its line (or, for a template, before a $ or the end) is skipped,
 * and so is every later opening of that quote inside it, since each would stop at the same place.
 */
export function stringLiterals(source: string): string[] {
  const out: string[] = [];
  const failedUntil: Record<string, number> = { '"': -1, "'": -1, "`": -1 };
  const n = source.length;
  let i = 0;
  while (i < n) {
    const q = source[i];
    if ((q !== '"' && q !== "'" && q !== "`") || i < failedUntil[q]) {
      i++;
      continue;
    }
    let j = i + 1;
    let closed = false;
    while (j < n) {
      const c = source[j];
      if (c === q) {
        closed = true;
        break;
      }
      if (c === "\\") {
        // An escape takes the next character, except a line end (a regex dot doesn't match one).
        if (j + 1 >= n || LINE_END.test(source[j + 1])) break;
        j += 2;
        continue;
      }
      if (q === "`" ? c === "$" : c === "\n") break;
      j++;
    }
    if (closed) {
      out.push(source.slice(i + 1, j));
      i = j + 1;
    } else {
      failedUntil[q] = j;
      i++;
    }
  }
  return out;
}

export const BUILT_WEB_URL = "a web image or file must be written out in full in the block, not built from data";

/** True for an https URL that no literal in the block spells out. */
export function builtWebUrl(src: string, source: string): boolean {
  return /^https:\/\//.test(src) && !literalStrings(source).has(src);
}

/** The built web URLs among a component's props: any `src`, as a prop or a field of its items. */
export function builtWebSources(props: Record<string, unknown>, source: string): string[] {
  const found: string[] = [];
  const visit = (v: unknown, key: string, depth: number) => {
    if (typeof v === "string") {
      if (key === "src" && builtWebUrl(v, source)) found.push(v);
    } else if (depth < 3 && Array.isArray(v)) v.forEach((x) => visit(x, key, depth + 1));
    else if (depth < 3 && v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) for (const [k, x] of Object.entries(v)) visit(x, k, depth + 1);
  };
  for (const [k, v] of Object.entries(props)) visit(v, k, 0);
  return found;
}

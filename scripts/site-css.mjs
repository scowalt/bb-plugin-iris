// Trims bb's captured base stylesheet for the playground site.
//   utilities:  bb's desktop utility classes. The site's own markup and every Iris view draw
//               with iris.css (Iris's utilities, compiled by bb) and site/site.css, so these
//               only weigh on first paint.
//   properties: Tailwind's variable defaults, which bb.css only sets inside an @supports that
//               leaves Safari out. site/site.css sets them for every browser instead.

/**
 * Empties each top-level `@layer <name> { ... }` block, matching braces outside strings and comments.
 * An `@layer <name>;` statement stays in its place: cascade layers rank by first appearance, so
 * the layer keeps its rank when a later stylesheet (iris.css, site.css) fills it.
 */
export function dropLayers(css, names) {
  let out = css;
  for (const name of names) {
    for (;;) {
      const start = out.search(new RegExp(`(^|\\n)@layer ${name} \\{`));
      if (start < 0) break;
      const open = out.indexOf("{", start);
      const end = closingBrace(out, open);
      if (end < 0) throw new Error(`unbalanced @layer ${name} block`);
      const lead = out[start] === "\n" ? "\n" : "";
      out = `${out.slice(0, start)}${lead}@layer ${name};${out.slice(end + 1)}`;
    }
  }
  return out;
}

function closingBrace(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === "\\") i++;
    else if (c === '"' || c === "'") {
      for (i++; i < css.length && css[i] !== c; i++) if (css[i] === "\\") i++;
    } else if (c === "/" && css[i + 1] === "*") {
      i = css.indexOf("*/", i + 2);
      if (i < 0) return -1;
      i++;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

export const SITE_DROPPED_LAYERS = ["utilities", "properties"];

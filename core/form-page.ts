// An iris_ask page that is only a form draws better as Iris markup: native in every bb client,
// and themed. This spots such a page conservatively: anything it doesn't know (canvas, svg, img,
// a range or color input, a script that draws) lets the page through.

/** Tags a plain form page is made of. */
const PLAIN_TAGS = new Set([
  "html", "head", "body", "meta", "title", "style", "script", "form", "fieldset", "legend", "label", "input", "textarea", "select", "option", "optgroup", "button",
  "div", "span", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "b", "strong", "i", "em", "small", "ul", "ol", "li", "main", "section", "header", "footer",
]);
const PLAIN_INPUTS = new Set(["radio", "checkbox", "text", "email", "number", "search", "url", "tel", "submit", "button", "reset", "hidden"]);
const CONTROLS = new Set(["input", "textarea", "select"]);
/** What a script would use to draw or build its own UI. */
const DRAWS = /canvas|getContext|svg|createElement|innerHTML|outerHTML|insertAdjacent|appendChild|append\(|replaceChildren|requestAnimationFrame|animate\(|\.style\b|classList/;

/** True when the page holds form controls and nothing else custom. */
export function isFormOnlyPage(html: string): boolean {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  if (scripts.some((s) => DRAWS.test(s))) return false;
  const body = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  let controls = 0;
  for (const m of body.matchAll(/<([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const tag = m[1].toLowerCase();
    if (!PLAIN_TAGS.has(tag)) return false;
    if (tag === "input") {
      const type = /\btype\s*=\s*["']?([\w-]+)/i.exec(m[2])?.[1].toLowerCase() ?? "text";
      if (!PLAIN_INPUTS.has(type)) return false;
      if (type !== "hidden" && type !== "submit" && type !== "button" && type !== "reset") controls++;
    } else if (CONTROLS.has(tag)) controls++;
  }
  return controls > 0;
}

export const FORM_PAGE_ERROR = `This page is only a form, so draw it with \`source\` instead of \`html\`: Iris markup renders native, themed controls in every bb client. Use <state> for each answer, then Radio (one choice), Checklist (several), Select (a dropdown), Input (a line of text), TextArea (notes) and <Submit />. Example source:
<state pick="patch" notes="" />
<Radio bind="pick" label="Which approach?" options={[{ value: "patch", label: "Patch the parser" }, { value: "rewrite", label: "Rewrite the module" }]} />
<TextArea bind="notes" label="Notes (optional)" />
<Submit />
Keep \`html\` and \`react\` for custom visuals, such as a canvas or a chart to click on.`;

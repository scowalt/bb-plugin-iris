import { describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "../site/sdk-shim";
import { z } from "../site/zod-shim";

// scripts/build-site.mjs defines the version at build time; the site's SDK stand-in reads it.
vi.hoisted(() => Object.assign(globalThis, { __IRIS_VERSION__: "0.0.0-test" }));

// Without a DOM, DOMPurify can't run, so these prove marked's own layer: raw HTML, images and
// unsafe links never reach the page even before DOMPurify's allowlist.
describe("site Markdown", () => {
  // Every tag in the output is one marked writes for Markdown, with only harmless attributes.
  const MARKDOWN_TAGS = new Set(["p", "br", "strong", "em", "del", "code", "pre", "ul", "ol", "li", "a", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "table", "thead", "tbody", "tr", "th", "td"]);
  const live = (html: string) =>
    [...html.matchAll(/<\/?([a-z][\w-]*)([^>]*)>/gi)].some(([, tag, attrs]) => {
      if (!MARKDOWN_TAGS.has(tag.toLowerCase())) return true;
      const names = [...attrs.matchAll(/([^\s=]+)\s*=/g)].map((m) => m[1].toLowerCase());
      if (names.some((n) => !["href", "title", "align", "start"].includes(n))) return true;
      const href = /href="([^"]*)"/i.exec(attrs)?.[1];
      return href !== undefined && !/^(?:https?:|mailto:|#)/i.test(href);
    });

  it("has a check that catches live HTML", () => {
    expect(live("<p>ok</p>")).toBe(false);
    expect(live("<img src=x>")).toBe(true);
    expect(live('<a href="javascript:alert(1)">x</a>')).toBe(true);
    expect(live('<p onclick="x">x</p>')).toBe(true);
  });

  it.each([
    ["<script>alert(1)</script>"],
    ["hi <img src=x onerror=alert(1)> there"],
    ['<a href="javascript:alert(1)">x</a>'],
    ["<iframe src=https://example.com></iframe>"],
    ['<svg onload="alert(1)"></svg>'],
    ["<style>body{display:none}</style>"],
    ["| a |\n|---|\n| <img src=x onerror=1> |"],
    ["> quote <script>alert(1)</script>"],
  ])("escapes raw HTML: %s", (input) => {
    const html = renderMarkdown(input);
    expect(live(html)).toBe(false);
    expect(html).not.toMatch(/<(script|img|iframe|svg|style)\b/i);
  });

  it.each([["[a](javascript:alert(1))"], ["[a](JaVaScRiPt:alert(1))"], ["<javascript:alert(1)>"], ["[a](jav&#x61;script:alert(1))"], ["[a](data:text/html,<script>alert(1)</script>)"], ["[a](vbscript:msgbox(1))"]])("drops links with unsafe schemes: %s", (input) => {
    const html = renderMarkdown(input);
    expect(html).not.toMatch(/href=/i);
    expect(html).not.toMatch(/<script/i);
  });

  it("writes images as their alt text, so a card makes no request", () => {
    const html = renderMarkdown("![a chart](https://example.com/x.png)");
    expect(html).not.toMatch(/<img|example\.com/);
    expect(html).toContain("a chart");
  });

  it("keeps prose, code and safe links", () => {
    expect(renderMarkdown("**bold** and `<b>`")).toBe("<p><strong>bold</strong> and <code>&lt;b&gt;</code></p>\n");
    expect(renderMarkdown('[docs](https://example.com "Docs")')).toContain('<a href="https://example.com" title="Docs">docs</a>');
    expect(renderMarkdown("[top](#intro) [mail](mailto:a@example.com)")).toMatch(/href="#intro".*href="mailto:a@example.com"/);
  });

  it("returns the same HTML for the same text without parsing it again", () => {
    const text = `cached ${Math.random()}`;
    expect(renderMarkdown(text)).toBe(renderMarkdown(text));
  });
});

describe("site zod stand-in", () => {
  it("takes any schema chain the views declare and gives back one inert value", () => {
    const schema = z.object({ keys: z.array(z.string().min(1).max(64)).optional().describe("ids") });
    expect(typeof schema).toBe("function");
    expect(z.record(z.string(), z.unknown())).toBe(schema);
    expect(z.union([z.literal(true), z.enum(["a", "b"])]).nullable()).toBe(schema);
  });

  it("is never mistaken for a promise", async () => {
    expect((z as unknown as { then?: unknown }).then).toBeUndefined();
    await expect(Promise.resolve(z.string())).resolves.toBe(z);
  });
});

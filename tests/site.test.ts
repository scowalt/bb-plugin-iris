import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { encode, MAX_LINK_SOURCE } from "../shared/playground";
import { INSTALL } from "../site/share";
import { firstSentence } from "../scripts/readme-atlas";
import { parseRoute, routeTitle, shareLink, SITE_TITLE, stepIndex } from "../site/route";

// scripts/build-site.mjs defines the version at build time; the site's SDK stand-in reads it.
vi.hoisted(() => Object.assign(globalThis, { __IRIS_VERSION__: "0.0.0-test" }));

describe("site routes", () => {
  it("reads the front page, the gallery and a component", () => {
    expect(parseRoute("")).toEqual({ page: "home" });
    expect(parseRoute("#/")).toEqual({ page: "home" });
    expect(parseRoute("#/components")).toEqual({ page: "components", name: "" });
    expect(parseRoute("#/components/")).toEqual({ page: "components", name: "" });
    expect(parseRoute("#/components/Chart")).toEqual({ page: "components", name: "Chart" });
    expect(parseRoute("#/Chart")).toEqual({ page: "components", name: "Chart" });
    expect(parseRoute("#/react-Button/props")).toEqual({ page: "components", name: "react-Button" });
    expect(parseRoute("#/%E0%A4%A")).toEqual({ page: "components", name: "%E0%A4%A" });
  });

  it("opens a shared card, and flags a link it can't read", () => {
    expect(parseRoute("#/play")).toEqual({ page: "play", shared: null, badLink: false });
    expect(parseRoute(`#/play?c=${encode("<Badge>ok</Badge>")}`)).toEqual({ page: "play", shared: "<Badge>ok</Badge>", badLink: false });
    expect(parseRoute("#/PLAY?c=%%%")).toEqual({ page: "play", shared: null, badLink: true });
  });

  it("names every page in the tab title", () => {
    expect(routeTitle({ page: "home" })).toBe(SITE_TITLE);
    expect(routeTitle({ page: "play", shared: null, badLink: false })).toBe("Playground | Iris");
    expect(routeTitle({ page: "components", name: "" })).toBe("Components | Iris");
    expect(routeTitle({ page: "components", name: "Chart" })).toBe("Chart | Iris components");
    expect(routeTitle({ page: "components", name: "react-Button" })).toBe("Button | Iris components");
    expect(routeTitle({ page: "components", name: "x".repeat(500) }).length).toBeLessThan(80);
  });
});

describe("site share links", () => {
  it("links markup up to the limit and refuses longer markup with its length", () => {
    const fits = "a".repeat(MAX_LINK_SOURCE);
    const link = shareLink("https://example.com/iris/", fits);
    expect(link.ok && link.url.startsWith("https://example.com/iris/#/play?c=")).toBe(true);
    expect(shareLink("https://example.com/", `${fits}b`)).toEqual({ ok: false, length: MAX_LINK_SOURCE + 1, max: MAX_LINK_SOURCE });
  });

  it("round-trips through the route a link opens", () => {
    const source = '<Card title="Résumé ✓"><Metric label="p95" value={812} /></Card>';
    const link = shareLink("https://example.com/", source);
    if (!link.ok) throw new Error("expected a link");
    expect(parseRoute(new URL(link.url).hash)).toEqual({ page: "play", shared: source, badLink: false });
  });

  it("installs by the marketplace name", () => {
    expect(INSTALL).toBe("bb plugin install iris");
    expect(readFileSync("README.md", "utf8")).toContain(INSTALL);
  });
});

describe("site keyboard steps", () => {
  it("moves through tabs and radios with wrapping arrows, Home and End", () => {
    expect(stepIndex("ArrowRight", 0, 3)).toBe(1);
    expect(stepIndex("ArrowDown", 2, 3)).toBe(0);
    expect(stepIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(stepIndex("ArrowUp", 1, 3)).toBe(0);
    expect(stepIndex("Home", 2, 3)).toBe(0);
    expect(stepIndex("End", 0, 3)).toBe(2);
    expect(stepIndex("Enter", 0, 3)).toBeNull();
    expect(stepIndex("ArrowRight", 0, 0)).toBeNull();
  });
});

describe("site stylesheets", () => {
  it("ship without bb's desktop utilities, and keep Tailwind's defaults for every browser", () => {
    const bb = readFileSync("site/css/bb.css", "utf8");
    expect(bb).not.toMatch(/(^|\n)@layer (utilities|properties) \{/);
    expect(bb).toMatch(/(^|\n)@layer base \{/);
    // Layers rank by first appearance: properties must stay the lowest, utilities above components.
    const order = [...bb.matchAll(/(?:^|\n)@layer (\w+)/g)].map((m) => m[1]);
    expect(order).toEqual(["properties", "theme", "base", "components", "utilities"]);
    const site = readFileSync("site/site.css", "utf8");
    expect(site).toMatch(/^@layer properties \{/m);
    expect(site).toContain(".\\[\\&_svg\\]\\:max-w-full svg");
  });
});

describe("README atlas captions", () => {
  it("end at the first full stop outside parentheses", () => {
    expect(firstSentence("A video: frame stepping (, and . keys), speed 0.25-2x. Space plays.")).toBe("A video: frame stepping (, and . keys), speed 0.25-2x.");
    expect(firstSentence("Plain. Second.")).toBe("Plain.");
    expect(firstSentence("No stop at all")).toBe("No stop at all");
  });

  it("cut a long sentence at its first semicolon outside parentheses only", () => {
    const grid = `An explorer for large results (CSV, JSON, SQL; 10,000+ rows scroll smoothly): ${"sort, filter, ".repeat(8)}copy as CSV. More.`;
    expect(firstSentence(grid)).toBe(grid.slice(0, grid.indexOf(" More.")));
    const long = `${"word ".repeat(32)}first part; second part.`;
    expect(firstSentence(long)).toBe(`${"word ".repeat(32)}first part.`);
  });
});

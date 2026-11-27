import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ElementNode } from "../core/ast";
import { childItems } from "../core/children";
import { check } from "../core/check";
import { CardRuntime, compile } from "../core/program";

function setup(source: string, container: string) {
  const program = compile(source);
  const runtime = new CardRuntime(program);
  const node = program.nodes.find((n): n is ElementNode => n.kind === "element" && n.name === container)!;
  return { runtime, node };
}

// The picker that showed nothing: a color picker whose Variants came from list.map.
const MAPPED_VARIANTS = `<state pick="Black" />
<Variants bind="pick" label="Color">
  {["Red", "Black", "Blue"].map((c) =>
    <Variant value={c} label={c}>
      <Text>{c} preview</Text>
    </Variant>
  )}
</Variants>
<Submit />`;

describe("container items", () => {
  it("finds Variants written by list.map, each with its own scope", () => {
    const { runtime, node } = setup(MAPPED_VARIANTS, "Variants");
    const items = childItems(node.children, runtime.globals, runtime, "Variant");
    expect(items.map((i) => runtime.props(i.node, i.scope).props.label)).toEqual(["Red", "Black", "Blue"]);
  });

  it("finds written-out, fragment-wrapped and mapped Tabs in order", () => {
    const { runtime, node } = setup(
      `<Tabs>
  <Tab label="First"><Text>1</Text></Tab>
  <><Tab label="Second"><Text>2</Text></Tab></>
  {["Third", "Fourth"].map((t) => <Tab label={t}><Text>{t}</Text></Tab>)}
  Loose text is not a tab.
</Tabs>`,
      "Tabs",
    );
    const items = childItems(node.children, runtime.globals, runtime, "Tab");
    expect(items.map((i) => runtime.props(i.node, i.scope).props.label)).toEqual(["First", "Second", "Third", "Fourth"]);
  });

  it("check fails a container with no items, since it draws nothing", () => {
    const report = check(`<Variants label="Pick"><Text>no variants here</Text></Variants>`);
    expect(report.ok).toBe(false);
    expect(report.issues.map((i) => i.message).join("\n")).toMatch(/<Variants> has no <Variant> children/);
    expect(check(MAPPED_VARIANTS).ok).toBe(true);
  });

  it("views collect items only through childItems", () => {
    // Filtering node.children by tag misses items made by {list.map(...)}: the card checks clean and draws nothing.
    const offenders: string[] = [];
    for (const dir of ["ui", "chunks"]) {
      for (const file of readdirSync(dir, { recursive: true }) as string[]) {
        if (!/\.tsx?$/.test(file)) continue;
        const text = readFileSync(join(dir, file), "utf8");
        if (/children\s*\.filter\(.*findComponent\(/.test(text)) offenders.push(join(dir, file));
      }
    }
    expect(offenders, "Use childItems() from core/children.ts to collect a container's item children").toEqual([]);
  });
});

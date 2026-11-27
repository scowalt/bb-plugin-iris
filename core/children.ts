// The item children a container switches between (Tab in Tabs, Variant in
// Variants), written out or produced by {list.map(...)}. Each keeps the scope it
// was written in, so a Variant made inside list.map((c) => ...) still sees c.

import type { ElementNode, Node } from "./ast";
import { findComponent } from "./catalog/runtime";
import { type Scope, isElementValue } from "./evaluate";
import type { CardRuntime } from "./program";

export interface ChildItem {
  node: ElementNode;
  scope: Scope;
}

export function childItems(nodes: Node[], scope: Scope, runtime: CardRuntime, item: string): ChildItem[] {
  const out: ChildItem[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (isElementValue(v)) collect(v.node, v.scope);
  };
  const collect = (n: Node, s: Scope) => {
    if (n.kind === "text") return;
    if (n.kind === "expr") {
      try {
        runtime.interp.steps = 0;
        visit(runtime.interp.eval(n.expr, s));
      } catch {
        // The expression shows its own error where it is rendered; it adds no items.
      }
      return;
    }
    if (n.name === "") n.children.forEach((c) => collect(c, s));
    else if (findComponent(n.name)?.name === item) out.push({ node: n, scope: s });
  };
  nodes.forEach((n) => collect(n, scope));
  return out;
}

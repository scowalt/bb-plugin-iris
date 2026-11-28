// The bridge script every iris-app and iris-react frame runs, executed against a
// small fake window: heights go out once per change, and a React app is sized by
// its root alone.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { type AppKind, head } from "../ui/app-doc";

function boot(kind: AppKind) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(head("", {}, kind, ""))![1];
  const posted: { type: string; data: unknown }[] = [];
  const handlers = new Map<string, (() => void)[]>();
  const observers: { cb: () => void; targets: unknown[] }[] = [];
  let rootHeight = 100;
  const root = { id: "root", getBoundingClientRect: () => ({ height: rootHeight, bottom: rootHeight, width: 10 }) };
  const documentElement = { scrollHeight: 300, id: "html" };
  const window: Record<string, unknown> = {
    parent: { postMessage: (m: { type: string; data: unknown }) => posted.push({ type: m.type, data: m.data }) },
    addEventListener: (t: string, f: () => void) => handlers.set(t, [...(handlers.get(t) ?? []), f]),
    ResizeObserver: class {
      targets: unknown[] = [];
      constructor(cb: () => void) {
        observers.push({ cb, targets: this.targets });
      }
      observe(t: unknown) {
        this.targets.push(t);
      }
    },
    document: { getElementById: (id: string) => (id === "root" ? root : null), documentElement, body: null, addEventListener: () => undefined },
    getComputedStyle: () => ({ marginBottom: "0" }),
    innerHeight: 300,
    scrollY: 0,
  };
  window.window = window;
  runInNewContext(script, window);
  const fire = (t: string) => handlers.get(t)?.forEach((f) => f());
  return { posted, observers, fire, root, documentElement, setRoot: (h: number) => (rootHeight = h) };
}

describe("frame bridge", () => {
  it("watches only a React app's root, not the document that follows the frame's height", () => {
    const b = boot("react");
    b.fire("DOMContentLoaded");
    expect(b.observers).toHaveLength(1);
    expect(b.observers[0].targets).toEqual([b.root]);
  });

  it("reports a height once per change", () => {
    const b = boot("react");
    b.fire("DOMContentLoaded");
    b.observers[0].cb();
    b.observers[0].cb();
    b.fire("load");
    b.setRoot(140);
    b.observers[0].cb();
    b.observers[0].cb();
    expect(b.posted.filter((m) => m.type === "height").map((m) => m.data)).toEqual([100, 140]);
  });

  it("still watches the document for an HTML page", () => {
    const b = boot("html");
    expect(b.observers[0].targets).toContain(b.documentElement);
  });
});

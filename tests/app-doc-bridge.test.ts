// The bridge script every iris-app and iris-react frame runs, executed against a
// small fake window: heights go out once per change, and a React app is sized by
// its root alone.
import { MessageChannel, MessagePort } from "node:worker_threads";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { type AppKind, head } from "../ui/app-doc";

function boot(kind: AppKind) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(head("", {}, kind, ""))![1];
  const posted: { type: string; data: unknown }[] = [];
  const ports: MessagePort[] = [];
  const handlers = new Map<string, ((e?: unknown) => void)[]>();
  const observers: { cb: () => void; targets: unknown[] }[] = [];
  let rootHeight = 100;
  const root = { id: "root", getBoundingClientRect: () => ({ height: rootHeight, bottom: rootHeight, width: 10 }) };
  const documentElement = { scrollHeight: 300, id: "html" };
  const window: Record<string, unknown> = {
    parent: {
      postMessage: (m: { type: string; data: unknown }, _o: string, transfer?: MessagePort[]) => {
        posted.push({ type: m.type, data: m.data });
        ports.push(...(transfer ?? []));
      },
    },
    addEventListener: (t: string, f: (e?: unknown) => void) => handlers.set(t, [...(handlers.get(t) ?? []), f]),
    MessageChannel,
    MessagePort,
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
  const fire = (t: string, e?: unknown) => handlers.get(t)?.forEach((f) => f(e));
  return { posted, ports, observers, fire, root, documentElement, setRoot: (h: number) => (rootHeight = h), iris: window.iris as Record<string, (v: unknown) => void> };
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

  it("hands over a private port first, and sends trusted input and iris.* requests over it in order", async () => {
    const b = boot("html");
    expect(b.posted[0]).toEqual({ type: "port", data: undefined });
    expect(b.ports).toHaveLength(1);
    const got: unknown[] = [];
    const done = new Promise<void>((resolve) => {
      b.ports[0].on("message", (m: { type: string }) => {
        got.push(m);
        if (m.type === "action") resolve();
      });
    });
    // A page can dispatch events, but never trusted ones.
    b.fire("pointerdown", { isTrusted: false });
    b.fire("keydown", { isTrusted: true, key: "Tab" });
    b.fire("pointerdown", { isTrusted: true });
    b.iris.copy("row 1");
    await done;
    b.ports[0].close();
    expect(got).toEqual([{ type: "input" }, { type: "action", data: { kind: "copy", args: ["row 1"] } }]);
    // Nothing a click is needed for goes out on the window, where a page could post its own.
    expect(b.posted.filter((m) => m.type === "action" || m.type === "submit")).toEqual([]);
  });

  it("still watches the document for an HTML page", () => {
    const b = boot("html");
    expect(b.observers[0].targets).toContain(b.documentElement);
  });
});

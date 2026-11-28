// Decides whether a request from an iris-app or iris-react frame (insert, copy,
// open a link, answer a picker directly) follows a fresh click inside that frame.
//
// The browser gives the parent no event for a click inside a frame, so the
// frame's bridge reports one: it runs before any of the page's code, hands the
// parent a private MessagePort, and sends a note over it on every trusted
// pointerdown or key press (isTrusted can't be forged, and the page never gets
// the port). Then:
// - a request needs the frame focused, a live user activation, and an unused
//   click report from that same frame within an activation's lifetime;
// - each click pays for one request, and every new click pays for one more, so
//   a person can copy two rows in a row while a page can't fire a dozen
//   requests off one click.
// A frame without a port (one that reloaded itself, so its new port is refused)
// falls back to the old inference: no input in bb's own window for as long as
// an activation lives, and at most one request per 400 ms.
// Pure state and a clock, so tests drive it directly; ui/app-frame.tsx wires it.

export type Gate = "ok" | "unsupported" | "no-click" | "spent";

/** Browsers keep a user activation alive about five seconds. */
export const HOST_GESTURE_MS = 5500;
const FALLBACK_GAP_MS = 400;

export interface GateInput<F> {
  /** navigator.userActivation.isActive, or null where the browser lacks the API. */
  active: boolean | null;
  /** The frame asking is the focused element. */
  focused: boolean;
  frame: F;
}

interface FrameState {
  /** When its bridge last reported a trusted click or key press. */
  inputAt: number;
  /** That report already paid for a request. */
  used: boolean;
}

export class ClickGate<F extends object> {
  private lastHostGesture = -Infinity;
  private lastFallback = -Infinity;
  private readonly frames = new WeakMap<F, FrameState>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Input in bb's own window that grants an activation: a mouse press, a finished tap, a key that types. */
  hostGesture(): void {
    this.lastHostGesture = this.now();
  }

  /** The frame's bridge handed over its port: from now on only its click reports count for it. */
  reporting(frame: F): void {
    if (!this.frames.has(frame)) this.frames.set(frame, { inputAt: -Infinity, used: true });
  }

  /** The frame stopped reporting (its page was replaced). */
  forget(frame: F): void {
    this.frames.delete(frame);
  }

  /** The frame's bridge saw a trusted click or key press inside it. */
  frameInput(frame: F): void {
    const s = this.frames.get(frame);
    if (!s) return;
    s.inputAt = this.now();
    s.used = false;
  }

  /** Checks a request and, when it may go, uses up the click behind it. */
  check({ active, focused, frame }: GateInput<F>): Gate {
    if (active === null) return "unsupported";
    if (!focused || !active) return "no-click";
    const t = this.now();
    const s = this.frames.get(frame);
    if (s) {
      if (t - s.inputAt > HOST_GESTURE_MS) return "no-click";
      if (s.used) return "spent";
      s.used = true;
      return "ok";
    }
    if (t - this.lastHostGesture < HOST_GESTURE_MS) return "no-click";
    if (t - this.lastFallback < FALLBACK_GAP_MS) return "spent";
    this.lastFallback = t;
    return "ok";
  }
}

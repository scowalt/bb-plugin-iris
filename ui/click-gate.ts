// Decides whether a request from an iris-app or iris-react frame (insert, copy,
// open a link, answer a picker directly) follows a fresh click inside that frame.
// The browser gives the parent no event for a click inside a frame, so it is
// inferred from what the parent can see:
// - the frame has focus and the window holds a live user activation;
// - that activation can't have come from bb's own window: either the person
//   clicked into the frame after their last input in bb (the window blurs as
//   focus enters a frame while the pointer is over it; a frame that takes focus
//   on its own, or a Tab into it, doesn't count), or their last input in bb is
//   older than an activation lives;
// - each activation pays for one request: after one goes through, the next waits
//   until the activation lapses or the person enters the frame again.
// Pure state and a clock, so tests drive it directly; ui/app-frame.tsx wires it
// to the window's events.

export type Gate = "ok" | "unsupported" | "no-click" | "spent";

/** Browsers keep a user activation alive about five seconds; a host input inside that window could own it. */
export const HOST_GESTURE_MS = 5500;
/** Focus entering a frame this soon after Tab came from the keyboard, not a click inside it. */
const TAB_MS = 400;

export interface GateInput {
  /** navigator.userActivation.isActive, or null where the browser lacks the API. */
  active: boolean | null;
  /** The frame asking is the focused element. */
  focused: boolean;
}

export class ClickGate {
  private lastHostGesture = -Infinity;
  private lastTab = -Infinity;
  private enteredAt = -Infinity;
  /** Set when a request went through; cleared once the activation lapses or the frame is entered again. */
  private spent = false;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Input in bb's own window that grants an activation: a mouse press, a finished tap, a key that types. */
  hostGesture(): void {
    this.lastHostGesture = this.now();
  }

  /** Tab moves focus without granting an activation; noted so a keyboard entry into the frame doesn't count as a click. */
  tab(): void {
    this.lastTab = this.now();
  }

  /** The window blurred and a frame now holds focus; `hovered` when the pointer was over that frame. */
  frameEntered(hovered: boolean): void {
    const t = this.now();
    if (!hovered || t - this.lastTab < TAB_MS) return;
    this.enteredAt = t;
    this.spent = false;
  }

  /** The activation is no longer live (polled by the caller while spent). */
  lapsed(): void {
    this.spent = false;
  }

  get isSpent(): boolean {
    return this.spent;
  }

  /** Checks a request and, when it may go, uses up the activation behind it. */
  check({ active, focused }: GateInput): Gate {
    if (active === null) return "unsupported";
    if (!focused || !active) return "no-click";
    const t = this.now();
    const enteredSinceHost = this.enteredAt > this.lastHostGesture;
    if (!enteredSinceHost && t - this.lastHostGesture < HOST_GESTURE_MS) return "no-click";
    if (this.spent) return "spent";
    this.spent = true;
    return "ok";
  }
}

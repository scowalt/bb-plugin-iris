import { describe, expect, it } from "vitest";
import { ClickGate, HOST_GESTURE_MS } from "../ui/click-gate";

function gate(start = 100_000) {
  let t = start;
  const g = new ClickGate(() => t);
  return { g, at: (ms: number) => (t = start + ms), wait: (ms: number) => (t += ms) };
}
const live = { active: true, focused: true };

describe("frame click gate", () => {
  it("lets a click inside the frame through when bb saw no input for an activation's lifetime", () => {
    const { g } = gate();
    expect(g.check(live)).toBe("ok");
  });

  it("refuses without focus, without an activation, or without the API", () => {
    const { g } = gate();
    expect(g.check({ active: true, focused: false })).toBe("no-click");
    expect(g.check({ active: false, focused: true })).toBe("no-click");
    expect(g.check({ active: null, focused: true })).toBe("unsupported");
  });

  it("refuses an activation that input in bb could have given", () => {
    const { g, wait } = gate();
    g.hostGesture();
    wait(1000);
    expect(g.check(live)).toBe("no-click");
    wait(HOST_GESTURE_MS);
    expect(g.check(live)).toBe("ok");
  });

  it("accepts a click into the frame right after input in bb (no 5.5 s wait)", () => {
    const { g, wait } = gate();
    g.hostGesture();
    wait(800);
    g.frameEntered(true);
    wait(50);
    expect(g.check(live)).toBe("ok");
  });

  it("ignores focus entering the frame without the pointer on it, or by Tab", () => {
    const { g, wait } = gate();
    g.hostGesture();
    wait(500);
    g.frameEntered(false);
    expect(g.check(live)).toBe("no-click");
    g.tab();
    wait(100);
    g.frameEntered(true);
    expect(g.check(live)).toBe("no-click");
  });

  it("spends one activation on one request", () => {
    const { g, wait } = gate();
    expect(g.check(live)).toBe("ok");
    // A page firing a dozen requests off one click gets one.
    for (let k = 0; k < 12; k++) {
      wait(400);
      expect(g.check(live)).toBe("spent");
    }
    g.lapsed();
    expect(g.check(live)).toBe("ok");
    expect(g.check(live)).toBe("spent");
    g.frameEntered(true);
    expect(g.check(live)).toBe("ok");
  });
});

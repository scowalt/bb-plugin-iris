// Arrow keys for a row of tabs or radios (WAI-ARIA roving focus): the selected one is the only
// tab stop, and arrows, Home and End select and focus another.
import type { KeyboardEvent } from "react";
import { stepIndex } from "./route";

export function rovingKeys(at: number, count: number, select: (k: number) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const next = stepIndex(e.key, at, count);
    if (next === null) return;
    e.preventDefault();
    select(next);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"], [role="radio"]')[next]?.focus();
  };
}

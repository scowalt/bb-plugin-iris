import { describe, expect, it } from "vitest";
import { check } from "../core/check";

const IMG = "https://cdn.example.com/files/Thermapen-NANO-";

describe("web URLs built from data", () => {
  it("check fails an Image whose https src is built, as the view refuses to load it", () => {
    // The color picker that showed errors: each src joined from a base and the color name.
    const built = check(`<let base="${IMG}" />\n{["Red", "Black"].map((c) => <Image src={base + c.toUpperCase() + "-01.webp"} alt={c} />)}`);
    expect(built.ok).toBe(false);
    expect(built.issues.map((i) => i.message).join("\n")).toMatch(/<Image> can't load .*RED-01\.webp: a web image or file must be written out in full/);
  });

  it("checks src fields inside item lists too", () => {
    const report = check(`<let u={"https://x.example/" + "a.png"} />\n<Gallery images={[{ src: u, caption: "A" }]} />`);
    expect(report.ok).toBe(false);
  });

  it("passes written-out URLs, including ones picked from a literal list", () => {
    expect(check(`<Image src="${IMG}RED-01.webp" alt="Red" />`).ok).toBe(true);
    expect(check(`{["${IMG}RED-01.webp"].map((u) => <Image src={u} alt="Red" />)}`).ok).toBe(true);
  });
});

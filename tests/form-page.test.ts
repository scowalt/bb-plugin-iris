import { describe, expect, it } from "vitest";
import { FORM_PAGE_ERROR, isFormOnlyPage } from "../core/form-page";

const form = `<!doctype html><html><body><form onsubmit="event.preventDefault(); iris.submit(Object.fromEntries(new FormData(this)))">
<label><input type="radio" name="a" value="patch" checked> Patch</label><br>
<label><input type="radio" name="a" value="rewrite"> Rewrite</label>
<label for="n">Notes (optional):</label><textarea id="n" name="n"></textarea>
<button type="submit">Submit</button></form></body></html>`;

describe("iris_ask form-only pages", () => {
  it("refuses a page that is only radios, a textarea and a button", () => {
    expect(isFormOnlyPage(form)).toBe(true);
    expect(isFormOnlyPage(`<select name="r"><option>eu</option></select><input type="checkbox" name="c"><script>document.querySelector("button")</script><button onclick="iris.submit(1)">Go</button>`)).toBe(true);
  });
  it("names the source components with an example", () => {
    for (const name of ["<state", "Radio", "Checklist", "Select", "Input", "TextArea", "<Submit />"]) expect(FORM_PAGE_ERROR).toContain(name);
  });
  it("lets custom visuals through", () => {
    expect(isFormOnlyPage(`<canvas id="c"></canvas><script>const g = c.getContext("2d"); c.onclick = (e) => iris.submit({ x: e.offsetX });</script>`)).toBe(false);
    expect(isFormOnlyPage(`<svg viewBox="0 0 10 10"><rect onclick="iris.submit('a')" width="5" height="5"/></svg><button>Skip</button>`)).toBe(false);
    expect(isFormOnlyPage(`<div id="chart"></div><script>for (const v of [3, 5]) { const b = document.createElement("div"); b.onclick = () => iris.submit(v); chart.appendChild(b); }</script>`)).toBe(false);
    expect(isFormOnlyPage(`<input type="range" min="0" max="10"><button>Submit</button>`)).toBe(false);
    expect(isFormOnlyPage(`<img src="data:image/png;base64,AA"><button>Submit</button>`)).toBe(false);
  });
  it("needs at least one control", () => {
    expect(isFormOnlyPage(`<p>Just text</p>`)).toBe(false);
  });
});

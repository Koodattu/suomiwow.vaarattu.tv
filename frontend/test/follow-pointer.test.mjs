import assert from "node:assert/strict";
import test from "node:test";
import { followPointer } from "../src/lib/follow-pointer.ts";

function place(t, { x = 400, y, bar = "", dialog = false, height = 300 }) {
  t.mock.method(globalThis, "getComputedStyle", () => ({ getPropertyValue: () => bar }));
  const tooltip = { offsetWidth: 300, offsetHeight: height, style: {}, closest: () => dialog ? {} : null };
  followPointer(tooltip, x, y);
  return Number.parseFloat(tooltip.style.top);
}

test("a tooltip opens above the cursor and turns below it rather than under a sticky top bar", (t) => {
  globalThis.window = { innerWidth: 1200, innerHeight: 900 };
  globalThis.getComputedStyle = () => {};
  t.after(() => { delete globalThis.window; delete globalThis.getComputedStyle; });
  assert.equal(place(t, { y: 500, bar: "61px" }), 184, "above the cursor where there is room");
  assert.equal(place(t, { y: 350, bar: "61px" }), 366, "34px from the window's top is under the 61px bar, so it opens below");
  assert.equal(place(t, { y: 350 }), 34, "pages without a bar use the whole window");
  assert.equal(place(t, { y: 350, bar: "61px", dialog: true }), 34, "a dialog lies above the bar");
  assert.equal(place(t, { y: 500, bar: "61px", height: 850 }), 69, "one too tall for either side starts just under the bar");
});

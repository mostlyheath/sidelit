import { scorroManual } from "../../scorro-report.ts";

export function manualText() {
  return scorroManual().replace(/^## Station (\d+)$/gm, "$&\n\nField entry $1.");
}

export function stationFor(cycle) {
  return [0, 640, 1279][cycle % 3] + (cycle % 3 === 2 ? -1 : 1) * Math.floor(cycle / 3);
}

// One hundred updates per station. Keep two typed characters, so neither
// source offsets nor the accumulated edits reset between cycles.
export function* edits(station) {
  const entry = "Field entry " + station + ".";
  let current = entry;
  for (let i = 0; i < 90; i++) {
    const next = i < 46 ? current + String.fromCharCode(97 + i % 26) : current.slice(0, -1);
    yield [i < 46 ? "type" : "backspace", current, next];
    current = next;
  }
  const title = "## Station " + station + "\n";
  const list = "- Check `station-" + station + "`.";
  const row = "| " + station + " | `ready` |";
  for (const [kind, from, to] of [
    ["list", list, list + "\n- Verify calibration."],
    ["table", row, row + "\n| Extra | verified |"],
    ["heading", title, "### Revised station " + station + "\n"],
    ["paste", current, current + "\n\n" + "Pasted **notes** from the station. ".repeat(32).trim()],
    ["section", title, "## Field notes\n\nNew observation.\n\n" + title],
  ]) {
    yield [kind, from, to];
    yield [kind, to, from];
  }
}

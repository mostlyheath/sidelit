import { expect, it } from "vitest";
import { summarize } from "../bench/competitive/trace-summary";

const main = { pid: 1, tid: 10 };
const marks = ["open-start", "drawing", "ready", "complete", "scroll-start", "scroll-end",
  "find-start", "find-return", "center-end", "visible"].map((name, i) => ({
  ...main, name, ts: i * 10000, cat: "blink.user_timing", ph: "I",
}));

it("clips nested spans at each stage and measures concurrent message handling", () => {
  const span = { ...main, ph: "X", name: "HandlePostMessage" };
  const phases = summarize([
    ...marks,
    { ...span, ts: 8000, dur: 5000 },
    { ...span, ts: 2000, dur: 4000 },
    { ...span, ts: 3000, dur: 1000 },
    { ...span, tid: 11, name: "thread_name", ph: "M", ts: 0, args: { name: "DedicatedWorker thread" } },
    { ...span, tid: 11, ts: 4000, dur: 8000 },
    { ...span, tid: 12, ts: 0, dur: 15000 },
    { ...span, pid: 2, ts: 0, dur: 10000 },
  ]);
  expect(phases["open-start"]).toEqual({
    elapsed: 10, HandlePostMessage: [6, 3], workerMessages: [6, 1], messageOverlapMs: 4,
  });
  expect(phases.drawing).toEqual({
    elapsed: 10, HandlePostMessage: [3, 1], workerMessages: [2, 1], messageOverlapMs: 2,
  });
});

it("allows a synchronous render and rejects missing or reversed milestones", () => {
  const direct = marks.filter(m => m.name !== "drawing");
  expect(summarize(direct)["open-start"]).toEqual({ elapsed: 20 });
  expect(() => summarize(direct.slice(1))).toThrow(/Missing open-start/);
  expect(() => summarize([{ ...marks[0], ts: 90000 }, ...marks.slice(1)])).toThrow(/Out-of-order/);
});

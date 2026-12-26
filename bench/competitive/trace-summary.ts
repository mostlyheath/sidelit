interface TraceEvent {
  name: string;
  pid: number;
  tid: number;
  ts: number;
  ph: string;
  cat?: string;
  dur?: number;
  args?: { name?: string };
}
type Span = TraceEvent & { dur: number };
type Phase = Record<string, number | [number, number]>;

// Count the union of overlapping spans. A callback or layout can cross a
// stage boundary, so clip both ends before attributing time to a phase.
function duration(spans: Span[], from: number, to: number) {
  let cursor = from, total = 0;
  for (const span of spans) {
    const until = Math.min(to, span.ts + span.dur);
    total += Math.max(0, until - Math.max(cursor, span.ts));
    cursor = Math.max(cursor, until);
  }
  return total;
}

export function summarize(events: TraceEvent[]) {
  // Small documents and synchronous renderers can reach ready in one append.
  const opening = events.some(e => e.name === "drawing" && e.cat?.includes("blink.user_timing"))
    ? ["open-start", "drawing"] : ["open-start"];
  const markers = [...opening, "ready", "complete", "scroll-start", "scroll-end", "find-start", "find-return", "center-end", "visible"]
    .map(name => {
      const mark = events.find(e => e.name === name && e.cat?.includes("blink.user_timing"));
      if (!mark) throw Error("Missing " + name + ". Build with --mode find-trace first");
      return mark;
    });
  const { pid, tid } = markers[0];
  if (markers.some((m, i) => i && m.ts < markers[i - 1].ts)) throw Error("Out-of-order reader marks");
  const spans = events.filter((e): e is Span => e.pid === pid && e.ph === "X" &&
    typeof e.dur === "number" && e.dur > 0).sort((a, b) => a.ts - b.ts);
  const main = spans.filter(e => e.tid === tid);
  // The standalone renderer uses one dedicated parser worker per open.
  const workers = new Set(events.filter(e => e.pid === pid && e.name === "thread_name" &&
    e.args?.name === "DedicatedWorker thread").map(e => e.tid));
  const tasks = spans.filter(e => workers.has(e.tid) && e.name === "HandlePostMessage");
  const replies = main.filter(e => e.name === "HandlePostMessage");
  const messages = [...tasks, ...replies].sort((a, b) => a.ts - b.ts);
  const ms = (us: number) => Math.round(us / 100) / 10;
  const phases: Record<string, Phase> = {};
  for (const [i, start] of markers.slice(0, -1).entries()) {
    const end = markers[i + 1];
    const totals: Phase = { elapsed: ms(end.ts - start.ts) };
    const work = tasks.filter(e => e.ts + e.dur > start.ts && e.ts < end.ts);
    if (work.length) {
      const workerTime = duration(work, start.ts, end.ts);
      const mainTime = duration(replies, start.ts, end.ts);
      totals.workerMessages = [ms(workerTime), work.length];
      totals.messageOverlapMs = ms(workerTime + mainTime - duration(messages, start.ts, end.ts));
    }
    for (const name of ["HandlePostMessage", "FunctionCall", "ParseHTML", "UpdateLayoutTree", "Layout", "InlineNode::ShapeTextIncludingFirstLine", "PrePaint", "Paint", "FireIdleCallback"]) {
      const active = main.filter(e => e.name === name && e.ts + e.dur > start.ts && e.ts < end.ts);
      if (active.length) totals[name] = [ms(duration(active, start.ts, end.ts)), active.length];
    }
    phases[start.name] = totals;
  }
  return phases;
}

// Benchmark adapter only. The browser never supplies a host path. One private
// stdio connection serves exactly one generated fixture for its lifetime.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { performance } from "node:perf_hooks";

export const unit = 1024 * 1024;
const check = ok => { if (!ok) throw Error("Rejected host transfer"); };

export async function openFixture(bytes, run, debug = false) {
  check(bytes.length >= 5 && bytes.length <= 64 * unit && bytes.subarray(0, 5).toString() === "%PDF-");
  const dir = await mkdtemp(join(tmpdir(), "scorro-range-"));
  try {
    const root = join(dir, "root");
    await mkdir(root);
    const path = join(root, "sample.pdf");
    await writeFile(path, bytes);
    const start = performance.now();
    const child = spawn(resolve("host/target", debug ? "debug" : "release", "examples/bench_ranges"), [],
      { env: { HOME: dir, TMPDIR: dir, SCORRO_BENCH_ROOT: root }, stdio: ["pipe", "pipe", "ignore"] });
    const exited = once(child, "close").catch(() => {});
    child.stdin.on("error", () => child.kill());
    const output = child.stdout[Symbol.asyncIterator]();
    let active = true, revision;
    const revoke = () => { active = false; child.kill(); };
    // One outstanding chunk. The probe writes exactly the requested bytes
    // after SDK validation, with a single 64-byte revision before chunk zero.
    async function receive(target) {
      const timeout = setTimeout(revoke, 10000);
      try {
        let used = 0;
        while (used < target.length) {
          const { value, done } = await output.next();
          check(active && !done && value.length <= target.length - used);
          used += value.copy(target, used);
        }
      } finally { clearTimeout(timeout); }
    }
    try {
      const hello = Buffer.alloc(5);
      await receive(hello);
      check(hello.toString() === "ready");
      const stats = { connectMs: Math.round(performance.now() - start), hostCalls: 0, hostBytes: 0 };
      let pending = Promise.resolve();
      function read(begin, end, tag) {
        const request = pending.then(async () => {
          check(active && Number.isSafeInteger(begin) && Number.isSafeInteger(end) &&
            begin >= 0 && begin < end && end <= bytes.length && begin % unit === 0 &&
            (end === bytes.length || end % unit === 0));
          check(revision ? tag === '"' + revision + '"' : begin === 0 && tag == null);
          const body = Buffer.allocUnsafe(end - begin);
          for (let offset = begin; offset < end; offset += unit) {
            stats.hostCalls++;
            child.stdin.write(offset + "\n");
            const length = Math.min(unit, end - offset);
            const part = body.subarray(offset - begin, offset - begin + length);
            if (!revision) {
              const first = Buffer.allocUnsafe(64 + length);
              await receive(first);
              revision = first.toString("utf8", 0, 64);
              check(/^[a-f0-9]{64}$/.test(revision));
              first.copy(part, 0, 64);
            } else await receive(part);
            check(active && part.equals(bytes.subarray(offset, offset + length)));
            stats.hostBytes += length;
          }
          check(active);
          return { body, tag: '"' + revision + '"' };
        });
        pending = request.catch(revoke);
        return request;
      }
      // A small viewer request can straddle two wire chunks. Validate the
      // entire covering interval before exposing any portion of it.
      async function slice(begin, end, tag) {
        if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) ||
            begin < 0 || begin >= end || end > bytes.length || (!revision && begin !== 0)) {
          revoke();
          throw Error("Invalid slice");
        }
        const start = Math.floor(begin / unit) * unit;
        const stop = Math.min(bytes.length, Math.ceil(end / unit) * unit);
        const result = await read(start, stop, tag);
        check(active);
        return { tag: result.tag, body: result.body.subarray(begin - start, end - start) };
      }
      return await run({ read, slice, revoke, path, stats });
    } finally {
      active = false;
      child.stdin.end();
      const timer = setTimeout(revoke, 1000);
      await exited;
      clearTimeout(timer);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
}

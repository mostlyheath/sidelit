// Benchmark adapter only. The browser never supplies a host path. One private
// stdio connection serves exactly one generated fixture for its lifetime.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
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
    const child = spawn(resolve("host/target", debug ? "debug" : "release", "sidelit-host"), ["serve", "--stdio", "--root", root],
      { env: { HOME: dir, XDG_RUNTIME_DIR: dir, XDG_STATE_HOME: join(dir, "state") }, stdio: ["pipe", "pipe", "ignore"] });
    const exited = once(child, "close").catch(() => {});
    child.stdin.on("error", () => child.kill());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0, active = true, revision;
    const revoke = () => { active = false; child.kill(); };
    async function call(fields) {
      check(active);
      const timeout = setTimeout(revoke, 10000);
      try {
        child.stdin.write(JSON.stringify({ v: 1, id: ++id, ...fields }) + "\n");
        const line = await lines.next();
        check(active && !line.done && line.value.length <= 2 * unit);
        const reply = JSON.parse(line.value);
        check(reply.v === 1 && reply.id === id && !reply.error && !reply.op);
        return reply;
      } finally { clearTimeout(timeout); }
    }
    try {
      const hello = await call({ op: "hello", client: "range-benchmark", capabilities: ["pdfFiles"] });
      check(hello.capabilities.includes("pdfFiles"));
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
            const reply = await call({ op: "pdfChunk", path, offset });
            check(active && reply.offset === offset && reply.size === bytes.length && reply.path === path &&
              typeof reply.revision === "string" && /^[a-f0-9]{64}$/.test(reply.revision));
            revision ??= reply.revision;
            check(reply.revision === revision);
            const decoded = Buffer.from(reply.data, "base64");
            // Independent oracle for the generated file, also covering the last short chunk.
            check(decoded.equals(bytes.subarray(offset, offset + unit)));
            decoded.copy(body, offset - begin);
            stats.hostBytes += decoded.length;
          }
          check(active);
          return { body, tag: '"' + revision + '"' };
        });
        pending = request.catch(revoke);
        return request;
      }
      return await run({ read, revoke, path, stats });
    } finally {
      revoke();
      await exited;
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
}

import url from "../../../test-results/scorro-session/cargo/wasm32-unknown-unknown/release/scorro_wasm_trial.wasm?url";

const splice = (s, { from, to, insert }) => s.slice(0, from) + insert + s.slice(to);
function check(ok, message) {
  if (!ok) throw Error(message);
}

export function buffers(w) {
  const encoder = new TextEncoder();
  function send(s) {
    const length = s.length * 3;
    const ptr = w.reserve(length);
    check(ptr && s.isWellFormed(), "invalid source");
    const { read, written } = encoder.encodeInto(s, new Uint8Array(w.memory.buffer, ptr, length));
    check(read === s.length, "short write");
    return written;
  }
  function words(length) {
    return new Uint32Array(w.memory.buffer, w.nodes(), length);
  }
  return { send, words };
}

export function rust(w, text, full, query, allowDecline = false) {
  const { send, words } = buffers(w);
  if (!w.session_open(send(text)) || !w.session_find(send(query))) {
    w.session_close();
    if (allowDecline) return;
    throw Error("Rust declined open");
  }
  let snapshot = full ? text : null;
  return {
    edit(op, r, allowDecline = false) {
      const accepted = full ? w.session_snapshot(r, send(snapshot = splice(snapshot, op)))
        : w.session_edit(r, op.from, op.to, send(op.insert));
      if (!accepted && !allowDecline) throw Error("Rust declined " + op.kind + " at " + r);
      return accepted;
    },
    hits(allowDecline = false) {
      const n = w.session_hits();
      if (n < 0 && allowDecline) return;
      check(n >= 0, "unsupported or truncated search result");
      return words(n).slice();
    },
    source() {
      const source = new Uint16Array(w.memory.buffer, w.session_source(), w.session_units());
      return new TextDecoder("utf-16le").decode(source);
    },
    inspect() {
      const data = words(w.session_inspect());
      const result = [];
      for (let i = 0; i < data.length;) {
        const end = i + 4 + data[i + 3];
        result.push([data[i], data[i + 1], data[i + 2], String.fromCharCode(...data.subarray(i + 4, end))]);
        i = end;
      }
      return result;
    },
    close: () => w.session_close(),
  };
}

let compiled;
export async function wasm() {
  // Share only compiled code. Each pane needs its own mutable session.
  compiled ??= WebAssembly.compileStreaming(fetch(url)).catch(error => {
    compiled = undefined;
    throw error;
  });
  return (await WebAssembly.instantiate(await compiled)).exports;
}

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SCORRO_LIMIT } from "@sidelit/scorro";
import { Reader } from "../../src/scorro/Reader";

const host = document.getElementById("reader")!;
const data = document.getElementById("snapshot")!;
type Refresh = (action: "check" | "refresh" | "select", index: number) =>
  Promise<{ text?: string | null; changed?: boolean }>;

function bounded(read: Refresh): Refresh {
  let ended = false;
  return async (action, index) => {
    if (ended) throw Error();
    let timer: number | undefined;
    try {
      return await Promise.race([read(action, index), new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error()), 20000);
      })]);
    } catch {
      ended = true;
      throw Error();
    } finally { clearTimeout(timer); }
  };
}

function checked(text: unknown) {
  if (typeof text !== "string" || text.length > SCORRO_LIMIT ||
      text.includes("\0") || new TextEncoder().encode(text).length > 4194304) throw Error();
  return text;
}

function bb(key: string): Refresh {
  // The parent owns the target. This opaque frame can ask only for a reread.
  const connected = new Promise<MessagePort>(resolve => {
    function connect(event: MessageEvent) {
      if (event.source !== parent || event.data !== "scorro.refresh.v1" || event.ports.length !== 1) return;
      removeEventListener("message", connect);
      resolve(event.ports[0]);
    }
    addEventListener("message", connect);
  });
  return async () => {
    const port = await connected;
    return new Promise((resolve, reject) => {
      port.onmessage = ({ data }) => {
        port.onmessage = null;
        if (data?.version !== 1 || typeof data.text !== "string") reject(Error());
        else resolve({ text: data.text });
      };
      port.postMessage({ version: 1, key });
    });
  };
}

function tern(key: string, proof: string): Refresh {
  const request = (action: string) => fetch("/" + key, {
    method: "POST", headers: { "X-Scorro": action }, mode: "same-origin",
    credentials: "same-origin", redirect: "error", cache: "no-store", keepalive: action === "close",
  });
  addEventListener("pagehide", () => { void request("close").catch(() => {}); }, { once: true });
  return async (action, index) => {
    const response = await request(action === "select" ? "select-" + index : action);
    if (!response.ok) throw Error();
    const reply = await response.json();
    if (reply.version !== 1 || reply.proof !== proof || !/^[a-f0-9]{48}$/.test(reply.key)) throw Error();
    key = reply.key;
    if ((action !== "refresh" || reply.index !== undefined) && reply.index !== index) throw Error();
    if (action === "check") {
      if (typeof reply.changed !== "boolean") throw Error();
      return { changed: reply.changed };
    }
    return { text: reply.text === null ? null : checked(reply.text) };
  };
}

function Session({ titles, initial, read, monitor }: {
  titles: string[]; initial: string; read?: Refresh; monitor: boolean;
}) {
  const [input, setInput] = useState({ id: "0", revision: "1", text: initial });
  const index = Number(input.id);
  const [state, setState] = useState("Read only");
  const busy = state === "Checking…";
  const ended = state === "Refresh unavailable";
  // A check and a click can overlap. Serialize the rotating capability and
  // invalidate the old check before waiting for its response.
  const pending = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  useEffect(() => {
    if (!monitor || !read || busy || ended) return;
    const current = generation.current;
    let active = true;
    let timer: number;
    function schedule() {
      timer = window.setTimeout(() => {
        if (document.hidden) { schedule(); return; }
        const check = read!("check", index);
        pending.current = check.then(({ changed }) => {
          if (!active || current !== generation.current) return;
          setState(last => changed ? "Update available" : last === "Update available" ? "Up to date" : last);
          schedule();
        }, () => { if (active) setState("Refresh unavailable"); });
      }, 5000);
    }
    schedule();
    return () => { active = false; clearTimeout(timer); };
  }, [read, index, monitor, busy, ended, input.revision]);

  async function refresh(target: number) {
    if (!read || busy || ended) return;
    generation.current++;
    setState("Checking…");
    try {
      await pending.current;
      const { text } = await read(target === index ? "refresh" : "select", target);
      if (target === index && (text === null || text === input.text)) {
        setState("Up to date");
      } else {
        setInput({ id: String(target), revision: String(Number(input.revision) + 1), text: checked(text) });
        setState(target === index ? "Updated" : "Read only");
      }
    } catch {
      setState("Refresh unavailable");
    }
  }
  const label = ended ? "Refresh unavailable. Reopen to reconnect." : "Refresh document";
  return <Reader refreshable={!!read} input={input} title={titles[index]} detail={state}
    tools={read && <>
      {titles.length > 1 && <select aria-label="Session document" value={index} disabled={busy || ended}
        style={{ maxWidth: "30vw", font: "inherit", color: "inherit", background: "transparent" }}
        onChange={event => void refresh(Number(event.target.value))}>
        {titles.map((name, n) => <option key={n} value={n}>{n + 1}. {name}</option>)}
      </select>}
      <button title={state === "Update available" ? state : label} aria-label={label} disabled={busy || ended}
        onClick={() => void refresh(index)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10a8 8 0 1 0 0 5M20 4v6h-6" />
          {state === "Update available" && <circle cx="18" cy="5" r="4" fill="currentColor" />}</svg>
      </button>
    </>}
    onReady={() => { document.title = "Scorro · Ready"; }} />;
}

try {
  const { version, title, text, channel, key, proof, titles } = JSON.parse(data.textContent!);
  if (typeof title !== "string") throw Error();
  let read: Refresh | undefined;
  if (version === 3 && (!Array.isArray(titles) || titles.length > 16 || titles[0] !== title ||
      titles.some(name => typeof name !== "string" || !name || name.includes("/")))) throw Error();
  if ((version === 2 || version === 3) && typeof key === "string" && /^[a-f0-9]{48}$/.test(key)) {
    if (channel === "bb" && version === 2 && parent !== window) read = bb(key);
    else if (channel === "tern" && typeof proof === "string" && /^[a-f0-9]{48}$/.test(proof)) read = tern(key, proof);
    else throw Error();
  } else if (version !== 1) throw Error();
  createRoot(host).render(<Session titles={version === 3 ? titles : [title]} initial={checked(text)}
    read={read && bounded(read)} monitor={version === 3} />);
} catch {
  document.title = "Scorro · Failed";
  host.textContent = "Scorro couldn’t load this snapshot.";
} finally {
  data.remove();
}

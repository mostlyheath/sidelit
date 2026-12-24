import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SCORRO_LIMIT } from "@sidelit/scorro";
import { Reader } from "../../src/scorro/Reader";

const host = document.getElementById("reader")!;
const data = document.getElementById("snapshot")!;
type Refresh = () => Promise<string | null>;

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
        else resolve(data.text);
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
  return async () => {
    const response = await request("refresh");
    if (!response.ok) throw Error();
    const reply = await response.json();
    if (reply.version !== 1 || reply.proof !== proof || !/^[a-f0-9]{48}$/.test(reply.key)) throw Error();
    key = reply.key;
    return reply.text === null ? null : checked(reply.text);
  };
}

function Session({ title, initial, read }: { title: string; initial: string; read?: Refresh }) {
  const [input, setInput] = useState({ id: "snapshot", revision: "1", text: initial });
  const [state, setState] = useState("Read only");
  const busy = state === "Checking…";
  const ended = state === "Refresh unavailable";
  async function refresh() {
    if (!read || busy || ended) return;
    setState("Checking…");
    let timer: number | undefined;
    try {
      const result = await Promise.race([read(), new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error()), 20000);
      })]);
      if (result === null || result === input.text) {
        setState("Up to date");
      } else {
        const text = checked(result);
        setInput({ ...input, revision: String(Number(input.revision) + 1), text });
        setState("Updated");
      }
    } catch {
      setState("Refresh unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  const label = ended ? "Refresh unavailable. Reopen to reconnect." : "Refresh document";
  return <Reader input={input} title={title} detail={state}
    tools={read && <button title={label} aria-label={label} disabled={busy || ended} onClick={refresh}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10a8 8 0 1 0 0 5M20 4v6h-6" /></svg>
    </button>}
    onReady={() => { document.title = "Scorro · Ready"; }} />;
}

try {
  const { version, title, text, channel, key, proof } = JSON.parse(data.textContent!);
  if (typeof title !== "string") throw Error();
  let read: Refresh | undefined;
  if (version === 2 && typeof key === "string" && /^[a-f0-9]{48}$/.test(key)) {
    if (channel === "bb" && parent !== window) read = bb(key);
    else if (channel === "tern" && typeof proof === "string" && /^[a-f0-9]{48}$/.test(proof)) read = tern(key, proof);
    else throw Error();
  } else if (version !== 1) throw Error();
  createRoot(host).render(<Session title={title} initial={checked(text)} read={read} />);
} catch {
  document.title = "Scorro · Failed";
  host.textContent = "Scorro couldn’t load this snapshot.";
} finally {
  data.remove();
}

import { useEffect, useRef, useState } from "react";
import { definePluginApp, useSdk } from "@get-bb/plugin-sdk/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk";
import { response, ticket } from "./contract";
import markdown, { assets as bundle } from "./generated/reader";
import pdf from "./generated/pdf";

const sessionPath = /^\/dev\/shm\/scorro-session-[a-z0-9_]{8}\/[^/]+\.(md|markdown)$/i;
type Target = Pick<PluginFileOpenerProps, "path" | "source">;

async function resolve(sdk: ReturnType<typeof useSdk>, { path, source }: Target, signal: AbortSignal) {
  const host = source.experimental_hostId;
  let hostId = host;
  let rootPath: string | undefined;
  if (source.kind === "thread-storage" && source.threadId) {
    const location = await sdk.threads.storageLocation({ threadId: source.threadId, signal });
    rootPath = location.storageRootPath;
    hostId = location.hostId;
  } else if (source.kind === "host" && !host && !source.environmentId && source.threadId) {
    hostId = (await sdk.threads.storageLocation({ threadId: source.threadId, signal })).hostId;
  } else if (source.kind === "workspace" && !source.environmentId && source.projectId) {
    const project = await sdk.projects.get({ projectId: source.projectId, signal });
    const roots = project.sources.filter(item => host ? item.hostId === host : item.isDefault);
    if (roots.length !== 1) return;
    hostId = roots[0].hostId;
    rootPath = roots[0].path;
  } else if (source.environmentId) {
    const env = await sdk.environments.get({ environmentId: source.environmentId, signal });
    hostId = env.hostId;
    if (source.kind === "workspace" && env.path) rootPath = env.path;
  }
  if (!hostId || (host && host !== hostId) || signal.aborted) return;
  if (source.kind !== "host") {
    if (!rootPath || path.split(/[\\/]/).some(part => !part || part === "." || part === "..") || path.includes(":")) return;
    path = rootPath.replace(/\/$/, "") + "/" + path;
  } else if (!path.startsWith("/") || path.split("/").includes("..")) return;
  return { hostId, path, rootPath };
}

type Reader = { key: string; refresh: () => Promise<string> };
function markdownText(file: { content: string; contentEncoding?: string; sizeBytes: number }) {
  if (file.contentEncoding !== "utf8" || typeof file.content !== "string" ||
      file.sizeBytes > 4194304 || file.content.length > file.sizeBytes || file.content.includes("\0") ||
      new TextEncoder().encode(file.content).length !== file.sizeBytes) return;
  return file.content;
}

export async function snapshot(sdk: ReturnType<typeof useSdk>, target: Target, signal: AbortSignal,
    bind?: (reader: Reader) => void) {
  const location = await resolve(sdk, target, signal);
  if (!location) return;
  const stillSelected = async () => {
    const current = await resolve(sdk, target, signal);
    return current && current.hostId === location.hostId && current.rootPath === location.rootPath &&
      current.path === location.path && !signal.aborted;
  };
  const { path } = location;
  const file = await sdk.files.read({ ...location, signal });
  if (signal.aborted || !await stillSelected()) return;
  if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || typeof file.content !== "string") return;
  const title = path.split("/").pop()!;
  const isPdf = /\.pdf$/i.test(title);
  let template = markdown;
  let payload;
  if (isPdf) {
    if (file.sizeBytes < 5 || file.sizeBytes > 64 * 1024 * 1024) return;
    if (file.contentEncoding !== "base64" && file.contentEncoding !== "utf8") return;
    if (file.contentEncoding === "utf8" && file.content.length > file.sizeBytes) return;
    const base64 = file.contentEncoding === "base64" ? file.content : encodeBytes(file.content);
    // Encoded length alone cannot distinguish the last one, two or three bytes.
    const padding = (3 - file.sizeBytes % 3) % 3;
    if (base64.length !== Math.ceil(file.sizeBytes / 3) * 4 ||
        !base64.endsWith("=".repeat(padding)) || base64.indexOf("=") !== (padding ? base64.length - padding : -1) ||
        /[^A-Za-z0-9+/=]/.test(base64) || !atob(base64.slice(0, 8)).startsWith("%PDF-")) return;
    const parts: string[] = [];
    for (let i = 0; i < base64.length; i += 262144)
      parts.push(`<script type="application/octet-stream" data-pdf>${base64.slice(i, i + 262144)}</script>`);
    template = pdf.replace("__SCORRO_PDF__", () => parts.join(""));
    payload = { size: file.sizeBytes };
  } else {
    let text = markdownText(file);
    if (text === undefined) return;
    let read: (() => Promise<string>) | undefined;
    if (sessionPath.test(path)) {
      if (target.source.kind !== "host" || text.length > 128) return;
      const descriptor = JSON.parse(text);
      if (descriptor?.v !== 1) return;
      let next = ticket.parse(descriptor.ticket);
      read = async () => {
        if (!await stillSelected()) throw Error();
        const reply = response.parse(await sdk.plugins.callRpc({
          pluginId: "scorro", method: "redeem", input: { hostId: location.hostId, ticket: next },
          signal, outputSchema: response,
        }));
        if (reply.ticket === next || reply.text.includes("\0") ||
            new TextEncoder().encode(reply.text).length > 4194304 || !await stillSelected()) throw Error();
        next = reply.ticket;
        return reply.text.replace(/^\uFEFF/, "");
      };
      text = await read();
    } else if (!path.startsWith("/dev/shm/")) {
      read = async () => {
        if (!await stillSelected()) throw Error();
        const value = markdownText(await sdk.files.read({ ...location, signal }));
        if (value === undefined || signal.aborted || !await stillSelected()) throw Error();
        return value;
      };
    }
    payload = { text };
    if (bind && read) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, "0")).join("");
      bind({ key, refresh: read });
      payload = { version: 2, channel: "bb", key, text };
    }
  }
  // The data element is inert. Escape the HTML parser's end tag delimiter
  // and use a callback so replacement tokens in Markdown stay literal.
  const json = JSON.stringify({ version: 1, title, ...payload }).replaceAll("<", "\\u003c");
  return template.replace("__SCORRO_SNAPSHOT__", () => json);
}

// bb may classify an all-text PDF as UTF-8. Each full chunk is divisible by three.
function encodeBytes(content: string) {
  const bytes = new TextEncoder().encode(content);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return parts.join("");
}

// Transferring detaches the buffer. Encode a static asset once across panes
// and give each opaque frame its own copy only when needed.
type Asset = keyof typeof bundle;
const encoded: Partial<Record<Asset, ArrayBuffer>> = {};
function bytes(name: Asset) {
  return (encoded[name] ??= new TextEncoder().encode(bundle[name]).buffer).slice(0);
}

function sendReader(target: Window, refresh?: MessagePort) {
  // Separate from the host read capability. Only serve the four fixed,
  // CSP-pinned scripts, each at most once per frame.
  const { port1, port2 } = new MessageChannel();
  const pending = new Set<Asset>(["ScorroParser", "ScorroMath", "ScorroSyntax", "ScorroDiagrams"]);
  port1.onmessage = ({ data }) => {
    if (!pending.delete(data)) return;
    const buffer = bytes(data);
    port1.postMessage({ name: data, buffer }, [buffer]);
    if (!pending.size) port1.close();
  };
  const script = bytes("script"), css = bytes("css");
  const transfers: Transferable[] = [script, css, port2];
  if (refresh) transfers.push(refresh);
  target.postMessage({ type: "scorro.reader.v2", script, css, components: port2, refresh }, "*", transfers);
  return port1;
}

function Frame({ path, source, Original }: PluginFileOpenerProps) {
  const sdk = useSdk();
  const reader = useRef<Reader | undefined>(undefined);
  const port = useRef<MessagePort | undefined>(undefined);
  const components = useRef<MessagePort | undefined>(undefined);
  function connect(frame: HTMLIFrameElement) {
    const current = reader.current;
    if (!frame.contentWindow || /\.pdf$/i.test(path)) return;
    components.current?.close();
    if (!current) {
      components.current = sendReader(frame.contentWindow);
      return;
    }
    port.current?.close();
    const { port1, port2 } = new MessageChannel();
    port.current = port1;
    let busy = false;
    port1.onmessage = async ({ data }) => {
      if (busy || port.current !== port1 || data?.version !== 1 || data.key !== current.key) return;
      busy = true;
      try {
        const text = await current.refresh();
        if (port.current === port1) port1.postMessage({ version: 1, text });
        busy = false;
      } catch {
        if (port.current === port1) port1.postMessage({ version: 1, error: true });
        port1.close();
      }
    };
    // srcdoc has an opaque origin. The port alone cannot authorize a refresh.
    components.current = sendReader(frame.contentWindow, port2);
  }
  const [html, setHtml] = useState<string | null>();
  const { kind, threadId, projectId, environmentId, experimental_hostId } = source;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void snapshot(sdk, { path, source: { kind, threadId, projectId, environmentId, experimental_hostId } }, signal, value => { reader.current = value; })
      .catch(() => undefined).then(value => { if (!signal.aborted) setHtml(value ?? null); });
    return () => {
      controller.abort();
      port.current?.close();
      port.current = undefined;
      components.current?.close();
      components.current = undefined;
      reader.current = undefined;
    };
  }, [sdk, path, kind, threadId, projectId, environmentId, experimental_hostId]);
  if (html === undefined) return <p role="status">Opening Scorro…</p>;
  if (!html) return sessionPath.test(path) ? <p role="status">Host session unavailable. Reopen from the host.</p> : <Original />;
  return <iframe title="Scorro reader" style={{ width: "100%", height: "100%", border: 0 }}
    onLoad={event => connect(event.currentTarget)} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} />;
}

export default definePluginApp(app => {
  app.slots.fileOpener({
    id: "reader", title: "Scorro", extensions: ["md", "markdown", "mdown", "mkd", "pdf"],
    component: props => props.experimental_lineRange
      ? <props.Original /> : <Frame key={JSON.stringify([props.path, props.source])} {...props} />,
  });
});

import { useEffect, useState } from "react";
import { definePluginApp, useSdk } from "@get-bb/plugin-sdk/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk";
import markdown from "./generated/reader";
import pdf from "./generated/pdf";

type Target = Pick<PluginFileOpenerProps, "path" | "source">;

export async function snapshot(sdk: ReturnType<typeof useSdk>, { path, source }: Target, signal: AbortSignal) {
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
  const file = await sdk.files.read({ hostId, path, rootPath, signal });
  if (signal.aborted) return;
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
    if (file.contentEncoding !== "utf8" || file.sizeBytes > 4194304 || file.content.length > file.sizeBytes ||
        file.content.includes("\0") || new TextEncoder().encode(file.content).length !== file.sizeBytes) return;
    payload = { text: file.content };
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

function Frame({ path, source, Original }: PluginFileOpenerProps) {
  const sdk = useSdk();
  const [html, setHtml] = useState<string | null>();
  const { kind, threadId, projectId, environmentId, experimental_hostId } = source;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void snapshot(sdk, { path, source: { kind, threadId, projectId, environmentId, experimental_hostId } }, signal)
      .catch(() => undefined).then(value => { if (!signal.aborted) setHtml(value ?? null); });
    return () => controller.abort();
  }, [sdk, path, kind, threadId, projectId, environmentId, experimental_hostId]);
  if (html === undefined) return <p role="status">Opening Scorro…</p>;
  if (!html) return <Original />;
  return <iframe title="Scorro reader" style={{ width: "100%", height: "100%", border: 0 }}
    sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} />;
}

export default definePluginApp(app => {
  app.slots.fileOpener({
    id: "reader", title: "Scorro", extensions: ["md", "markdown", "mdown", "mkd", "pdf"],
    component: props => props.experimental_lineRange
      ? <props.Original /> : <Frame key={JSON.stringify([props.path, props.source])} {...props} />,
  });
});

import { useEffect, useState } from "react";
import { definePluginApp, useSdk } from "@get-bb/plugin-sdk/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk";
import template from "./generated/reader";

type Target = Pick<PluginFileOpenerProps, "path" | "source">;

export async function snapshot(sdk: ReturnType<typeof useSdk>, { path, source }: Target, signal: AbortSignal) {
  const host = source.experimental_hostId;
  let hostId = host;
  let rootPath: string | undefined;
  if (source.kind === "thread-storage" && source.threadId) {
    const location = await sdk.threads.storageLocation({ threadId: source.threadId, signal });
    rootPath = location.storageRootPath;
    hostId = location.hostId;
  } else if (source.environmentId) {
    const env = await sdk.environments.get({ environmentId: source.environmentId, signal });
    hostId = env.hostId;
    if (source.kind === "workspace" && env.path) rootPath = env.path;
  }
  if (!hostId || (host && host !== hostId) || signal.aborted) return;
  if (source.kind !== "host") {
    if (!rootPath || path.split(/[\\/]/).some(part => !part || part === "." || part === "..") || path.includes(":")) return;
    path = rootPath.replace(/\/$/, "") + "/" + path;
  } else if (!path.startsWith("/")) return;
  const file = await sdk.files.read({ hostId, path, rootPath, signal });
  if (signal.aborted || file.contentEncoding !== "utf8" || file.sizeBytes > 4194304 || file.content.includes("\0")) return;
  const title = path.split("/").pop();
  // The data element is inert. Escape the HTML parser's end tag delimiter
  // and use a callback so replacement tokens in Markdown stay literal.
  const json = JSON.stringify({ version: 1, title, text: file.content }).replaceAll("<", "\\u003c");
  return template.replace("__SCORRO_SNAPSHOT__", () => json);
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
    id: "reader", title: "Scorro", extensions: ["md", "markdown", "mdown", "mkd"],
    component: props => props.experimental_lineRange
      ? <props.Original /> : <Frame key={JSON.stringify([props.path, props.source])} {...props} />,
  });
});

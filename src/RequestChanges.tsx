import { useEffect, useState } from "react";
import { api, type RequestReport } from "./api";

const letters = { modified: "M", added: "A", removed: "D" };
const labels = { modified: "Changed", added: "New", removed: "Deleted" };
// Sidelit only knows the files differ from when the request was sent, not who changed them.
export default function RequestChanges({ id, revision, root, machine, onOpen, report: supplied, agent = "the agent" }: { id: string; revision?: string; root?: string; machine?: string; onOpen: (path: string) => void; report?: RequestReport | null; agent?: string }) {
  const [loaded, setReport] = useState<RequestReport | null>();
  const report = supplied === undefined ? loaded : supplied;
  useEffect(() => {
    if (supplied !== undefined) return;
    let live = true;
    setReport(undefined);
    void (machine ? api.remoteRequestChanges(id) : api.requestChanges(id, revision)).then((next) => { if (live) setReport(next); }).catch(() => { if (live) setReport(null); });
    return () => { live = false; };
  }, [id, supplied, machine, revision]);
  if (report === undefined) return null;
  if (report === null) return <p className="request-changes">The change comparison is no longer available for this request. Document review marks are unchanged.</p>;
  const shown = (path: string) => root && path.startsWith(root + "/") ? path.slice(root.length + 1) : path.split("/").pop();
  const noun = machine ? `documents open from ${machine}` : "documents";
  // On another machine only the documents open here were compared, each read again from its host.
  const partial = !report.incomplete ? "" : machine ? ` Not every document open from ${machine} could be read again.` : " This folder was too large to check completely.";
  // Only documents are compared, so an empty list says nothing about code or other files.
  const covers = machine ? ` Only those are compared, not other files on ${machine}.` : " Only Markdown, HTML, and MDX documents are compared, not code or other files.";
  if (!report.files.length) return <p className="request-changes">No {noun} changed during this request.{covers}{partial}</p>;
  return <div className="request-changes">
    <p>Changed during this request, by {agent} or anything else:{partial}</p>
    <ul>{report.files.map((file) => <li key={file.path}>
      {file.status === "removed"
        ? <span className="request-file" title={file.path}><span className="tree-name">{shown(file.path)}</span></span>
        : <button className="request-file" title={file.path} onClick={() => onOpen(file.path)}><span className="tree-name">{shown(file.path)}</span></button>}
      <span className={`git-mark ${file.status}`} title={labels[file.status]} aria-label={labels[file.status]}>{letters[file.status]}</span>
    </li>)}</ul>
  </div>;
}

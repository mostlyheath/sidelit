import { useEffect, useState, type RefObject } from "react";
import { api, type Entry, type GitFile } from "./api";
import Icon from "./Icon";
import Outline from "./Outline";
import RequestsPanel from "./RequestsPanel";
import { Mark, type DocumentKind } from "./marks";
import { ErrorText } from "./MessageView";
import type { Heading } from "./headings";
import type { Requests } from "./requests";

const name = (path: string) => path.split("/").pop() ?? path;

export type SidebarView = "files" | "outline" | "changed" | "requests";

function GitMark({ status }: { status?: GitFile["status"] | "folder" }) {
  if (!status) return null;
  const label = status === "added" ? "Git: new, not committed" : status === "modified" ? "Git: changed since the last commit" : "Git: contains changed documents";
  return <span className={`git-mark ${status}`} title={label} aria-label={label}>{status === "added" ? "A" : status === "modified" ? "M" : ""}</span>;
}

function Folder({
  path,
  level = 0,
  refresh,
  active,
  open,
  git,
  marks,
}: {
  path: string;
  level?: number;
  refresh: number;
  active: string;
  open: (path: string) => void;
  git: Map<string, GitFile["status"] | "folder">;
  marks: Map<string, DocumentKind>;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<unknown>("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    let valid = true;
    void api
      .list(path)
      .then((list) => {
        if (valid) {
          setEntries(list);
          setError("");
        }
      })
      .catch((e) => {
        if (valid) setError(e);
      });
    return () => {
      valid = false;
    };
  }, [path, refresh]);
  const toggle = (p: string) => {
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(p)) {
        next.delete(p);
        void api.collapse(p).catch(setError);
      } else next.add(p);
      return next;
    });
  };
  return (
    <ul className="tree-list">
      {entries.map((entry) => (
        <li key={entry.path}>
          <button
            className={`tree-row ${active === entry.path ? "selected" : ""}`}
            style={{ paddingLeft: 12 + level * 16 }}
            title={entry.path}
            aria-current={active === entry.path ? "page" : undefined}
            aria-expanded={
              entry.directory ? expanded.has(entry.path) : undefined
            }
            onClick={() =>
              entry.directory ? toggle(entry.path) : open(entry.path)
            }
          >
            {entry.directory ? (
              <span
                className={
                  expanded.has(entry.path) ? "chevron expanded" : "chevron"
                }
              >
                <Icon type="chevron" />
              </span>
            ) : (
              <span className="tree-indent" />
            )}
            <Icon type={entry.directory ? "folder" : "file"} />
            <span className="tree-name">{entry.name}</span>
            {marks.has(entry.path) && <Mark kind={marks.get(entry.path)!} />}
            <GitMark status={git.get(entry.path)} />
          </button>
          {entry.directory && expanded.has(entry.path) && (
            <Folder
              path={entry.path}
              level={level + 1}
              refresh={refresh}
              active={active}
              open={open}
              git={git}
              marks={marks}
            />
          )}
        </li>
      ))}
      {!!error && (
        <li className="tree-error" role="status">
          <ErrorText error={error} doing="read that folder" />
        </li>
      )}
      {!entries.length && !error && (
        <li className="tree-empty">No previewable documents in this folder.</li>
      )}
    </ul>
  );
}

// The sidebar and its resize handle, as two siblings. The caller decides whether they are shown.
export default function Sidebar({
  asideRef, width, setWidth, workspace, nothingOpen, view, setView, gitFiles, requestCount, requests,
  docPath, hasDoc, serverUrl, outline, onPickHeading, details, requestsNote, onRequestsNoted, onInspect, report,
  onReveal, onOpenChange, onOpenChanged, active, refresh, open, gitMarks, documentMarks,
}: {
  asideRef: RefObject<HTMLElement | null>;
  width: number;
  setWidth: (width: number) => void;
  workspace: string;
  nothingOpen: boolean;
  view: SidebarView;
  setView: (view: SidebarView) => void;
  gitFiles: GitFile[];
  requestCount: number;
  requests: Requests;
  docPath: string | undefined;
  hasDoc: boolean;
  serverUrl: string;
  outline: Heading[];
  onPickHeading: (heading: Heading) => void;
  details: boolean;
  requestsNote: boolean;
  onRequestsNoted: () => void;
  onInspect: () => void;
  report: (e: unknown, doing?: string) => void;
  onReveal: Parameters<typeof RequestsPanel>[0]["onReveal"];
  onOpenChange: (id: string, path: string) => void;
  onOpenChanged: (path: string) => Promise<void>;
  active: string;
  refresh: number;
  open: (path: string) => Promise<void>;
  gitMarks: Map<string, GitFile["status"] | "folder">;
  documentMarks: Map<string, DocumentKind>;
}) {
  const resize = (e: React.PointerEvent) => {
    const start = e.clientX;
    const initial = width;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (event: PointerEvent) =>
      setWidth(Math.max(170, Math.min(440, initial + event.clientX - start)));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  return (
    <>
      <aside
        ref={asideRef}
        className="sidebar"
        style={{ width }}
        aria-label="Document sidebar"
      >
        <div className="workspace-heading">
          <Icon type="folder" />
          <span title={workspace}>
            {workspace ? name(workspace) : "No folder open"}
          </span>
        </div>
        {!nothingOpen && <div className="sidebar-views" role="group" aria-label="Sidebar view">
          <button aria-pressed={view === "files"} onClick={() => setView("files")}>Files</button>
          <button aria-pressed={view === "outline"} onClick={() => setView("outline")}>Outline</button>
          <button aria-pressed={view === "changed"} onClick={() => setView("changed")}>Changed{gitFiles.length ? ` ${gitFiles.length}` : ""}</button>
          {requestCount > 0 && <button className="views-late" title="Requests" aria-pressed={view === "requests"} onClick={() => setView("requests")}>Requests</button>}
        </div>}
        {nothingOpen ? null : view === "requests" && requestCount > 0 ? (
          <RequestsPanel store={requests} path={docPath} url={serverUrl || undefined} details={details}
            note={requestsNote} onNoted={onRequestsNoted}
            onInspect={onInspect} onError={report}
            onReveal={onReveal} onOpenChange={onOpenChange} />
        ) : view === "outline" ? (
          hasDoc && !serverUrl ? <Outline items={outline} onPick={onPickHeading} /> : <div className="tree-empty">Open a document to see its headings.</div>
        ) : view === "changed" ? (
          gitFiles.length ? <ul className="tree-list">
            {gitFiles.map((file) => <li key={file.path}>
              <button className={`tree-row ${active === file.path ? "selected" : ""}`} title={file.path} onClick={() => void onOpenChanged(file.path).catch(report)}>
                <Icon type="file" />
                <span className="tree-name">{workspace && file.path.startsWith(workspace + "/") ? file.path.slice(workspace.length + 1) : name(file.path)}</span>
                <GitMark status={file.status} />
              </button>
            </li>)}
          </ul> : <div className="tree-empty">No documents have changed since the last commit.</div>
        ) : workspace ? (
          <Folder
            key={workspace}
            path={workspace}
            refresh={refresh}
            active={active}
            open={(p) => void open(p).catch(report)}
            git={gitMarks}
            marks={documentMarks}
          />
        ) : (
          <div className="sidebar-empty">
            <p>Open a folder to see its documents.</p>
            <button onClick={() => void api.choose(true).catch(report)}>
              Open Folder…
            </button>
          </div>
        )}
      </aside>
      <div
        className="resize-handle"
        role="separator"
        aria-label="Sidebar width"
        aria-orientation="vertical"
        aria-valuemin={170}
        aria-valuemax={440}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={resize}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            setWidth(
              Math.max(
                170,
                Math.min(
                  440,
                  width + (e.key === "ArrowRight" ? 10 : -10),
                ),
              ),
            );
          }
        }}
      />
    </>
  );
}

import { isClipboard } from "./clipboard-page";
import { useEffect, useState, type ReactNode, type Ref } from "react";
import { api, type Entry, type GitFile } from "./api";
import Contained from "./Contained";
import Icon from "./Icon";
import { ContextMenu, menuPoint, type MenuPoint } from "./Menu";
import Outline from "./Outline";
import RequestsPanel from "./RequestsPanel";
import { Mark, type DocumentKind } from "./marks";
import { ErrorText } from "./MessageView";
import { Problem } from "./messages";
import { isRemote } from "./remote-id";
import type { Heading } from "./headings";
import type { Requests } from "./requests";

const name = (path: string) => path.split("/").pop() ?? path;

export type SidebarView = "files" | "outline" | "changed" | "reading" | "requests";

/** A context menu open on a row: what it is for, where it opened, and the row that gets focus back. */
interface RowMenu { path: string; at: MenuPoint; row: HTMLElement }
type ShowMenu = (menu: RowMenu) => void;

// A right-click, Control-click, Shift-F10, or the menu key on the row of a file or folder on this Mac opens its
// menu. The browser's own menu is held back on these rows only.
function rowMenu(path: string, show: ShowMenu) {
  if (isRemote(path) || isClipboard(path)) return {};
  return {
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault();
      show({ path, at: menuPoint(event, event.currentTarget), row: event.currentTarget });
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      if (!plain || !(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
      event.preventDefault();
      show({ path, at: menuPoint(event, event.currentTarget), row: event.currentTarget });
    },
  };
}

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
  menu,
}: {
  path: string;
  level?: number;
  refresh: number;
  active: string;
  open: (path: string) => void;
  git: Map<string, GitFile["status"] | "folder">;
  marks: Map<string, DocumentKind>;
  menu: ShowMenu;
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
            {...rowMenu(entry.path, menu)}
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
              menu={menu}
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
  reading, readingView, asideRef, width, setWidth, workspace, nothingOpen, view, setView, gitFiles, requestCount, requests,
  docPath, hasDoc, serverUrl, outline, onPickHeading, details, requestsNote, onRequestsNoted, onInspect, report,
  onReveal, onClearHistory, onOpenChange, onOpenChanged, active, refresh, open, gitMarks, documentMarks, switcher, files, changedHere = true,
}: {
  reading?: ReactNode;
  asideRef: Ref<HTMLElement>;
  width: number;
  setWidth: (width: number) => void;
  workspace: string;
  nothingOpen: boolean;
  readingView?: boolean;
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
  onClearHistory: () => void;
  onOpenChange: (id: string, path: string) => void;
  onOpenChanged: (path: string) => Promise<void>;
  active: string;
  refresh: number;
  open: (path: string) => Promise<void>;
  gitMarks: Map<string, GitFile["status"] | "folder">;
  documentMarks: Map<string, DocumentKind>;
  /** The machine switcher, in the heading's place. None with one Mac and no other machine: the heading is as it always was. */
  switcher?: ReactNode;
  /** Files for the machine the switcher chose, drawn above this Mac's own folder. The folder's tree stays mounted in its
   *  one place whatever is shown, hidden while another machine is, so its open folders are as they were on return. */
  files?: { list: ReactNode; hideLocal: boolean; localLabel?: string };
  /** The Changed view lists this Mac's folder, so it is offered only while the sidebar shows this Mac. */
  changedHere?: boolean;
}) {
  const [menu, setMenu] = useState<RowMenu>();
  // The menu belongs to a row of this Mac: when that row is hidden (the sidebar turned to another machine) or gone, the
  // menu goes too. Focus in it moves to the switcher, else the first row that can be seen, never onto a hidden row.
  useEffect(() => {
    if (!menu || (menu.row.isConnected && !menu.row.closest("[hidden]"))) return;
    const held = document.activeElement?.closest(".context-menu");
    setMenu(undefined);
    if (!held) return;
    const aside = document.querySelector(".sidebar") ?? document;
    const seen = [...aside.querySelectorAll<HTMLElement>(".machine-control, .tree-row")].find((el) => !el.closest("[hidden]"));
    seen?.focus();
  });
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
  // What is drawn, and marked pressed: Files stands in for Changed while another machine is shown, which has none, and
  // the person's own choice comes back with This Mac.
  const drawn: SidebarView = view === "changed" && !changedHere ? "files" : view;
  return (
    <>
      <aside
        ref={asideRef}
        className="sidebar"
        style={{ width }}
        aria-label="Document sidebar"
      >
        {switcher ?? <div className="workspace-heading">
          <Icon type="folder" />
          <span title={workspace}>
            {workspace ? name(workspace) : "No folder open"}
          </span>
        </div>}
        {!nothingOpen && <div className="sidebar-views" role="group" aria-label="Sidebar view">
          <div className="views-line">
          <button aria-pressed={drawn === "files"} onClick={() => setView("files")}>Files</button>
          {!readingView && <button aria-pressed={drawn === "outline"} onClick={() => setView("outline")}>Outline</button>}
          {changedHere && <button aria-pressed={drawn === "changed"} onClick={() => setView("changed")}>Changed{gitFiles.length ? ` ${gitFiles.length}` : ""}</button>}
          </div>
          <div className="views-line">
          <button aria-pressed={drawn === "reading"} title="New since you read it" onClick={() => setView("reading")}>Reading</button>
          {requestCount > 0 && <button className="views-late" title="Requests" aria-pressed={drawn === "requests"} onClick={() => setView("requests")}>Requests</button>}
          </div>
        </div>}
        {nothingOpen ? null : drawn === "reading" ? reading : drawn === "requests" && requestCount > 0 ? (
          <RequestsPanel store={requests} path={docPath} url={serverUrl || undefined} details={details}
            note={requestsNote} onNoted={onRequestsNoted}
            onInspect={onInspect} onError={report} onClear={onClearHistory}
            onReveal={onReveal} onOpenChange={onOpenChange} />
        ) : drawn === "outline" ? (
          hasDoc && !serverUrl ? <Outline items={outline} onPick={onPickHeading} /> : <div className="tree-empty">Open a document to see its headings.</div>
        ) : drawn === "changed" ? (
          gitFiles.length ? <ul className="tree-list">
            {gitFiles.map((file) => <li key={file.path}>
              <button className={`tree-row ${active === file.path ? "selected" : ""}`} title={file.path} onClick={() => void onOpenChanged(file.path).catch(report)}
                {...rowMenu(file.path, setMenu)}>
                <Icon type="file" />
                <span className="tree-name">{workspace && file.path.startsWith(workspace + "/") ? file.path.slice(workspace.length + 1) : name(file.path)}</span>
                <GitMark status={file.status} />
              </button>
            </li>)}
          </ul> : <div className="tree-empty">No documents have changed since the last commit.</div>
        ) : <>
          {files?.list}
          <div className={files?.localLabel ? "local-folder machine-section" : "local-folder"} hidden={files?.hideLocal}
            role={files?.localLabel ? "region" : undefined} aria-label={files?.localLabel ? "Folder" : undefined}>
            {files?.localLabel && <h3 className="machine-section-label" title={files.localLabel}>Folder<span>{files.localLabel}</span></h3>}
            {workspace ? (
              <Folder
                key={workspace}
                path={workspace}
                refresh={refresh}
                active={active}
                open={(p) => void open(p).catch(report)}
                git={gitMarks}
                marks={documentMarks}
                menu={setMenu}
              />
            ) : (
              <div className="sidebar-empty">
                <p>Open a folder to see its documents.</p>
                <button onClick={() => void api.choose(true).catch(report)}>
                  Open Folder…
                </button>
              </div>
            )}
          </div>
        </>}
        {menu && <Contained name="The menu">
          <ContextMenu label={name(menu.path)} at={menu.at} from={menu.row} onClose={() => setMenu(undefined)}
            items={[{ label: "Reveal in Finder", onSelect: () => void api.reveal(menu.path)
              // Rust's refusals are sentences for the person that name no file.
              .catch((e) => report(typeof e === "string" ? new Problem(e) : e, "show it in the Finder")) }]} />
        </Contained>}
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

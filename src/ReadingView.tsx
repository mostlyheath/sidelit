import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { prepareParser } from "@sidelit/scorro/loader";
import { api } from "./api";
import { clipboardLink, isClipboard } from "./clipboard-page";
import { isRemote, machineOf } from "./remote-id";
import type { ReadingPreferences } from "./scorro/Appearance";
import type { ReadingWorkspace } from "./ReadingTools";
import Contained from "./Contained";
import { annotations, type AnnotationFile } from "./annotations";
import { useQuestionIndex } from "./question-library";
import type { QuestionLibrary, ReadingTarget } from "./scorro/memory";
import { useReadingTime, type Reading } from "./reading";
import { dirty, type Document } from "./documents";

const MacReader = lazy(() => import("./scorro/MacReader"));
const loadReader = () => import("./scorro/Reader").then(({ ConfiguredReader }) => ({ default: ConfiguredReader }));
const FallbackReader = lazy(loadReader);
let loaded: typeof import("./scorro/Reader").ConfiguredReader | undefined;

export function prepareReadingView() {
  if (!loaded) void loadReader().then(module => { loaded = module.default; }, () => {});
}

// Read and Scorro share one DOM Selection. Remember the original endpoints, including direction.
// Edit and Source own their selections and must not receive a programmatic selection change.
export function rememberReadSelection({ path, revision }: Document) {
  const selection = window.getSelection();
  const editor = document.querySelector(".rich-editor.reading .ProseMirror");
  if (!editor || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  if (!anchorNode || !focusNode || !editor.contains(anchorNode) || !editor.contains(focusNode)) return;
  const original = selection.getRangeAt(0).cloneRange();
  const { startContainer, startOffset, endContainer, endOffset } = original;
  const text = original.toString();
  return (now: Document) => {
    if (now.path !== path || now.revision !== revision || now.mode !== "rendered" ||
      !editor.isConnected || !editor.closest(".rich-editor.reading") ||
      !editor.contains(anchorNode) || !editor.contains(focusNode) ||
      original.startContainer !== startContainer || original.startOffset !== startOffset ||
      original.endContainer !== endContainer || original.endOffset !== endOffset || original.toString() !== text) return false;
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    return true;
  };
}

/** The desktop reading surface. Only the editor-first preference uses the optional preview dialog.
 * A watcher can replace the buffer underneath us. Keep the current passage until the reader accepts that change. */
export default function ReadingView({ doc, title, file, reading, direct, target, visit, onRemoteLink, onClose, workspace, preferences }: {
  preferences: ReadingPreferences;
  workspace?: ReadingWorkspace;
  reading: Reading;
  direct?: boolean;
  target?: ReadingTarget;
  visit: (path: string, target: ReadingTarget) => void;
  onRemoteLink: (from: string, href: string) => Promise<void>;
  file: AnnotationFile;
  doc: Document;
  title: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(false);
  const clipboard = isClipboard(doc.path);
  const machine = machineOf(doc.path);
  const history = useMemo(() => clipboard ? undefined : reading.scorro(doc.path), [clipboard, reading, doc.path]);
  const [Reader, setReader] = useState<typeof FallbackReader | typeof loaded>(undefined);
  const { status, memory, reason } = useSyncExternalStore(file.subscribe, file.snapshot);
  const [confirmDiscard, setConfirmDiscard] = useState<number>();
  // Revision numbers restart on tab open. Only a saved snapshot can share a
  // revision across sessions. Unsaved text gets a fresh namespace per tab.
  const snapshot = () => ({
    revision: dirty(doc) ? "draft:" + file.session + ":" + doc.revision : "disk:" + doc.disk.hash,
    sequence: doc.revision,
    text: doc.text,
  });
  const [input, setInput] = useState(snapshot);
  const [linkFailed, setLinkFailed] = useState(false);
  const changed = input.sequence !== doc.revision;
  const [ready, setReady] = useState<string>();
  useReadingTime(reading, direct && ready === input.revision && !changed ? doc.path : undefined, input.text);
  const [requested, setRequested] = useState(false);
  const [missing, setMissing] = useState(false);
  const index = useQuestionIndex(requested || !!memory?.notes.some(q => q.linkedAnswer), doc.path, () => reading.flush());
  const library: QuestionLibrary = {
    target,
    prepare: () => setRequested(true),
    questions: index?.documents.flatMap(d => d.path === doc.path || !reading.has(d.path) ? [] :
      d.questions.filter(q => !q.answered).map(q => ({ path: d.path, id: q.id, text: q.text }))) ?? [],
    async link(path, noteId, evidence) {
      const source = index?.documents.find(d => d.path === path);
      if (changed || !source?.token || path === doc.path || evidence.id !== memory?.id || !reading.has(path)) return false;
      // An explicit link needs a return destination even on a quick visit.
      await reading.seen(doc.path, input.text, () => mounted.current && !changed);
      await reading.flush();
      if (!mounted.current || !reading.has(path) || !reading.has(doc.path)) return false;
      const token = await annotations.link(path, source.id, source.token, noteId, evidence);
      if (!token) return false;
      return async () => !!(await annotations.link(path, source.id, token, noteId, null));
    },
    visit(passage, noteId) {
      const dest = index?.documents.find(d => d.id === passage.id);
      if (!dest || !reading.has(dest.path)) { setMissing(true); return; }
      visit(dest.path, { passage, back: { path: doc.path, noteId } });
    },
  };
  const back = target?.back;
  const loadImage = useCallback((reference: string) =>
    (isRemote(doc.path) ? api.remoteImage : api.image)(doc.path, reference), [doc.path]);
  const close = () => {
    reading.rememberReader();
    dialog.current?.close();
    onClose();
  };
  const onLink = useCallback((href: string) => {
    if (clipboard && !clipboardLink(href)) { setLinkFailed(true); return; }
    const opening = isRemote(doc.path) ? onRemoteLink(doc.path, href) : api.link(clipboard ? null : doc.path, href);
    void opening.catch(() => setLinkFailed(true));
  }, [clipboard, doc.path, onRemoteLink]);

  useLayoutEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    element?.showModal();
    // Fetch the parser in parallel with the lazy reader and its styles.
    prepareParser();
    // On a warm open the cached reader would otherwise try to focus its pane while the dialog is hidden.
    if (loaded) setReader(() => loaded);
    else void loadReader().then(module => {
      loaded = module.default;
      if (mounted.current) setReader(() => module.default);
    }, () => { if (mounted.current) setReader(() => FallbackReader); });
    return () => { mounted.current = false; reading.rememberReader(); element?.close(); };
  }, [reading]);

  const opening = workspace
    ? <div className="reading-opening"><span role="status">Opening…</span><button onClick={close}>Open Source</button></div>
    : <button onClick={close}>Cancel opening reader</button>;
  const contents = <>
    <div className="scorro-preview-body">
      <Contained name="Reading view" note="You can open Source from the View menu." resetKey={input.revision}>
        <Suspense fallback={opening}>
          {workspace?.macText?.enabled && memory ? <MacReader key={input.revision} workspace={workspace}
            input={{ id: memory.id, revision: input.revision, text: input.text }} onReady={setReady}
            title={title + (machine ? " · read only" : dirty(doc) && !changed ? " · Unsaved draft" : "")}
            prefs={preferences[0]} leave={() => workspace.macText?.set(false)} />
          : Reader && memory ? <Reader library={memory.temporary ? undefined : library} onReady={setReady} history={history} memory={memory} input={{ id: memory.id, revision: input.revision, text: input.text }}
            title={title} detail={machine ? "on " + machine + " · read only" : dirty(doc) && !changed ? "Unsaved draft" : undefined}
            preferences={preferences} destination={target} workspace={workspace} onClose={workspace ? undefined : close} onLink={onLink} loadImage={clipboard ? undefined : loadImage} /> : opening}
        </Suspense>
      </Contained>
    </div>
    {back && <div className="scorro-preview-notice">
      <button onClick={() => visit(back.path, { noteId: back.noteId })}>← Back to question</button>
    </div>}
    {missing && <div className="scorro-preview-notice" role="alert">
      The linked document isn’t available in Reading. Open it and try again.
      <button onClick={() => setMissing(false)}>Dismiss</button>
    </div>}
    {status === "newer" && <div className="scorro-preview-notice" role="alert">
      A newer version saved these annotations. They were left untouched.
    </div>}
    {status === "unavailable" && <div className="scorro-preview-notice" role="alert">
      Reading annotations couldn’t be loaded. You can still read this document.
      <button onClick={file.retry}>Retry</button>
    </div>}
    {status === "failed" && <div className="scorro-preview-notice" role="alert">
      {confirmDiscard !== undefined ? <>
        Discard unsaved annotations and reload the last saved copy?
        <button onClick={() => setConfirmDiscard(undefined)}>Cancel</button>
        <button onClick={() => { setConfirmDiscard(undefined); file.discard(confirmDiscard); }}>Discard unsaved annotations</button>
      </> : <>
        Reading annotations couldn’t be saved. {reason}
        <button onClick={file.retry}>Retry</button>
        <button onClick={() => setConfirmDiscard(file.revision)}>Discard changes…</button>
      </>}
    </div>}
    {changed && <div className="scorro-preview-notice" role="status">
      A newer version is available.
      <button onClick={() => {
        // Capture while the old pane and its decorations still have their
        // original geometry, even if its scroll event hasn't fired yet.
        reading.rememberReader();
        setInput(snapshot());
      }}>Read updated version</button>
    </div>}
    {!workspace && doc.pending && <div className="scorro-preview-notice" role="status">
      {doc.pending.snapshot ? "The file changed on disk." : "The file is unavailable."}
      <button onClick={close}>Return to document</button>
    </div>}
    {linkFailed && <div className="scorro-preview-notice" role="alert">
      Sidelit couldn’t open the link.
      <button onClick={() => setLinkFailed(false)}>Dismiss</button>
    </div>}
  </>;
  if (workspace) return <section className="reading-document" aria-label="Reading view">{contents}</section>;
  // Only an explicit preview from the classic workspace returns to the editor.
  return <dialog ref={dialog} className="scorro-preview" aria-label="Reading View"
    onCancel={(event) => { event.preventDefault(); close(); }}>
    {contents}
  </dialog>;
}

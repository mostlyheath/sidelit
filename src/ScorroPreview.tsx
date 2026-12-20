import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { prepareParser } from "@sidelit/scorro/loader";
import { api } from "./api";
import Contained from "./Contained";
import type { AnnotationFile } from "./annotations";
import type { Reading } from "./reading";
import { dirty, type Document } from "./documents";

const loadReader = () => import("./scorro/Reader").then(({ Reader }) => ({ default: Reader }));
const Reader = lazy(loadReader);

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

/** An independent read-only surface. Keep the original editor mounted with its undo stack and scroll position.
 * A watcher can replace the buffer underneath us. Keep the current passage until the reader accepts that change. */
export default function ScorroPreview({ doc, title, file, reading, onClose }: {
  reading: Reading;
  file: AnnotationFile;
  doc: Document;
  title: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const history = useMemo(() => reading.scorro(doc.path), [reading, doc.path]);
  const [open, setOpen] = useState(false);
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
  const loadImage = useCallback((reference: string) => api.image(doc.path, reference), [doc.path]);
  const close = () => {
    reading.rememberReader();
    dialog.current?.close();
    onClose();
  };
  const onLink = useCallback((href: string) => {
    void api.link(doc.path, href).catch(() => setLinkFailed(true));
  }, [doc.path]);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // Fetch the parser in parallel with the lazy reader and its styles.
    prepareParser();
    void loadReader().catch(() => {});
    // On a warm open the cached reader would otherwise try to focus its pane while the dialog is hidden.
    setOpen(true);
    return () => { reading.rememberReader(); element.close(); };
  }, [reading]);

  return <dialog ref={dialog} className="scorro-preview" aria-label="Scorro Reader"
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="scorro-preview-body">
      <Contained name="Scorro Reader" note="Press Escape to return to your document." resetKey={input.revision}>
        <Suspense fallback={<button onClick={close}>Cancel opening Scorro</button>}>
          {open && (memory ? <Reader history={history} memory={memory} input={{ id: memory.id, revision: input.revision, text: input.text }}
            title={dirty(doc) && !changed ? title + " · Unsaved draft" : title}
            onClose={close} onLink={onLink} loadImage={loadImage} /> : <button onClick={close}>Cancel opening Scorro</button>)}
        </Suspense>
      </Contained>
    </div>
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
    {doc.pending && <div className="scorro-preview-notice" role="status">
      {doc.pending.snapshot ? "The file changed on disk." : "The file is unavailable."}
      <button onClick={close}>Return to document</button>
    </div>}
    {linkFailed && <div className="scorro-preview-notice" role="alert">
      Sidelit couldn’t open the link.
      <button onClick={() => setLinkFailed(false)}>Dismiss</button>
    </div>}
  </dialog>;
}

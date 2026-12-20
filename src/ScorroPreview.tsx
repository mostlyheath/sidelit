import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { prepareParser } from "@sidelit/scorro/loader";
import { api } from "./api";
import Contained from "./Contained";
import type { ReadingMemory } from "./scorro/memory";
import { dirty, type Document } from "./documents";

const Reader = lazy(() => import("./scorro/Reader").then(({ Reader }) => ({ default: Reader })));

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
export default function ScorroPreview({ doc, title, memory, onClose }: {
  memory: ReadingMemory;
  doc: Document;
  title: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { id } = memory;
  const snapshot = () => ({ id, revision: String(doc.revision), text: doc.text });
  const [input, setInput] = useState(snapshot);
  const [linkFailed, setLinkFailed] = useState(false);
  const changed = input.revision !== String(doc.revision);
  const close = () => {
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
    // On a warm open the cached reader would otherwise try to focus its pane while the dialog is hidden.
    setOpen(true);
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="scorro-preview" aria-label="Scorro Reader"
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="scorro-preview-body">
      <Contained name="Scorro Reader" note="Press Escape to return to your document." resetKey={input.revision}>
        <Suspense fallback={<button onClick={close}>Cancel opening Scorro</button>}>
          {open && <Reader memory={memory} input={input} title={dirty(doc) && !changed ? title + " · Unsaved draft" : title}
            onClose={close} onLink={onLink} />}
        </Suspense>
      </Contained>
    </div>
    {changed && <div className="scorro-preview-notice" role="status">
      A newer version is available.
      <button onClick={() => setInput(snapshot())}>Read updated version</button>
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

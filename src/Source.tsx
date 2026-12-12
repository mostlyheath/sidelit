import { clipboardLink, isClipboard } from "./clipboard-page";
import { anchorAt, useReadingTime, type Anchor, type Reading } from "./reading";
import { SCROLL_BY } from "./uncover";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { api } from "./api";
import { MONOSPACE_FONT, isLightTheme, isStillwater, type ResolvedTheme } from "./appearance";
import type { EditorHistory } from "./history";
import * as monaco from "monaco-editor/editor/editor.api.js";
import { languageFor } from "./source-languages";
import { sourceSelection, type SelectionContext } from "./inspection";
import type { ChangeSet } from "./changes";
import { claimJump, type Jump } from "./jump";
import { isRemote, REMOTE_PREFIX } from "./remote-id";
import "monaco-editor/features/register.all.js";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
const views = new Map<string, monaco.editor.ICodeEditorViewState>();
const models = new Map<string, monaco.editor.ITextModel>();
// The compared version of each document, kept when the comparison closes and disposed with the document. Monaco
// disposes a diff editor's view model a tick after the editor, and until then it can still be computing: a model
// disposed or changed in that tick makes the diff worker answer with nothing, and the view model throws "no diff
// result available" (or a line range error) as an unhandled rejection. A later comparison sets the text again.
const originals = new Map<string, monaco.editor.ITextModel>();
function applyTheme(theme: ResolvedTheme) {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue(`--${name}`).trim();
  monaco.editor.defineTheme("sidelit-one", {
    base: isLightTheme(theme) ? "vs" : "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: color("text").slice(1) },
      {
        token: "comment",
        foreground: color("muted").slice(1),
        fontStyle: "italic",
      },
      { token: "keyword", foreground: color("syntax-keyword").slice(1) },
      { token: "string", foreground: color("syntax-string").slice(1) },
      { token: "number", foreground: color("syntax-number").slice(1) },
      { token: "type", foreground: color("syntax-type").slice(1) },
      { token: "variable", foreground: color("syntax-variable").slice(1) },
      { token: "string.link", foreground: color("accent").slice(1) },
      ...(isStillwater(theme)
        ? [
            { token: "tag", foreground: color("syntax-function").slice(1) },
            { token: "metatag", foreground: color("syntax-function").slice(1) },
            { token: "attribute.name", foreground: color("syntax-type").slice(1) },
            { token: "attribute.value", foreground: color("syntax-string").slice(1) },
          ]
        : []),
    ],
    colors: {
      "editor.background": color("paper"),
      "editor.foreground": color("text"),
      "editorLineNumber.foreground": color("muted"),
      "editorLineNumber.activeForeground": color("text"),
      "editorCursor.foreground": color("cursor"),
      "editor.selectionBackground": color("selected"),
      "editor.inactiveSelectionBackground": color("selected"),
      "editor.lineHighlightBackground": color("chrome"),
      "editorGutter.background": color("paper"),
      "editorWidget.background": color("chrome"),
      "editorWidget.border": color("line"),
      "editorWidget.foreground": color("text"),
      "input.background": color("paper"),
      "input.foreground": color("text"),
      "input.border": color("line"),
      focusBorder: color("accent"),
      "diffEditor.border": color("line"),
      "diffEditorGutter.insertedLineBackground": `${color("diff-inserted")}22`,
      "diffEditorGutter.removedLineBackground": `${color("diff-removed")}22`,
      "diffEditor.insertedTextBackground": `${color("diff-inserted")}33`,
      "diffEditor.removedTextBackground": `${color("diff-removed")}33`,
      ...(isStillwater(theme)
        ? {
            "editorBracketHighlight.foreground1": color("syntax-number"),
            "editorBracketHighlight.foreground2": color("syntax-keyword"),
            "editorBracketHighlight.foreground3": color("syntax-function"),
            "editorBracketHighlight.unexpectedBracket.foreground": color("error"),
          }
        : {}),
    },
  });
  monaco.editor.setTheme("sidelit-one");
}
// The model whose text disposeSource is clearing; the editor showing it must not take that for an edit.
let discarding: monaco.editor.ITextModel | undefined;
export function disposeSource(path: string) {
  const model = models.get(path);
  if (model && !model.isDisposed()) {
    // Monaco keeps a disposed model's undo steps and gives them back to the next model with the same address, so a
    // document opened again would undo into what was typed before it closed (SID-50). Setting the text drops them.
    discarding = model;
    try { model.setValue(""); } finally { discarding = undefined; }
    model.dispose();
  }
  models.delete(path);
  originals.get(path)?.dispose();
  originals.delete(path);
  views.delete(path);
}
export default function Source({
  reading,
  path,
  text,
  onChange,
  theme,
  fontSize,
  fontFamily = MONOSPACE_FONT,
  caret = true,
  original,
  readOnly = false,
  history,
  onTextSelection,
  changes,
  changeNav,
  jump,
  onJumpMissed,
  follow,
  onLink,
}: {
  reading?: Reading;
  path: string;
  text: string;
  onChange: (text: string) => void;
  theme: ResolvedTheme;
  fontSize: number;
  fontFamily?: string;
  // Whether the caret blinks (Settings → Appearance, SID-109). Only an option changes, never the model.
  caret?: boolean;
  original?: string;
  readOnly?: boolean;
  history: Ref<EditorHistory>;
  onTextSelection?: (selection: SelectionContext | null) => void;
  changes?: ChangeSet;
  changeNav?: { index: number; nonce: number };
  jump?: Jump;
  onJumpMissed?: (jump: Jump) => void;
  // A walkthrough is up: when the pane's height changes, the selected passage stays in view.
  follow?: boolean;
  // A link opened in a document on another machine. The app resolves it there; local links go to Rust.
  onLink?: (href: string) => void;
}) {
  useReadingTime(reading, path, text);
  const root = useRef<HTMLDivElement>(null);
  const selecting = useRef(onTextSelection);
  selecting.current = onTextSelection;
  const selected = useRef(false);
  const captureSelection = () => {
    const code = editor.current;
    if (!selecting.current || !code || "getModifiedEditor" in code) return;
    const model = code.getModel(), range = code.getSelection();
    if (!model || !range) return;
    const start = range.getStartPosition(), place = code.getScrolledVisiblePosition(start), bounds = root.current!.getBoundingClientRect();
    const context = sourceSelection(model.getValue(), model.getOffsetAt(start), model.getOffsetAt(range.getEndPosition()),
      place ? { x: bounds.x + place.left, y: bounds.y + place.top, width: 1, height: place.height } : undefined);
    // Most key presses have no selection; do not re-render the app for each one.
    if (context || selected.current) selecting.current(context ?? null);
    selected.current = !!context;
  };
  const editor = useRef<
    | monaco.editor.IStandaloneCodeEditor
    | monaco.editor.IStandaloneDiffEditor
    | null
  >(null);
  const callback = useRef(onChange);
  callback.current = onChange;
  const linkTo = useRef(onLink);
  linkTo.current = onLink;
  const changing = useRef(false);
  useImperativeHandle(history, () => (action) => {
    const current = editor.current;
    if (!current || readOnly) return;
    if ("getOriginalEditor" in current && current.getOriginalEditor().hasTextFocus()) return;
    const code = "getModifiedEditor" in current ? current.getModifiedEditor() : current;
    code.focus();
    code.trigger("sidelit", action, null);
  }, [readOnly]);
  useEffect(() => {
    // Only a file on this Mac gets a file URI.
    const uri = isClipboard(path) ? monaco.Uri.parse(path)
      : isRemote(path) ? monaco.Uri.from({ scheme: "sidelit-remote", path: path.slice(REMOTE_PREFIX.length - 1) })
      : monaco.Uri.file(path);
    const language = languageFor(path);
    let model = models.get(path);
    if (!model) {
      model = monaco.editor.createModel(text, language, uri);
      models.set(path, model);
    }
    if (model.getValue() !== text) model.setValue(text);
    applyTheme(theme);
    const options = {
      automaticLayout: true,
      readOnly,
      wordWrap: "on" as const,
      minimap: { enabled: false },
      fontFamily,
      fontSize,
      lineHeight: Math.round(fontSize * 1.5),
      cursorBlinking: caret ? ("blink" as const) : ("solid" as const),
      padding: { top: 24 },
      scrollBeyondLastLine: false,
      theme: "sidelit-one",
      fixedOverflowWidgets: true,
    };
    let untrack: (() => void) | undefined;
    let scrolling: monaco.IDisposable | undefined;
    let previous: monaco.editor.ITextModel | undefined;
    if (original !== undefined) {
      const diff = monaco.editor.createDiffEditor(root.current!, {
        ...options,
        renderSideBySide: true,
        useInlineViewWhenSpaceIsLimited: false,
        originalEditable: false,
        ignoreTrimWhitespace: false,
        renderGutterMenu: true,
      });
      previous = originals.get(path);
      if (!previous || previous.isDisposed()) {
        previous = monaco.editor.createModel(original, language);
        originals.set(path, previous);
      } else previous.setValue(original);
      diff.setModel({ original: previous, modified: model });
      editor.current = diff;
    } else {
      const code = monaco.editor.create(root.current!, { ...options, model, overviewRulerLanes: 0, overviewRulerBorder: false, hideCursorInOverviewRuler: true });
      editor.current = code;
      const view = views.get(path);
      if (view) code.restoreViewState(view);
      if (reading) {
        const height = (line: number) => code.getBottomForLineNumber(line) - code.getTopForLineNumber(line);
        const restore = (anchor: Anchor) => {
          const line = anchor.block + 1;
          code.setScrollTop(line <= model.getLineCount() && (anchor.block || anchor.offset)
            ? code.getTopForLineNumber(line) + height(line) * anchor.offset / 1e6 : 0);
        };
        const capture = () => {
          let line = code.getVisibleRanges()[0]?.startLineNumber ?? 1;
          const top = code.getScrollTop();
          // Monaco starts at the first fully visible line.
          if (line > 1 && code.getTopForLineNumber(line) > top) line--;
          return anchorAt(line - 1, top - code.getTopForLineNumber(line), height(line));
        };
        const anchor = reading.anchor(path, "source");
        if (!view && anchor) restore(anchor);
        untrack = reading.track(path, "source", capture, restore);
        scrolling = code.onDidScrollChange(event => {
          if (!event.scrollTopChanged || model === discarding || changing.current) return;
          reading.move(path, "source", capture());
        });
      }
    }
    // A request panel floating over the passage asks the document to scroll it clear.
    const scrollBy = (event: Event) => { if (editor.current && "getScrollTop" in editor.current) editor.current.setScrollTop(editor.current.getScrollTop() + (event as CustomEvent<number>).detail); };
    window.addEventListener(SCROLL_BY, scrollBy);
    const links = monaco.editor.registerLinkOpener({
      open: (resource) => {
        if (isClipboard(path)) {
          const href = resource.toString();
          if (clipboardLink(href)) void api.link(null, href).catch(() => {});
        } else if (isRemote(path)) linkTo.current?.(resource.toString());
        else void api.link(path, resource.toString()).catch(console.error);
        return true;
      },
    });
    const listener = model.onDidChangeContent(() => {
      if (!changing.current && model !== discarding) callback.current(model!.getValue());
    });
    return () => {
      if (
        !model.isDisposed() &&
        editor.current &&
        "getValue" in editor.current
      ) {
        const view = editor.current.saveViewState();
        if (view) views.set(path, view);
      }
      window.removeEventListener(SCROLL_BY, scrollBy);
      untrack?.();
      scrolling?.dispose();
      links.dispose();
      listener.dispose();
      editor.current?.dispose();
      editor.current = null;
    };
  }, [path, original !== undefined]);
  useEffect(() => {
    const model = models.get(path);
    if (model && model.getValue() !== text) {
      changing.current = true;
      const view = editor.current?.saveViewState();
      model.setValue(text);
      if (view && editor.current && "getValue" in editor.current)
        editor.current.restoreViewState(
          view as monaco.editor.ICodeEditorViewState,
        );
      changing.current = false;
    }
    if (
      editor.current &&
      !("getValue" in editor.current) &&
      original !== undefined
    )
      editor.current.getModel()?.original.setValue(original);
  }, [path, text, original]);
  useEffect(() => {
    const code = editor.current;
    if (!code || !("getValue" in code)) return;
    // The strip at the right edge shows only while changes are marked.
    const mark = getComputedStyle(root.current!).getPropertyValue("--muted").trim() || "#888888";
    code.updateOptions({ overviewRulerLanes: changes?.changes.length ? 3 : 0, overviewRulerBorder: false });
    const collection = code.createDecorationsCollection((changes?.changes ?? []).map((change, index) => ({
      range: new monaco.Range(change.line, 1, Math.max(change.line, change.endLine), 1),
      options: {
        overviewRuler: { color: mark, position: monaco.editor.OverviewRulerLane.Full },
        isWholeLine: true,
        className: change.kind === "removed" ? undefined : "source-change" + (index === changeNav?.index ? " active" : ""),
        linesDecorationsClassName: change.kind === "removed" ? "source-change-removed" : "source-change-bar" + (index === changeNav?.index ? " active" : ""),
      },
    })));
    return () => collection.clear();
  }, [changes, changeNav?.index, path, theme]);
  useEffect(() => {
    const code = editor.current;
    const change = changes?.changes[changeNav?.index ?? 0];
    if (code && "getValue" in code && change && changeNav?.nonce) { code.layout(); code.revealLineInCenter(change.line); }
  }, [changeNav?.nonce]);
  useEffect(() => {
    const code = editor.current;
    if (!code || !("getValue" in code) || !claimJump(jump, "source")) return;
    if (jump.restore) { reading?.restore(jump.restore, "source"); jump.arrived?.(); return; }
    if (jump.heading) {
      code.layout();
      code.revealLineNearTop(jump.heading.line, monaco.editor.ScrollType.Immediate);
      code.setPosition({ lineNumber: jump.heading.line, column: 1 });
      jump.arrived?.();
      return;
    }
    const model = code.getModel();
    const match = jump.text && model ? model.findMatches(jump.text.trim(), false, false, false, null, false, 1)[0] : undefined;
    if (!match) { if (jump.text) onJumpMissed?.(jump); jump.arrived?.(); return; }
    code.setSelection(match.range);
    // A bar may have just taken room below; measure before centering.
    code.layout();
    code.revealRangeInCenter(match.range, monaco.editor.ScrollType.Immediate);
    jump.arrived?.();
  }, [jump?.nonce]);
  useEffect(() => {
    const pane = root.current;
    if (!pane || !follow) return;
    let height = pane.clientHeight;
    const shown = () => {
      const code = editor.current;
      const range = code && "getValue" in code ? code.getSelection() : null;
      if (!code || !("getValue" in code) || !range || range.isEmpty()) return null;
      return { code, range, visible: code.getVisibleRanges().some(v => v.startLineNumber <= range.endLineNumber && v.endLineNumber >= range.startLineNumber) };
    };
    // Only a passage that was in view is kept there; one the person scrolled away from is left.
    let seen = shown()?.visible ?? false;
    const scrolled = editor.current && "getValue" in editor.current ? editor.current.onDidScrollChange(() => { seen = shown()?.visible ?? false; }) : undefined;
    const observer = new ResizeObserver(() => {
      if (pane.clientHeight === height) return;
      height = pane.clientHeight;
      const now = shown();
      if (seen && now) { now.code.layout(); now.code.revealRangeInCenterIfOutsideViewport(now.range); }
      seen = shown()?.visible ?? false;
    });
    observer.observe(pane);
    return () => { observer.disconnect(); scrolled?.dispose(); };
  }, [follow]);
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  useEffect(() => {
    editor.current?.updateOptions({ readOnly });
  }, [readOnly]);
  useEffect(() => {
    editor.current?.updateOptions({
      fontSize,
      lineHeight: Math.round(fontSize * 1.5),
    });
  }, [fontSize]);
  useEffect(() => {
    // The Settings switch (SID-109): only an option changes; the editor and its model stay as they are.
    editor.current?.updateOptions({ cursorBlinking: caret ? "blink" : "solid" });
  }, [caret]);
  useEffect(() => {
    editor.current?.updateOptions({ fontFamily });
    let current = true;
    void document.fonts.load(`16px ${fontFamily}`)
      .then(() => { if (current) monaco.editor.remeasureFonts(); })
      .catch(console.error);
    return () => { current = false; };
  }, [fontFamily]);
  return (
    <div
      ref={root}
      className="source-editor"
      onMouseUp={captureSelection}
      onKeyUp={captureSelection}
      aria-label={
        original !== undefined
          ? "Disk and draft comparison"
          : "Document source editor"
      }
    />
  );
}

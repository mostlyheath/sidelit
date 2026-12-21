import type { ReactNode } from "react";
import { api } from "./api";
import Btn from "./Btn";
import Icon from "./Icon";
import { Mark, MARKS } from "./marks";
import { COMMANDS, glyphs, hint } from "./shortcuts";
import type { toolbarItems } from "./frame";
import type { saveState } from "./save-state";
import type { shownChoice } from "./mode-switch";

const COMMAND_KEY: Record<string, string> = Object.fromEntries(COMMANDS.filter((c) => c.keys.length).map((c) => [c.id, glyphs(c.keys[0])]));

export default function Toolbar({
  bar, actions, title, sidebar, onToggleSidebar, report, onDevServer,
  requestMark, requestWord, hasSelection, hasRequest, requestBegun, unsentRequest, requestOpen, onRequest,
  notesCount, notesError, notesOpen, onNotes,
  inspect, onInspect,
  saveButton, saveWhy, onSaveFocus, onSaveBlur, onSave,
  onPalette,
  modes, shownMode, readWhy, editWhy, onRead, onEdit, onSource,
  serverUrl, onCloseServer,
}: {
  actions?: ReactNode;
  title?: ReactNode;
  bar: ReturnType<typeof toolbarItems>;
  sidebar: boolean;
  onToggleSidebar: () => void;
  report: (e: unknown, doing?: string) => void;
  onDevServer: () => void;
  requestMark: keyof typeof MARKS | undefined;
  /** The words for the mark, where they differ from its usual word: a request typed into a pane. */
  requestWord?: string;
  hasSelection: boolean;
  hasRequest: boolean;
  requestBegun: boolean;
  unsentRequest: boolean;
  requestOpen: boolean;
  onRequest: () => void;
  notesCount: number;
  notesError: boolean;
  notesOpen: boolean;
  onNotes: () => void;
  inspect: boolean;
  onInspect: () => void;
  saveButton: ReturnType<typeof saveState> | undefined;
  saveWhy: string | undefined;
  onSaveFocus: () => void;
  onSaveBlur: () => void;
  onSave: () => void;
  onPalette: () => void;
  // Whether the Read, Edit, Source switch is drawn, which one is chosen, and why Read or Edit is off.
  modes: boolean;
  shownMode: ReturnType<typeof shownChoice>;
  readWhy: string | undefined;
  editWhy: string | undefined;
  onRead: () => void;
  onEdit: () => void;
  onSource: () => void;
  serverUrl: string;
  onCloseServer: () => void;
}) {
  return (
    <header className="toolbar">
      <button
        className={'icon-button sidebar-toggle' + (sidebar ? ' is-open' : '')}
        title={`Toggle sidebar${hint("sidebar")}`}
        aria-label="Toggle sidebar"
        aria-expanded={sidebar}
        onClick={onToggleSidebar}
      >
        <Icon type="sidebar" />
      </button>
      {bar.openFile && <button className="toolbar-action" aria-label="Open File" onClick={() => void api.choose(false).catch(report)} title={`Open File${hint("open")}`}>
        <Icon type="open" /><span>Open File</span>
      </button>}
      {bar.devServer && <button className="toolbar-action" aria-label="Dev Server" onClick={onDevServer} title="Connect to a running local development server">
        <Icon type="server" /><span>Dev Server</span>
      </button>}
      {bar.request && <button className={'toolbar-action feedback-button' + (hasSelection || hasRequest ? ' tool-active' : '')} data-state={requestMark ?? 'none'} aria-label={requestMark ? `Request. ${requestWord ?? MARKS[requestMark].word}` : 'Request'} aria-expanded={requestOpen} onClick={onRequest} title={unsentRequest ? `Resume unsent draft${hint('request')}. Kept until app exit.` : requestBegun ? `View request and delivery status${hint('request')}` : hasSelection ? `Request about the selection${hint('request')}` : `Request about this document${hint('request')}`}>
        <Icon type="feedback" /><span>Request</span><span className="mark-slot">{requestMark && <Mark kind={requestMark} text={requestWord} />}</span>
      </button>}
      {bar.notes && <button className="toolbar-action" aria-label={`Notes (${notesCount})`} aria-expanded={notesOpen} title={`Saved notes${hint("notes")}`} onClick={onNotes}>
        <Icon type="notes" /><span>Notes{notesCount ? ` (${notesCount})` : ''}{notesError ? ' · error' : ''}</span>
      </button>}
      {bar.inspect && <button className={'toolbar-action' + (inspect ? ' tool-active' : '')} aria-label="Inspect" aria-pressed={inspect} onClick={onInspect} title={`Inspect an element${hint("inspect")}`}>
        <Icon type="inspect" /><span>Inspect</span>
      </button>}
      <div className="toolbar-space">{title}</div>
      {/* Items that come and go sit after the steady ones, so none of them moves another. */}
      {bar.save && (
        <Btn
          className={"save-button" + (saveButton?.kind === "primary" ? " primary" : saveButton?.kind === "standard" ? " standard" : "")}
          // Held exactly when the key and the menu item are: behind a dialog, a request, or Notes.
          why={saveWhy}
          onFocus={onSaveFocus}
          onBlur={onSaveBlur}
          onClick={onSave}
          title={saveButton?.title}
        >
          {saveButton?.label}
        </Btn>
      )}
      <button className="palette-field" aria-label="Search commands" title={`Search commands${hint("palette")}`} onClick={onPalette}>
        <Icon type="search" /><span className="palette-field-text">Search commands</span><kbd>{COMMAND_KEY.palette}</kbd>
      </button>
      {modes && (
        <div className="mode-switch" role="group" aria-label="Read, Edit, or Source">
          <Btn
            aria-pressed={shownMode === "read"}
            why={readWhy}
            title={`Read the rendered page${hint("mode-read")}`}
            onClick={onRead}
          >
            Read
          </Btn>
          <Btn
            aria-pressed={shownMode === "edit"}
            why={editWhy}
            title={`Edit the rendered page${hint("mode-edit")}`}
            onClick={onEdit}
          >
            Edit
          </Btn>
          <button
            aria-pressed={shownMode === "source"}
            title={`Edit the source${hint("mode-source")}`}
            onClick={onSource}
          >
            Source
          </button>
        </div>
      )}
      {serverUrl && <button className="server-close" onClick={onCloseServer}>Close server preview</button>}
      {actions}
    </header>
  );
}

import { Mark, Waiting, type DocumentKind } from "./marks";
import type { Document } from "./documents";
import type { AvailableUpdate } from "./api";
import type { statusBar } from "./frame";
import { INSTALL_COMMAND, TEXT_TOO_OLD, type StateWords } from "./remote-id";
import { api } from "./api";
import { useState } from "react";

/** Where a document on another machine lives, and whether the page can still follow it. */
export interface RemoteFooter {
  machine: string;
  // The path on that machine, for the path the Status Bar switch shows.
  path: string;
  connected: boolean;
  connecting: boolean;
  words: StateWords;
  // Its host was replaced, so Rust no longer reads it.
  lost: boolean;
  // Its machine came back as a host too old to serve a code or text file.
  older: boolean;
  onReconnect: () => void;
  onReopen: () => void;
  // Why a request cannot go to Pi there, when the install line on that machine fixes it.
  agents?: string;
}

// One place says it: on arthur and read only while connected; otherwise that the page is what was last read.
function RemoteNote({ remote }: { remote: RemoteFooter }) {
  const last = "Showing what Sidelit last read.";
  if (remote.lost) return <span className="status-notice" role="status">
    <span className="status-text" title={`The Sidelit host on ${remote.machine} changed, so this document is no longer read from it. ${last}`}>No longer available from {remote.machine}. {last}</span>
    <button onClick={remote.onReopen}>Open Again</button>
  </span>;
  // Rust's own sentence has the remedy; the line to run is beside it.
  if (remote.connected && remote.older) return <span className="status-notice" role="status">
    <span className="status-text" title={`${TEXT_TOO_OLD} ${INSTALL_COMMAND}`}>The Sidelit host on {remote.machine} is too old to read this file. {last}</span>
    <CopyInstall />
  </span>;
  if (remote.connected && remote.agents) return <span className="status-notice" role="status">
    <span className="status-text" title={`${remote.agents} ${INSTALL_COMMAND}`}>On {remote.machine} · read only. {remote.agents}</span>
    <CopyInstall />
  </span>;
  if (remote.connected) return <span className="status-remote">On {remote.machine} · read only</span>;
  if (remote.connecting) return <span className="status-notice"><Waiting word={`Connecting to ${remote.machine}… ${last}`} live={false} /></span>;
  const said = remote.words.text.startsWith("Not connected") ? `Not connected to ${remote.machine}.` : remote.words.text;
  return <span className="status-notice" role="status">
    <span className="status-text" title={[said, remote.words.next, last].filter(Boolean).join(" ")}>{said} {last}</span>
    <button onClick={remote.onReconnect}>Reconnect</button>
  </span>;
}

// The install line, copied for the person to run on that machine; Sidelit never runs it.
function CopyInstall() {
  const [copied, setCopied] = useState<"" | "copied" | "failed">("");
  return <button title={INSTALL_COMMAND} data-copied={copied === "copied" || undefined} onClick={() => void api.copyText(INSTALL_COMMAND).then(() => setCopied("copied"), () => setCopied("failed"))}>
    {copied === "copied" ? "Copied" : copied === "failed" ? "Could Not Copy" : "Copy Install Line"}
  </button>;
}

/** Documents from another machine wait to be opened: how many, and the two things to do about it. */
export interface WaitingFooter {
  words: string;
  onShow: () => void;
  onDismiss: () => void;
}

/** Something setup installed is from an older Sidelit: Update opens Set Up Agents, which installs only when asked. */
export interface SetupFooter {
  words: string;
  onUpdate: () => void;
  onDismiss: () => void;
}

/** Recovery is on without the person having chosen it: said once, with the way to turn it off. */
export interface RecoveryFooter {
  words: string;
  onOpen: () => void;
  onDismiss: () => void;
}

export const CHECKING_UPDATES = "Checking for updates…";
// A nightly build is newer than Stable's latest until the next release, so "up to date" would be wrong (SID-108).
export const NIGHTLY_ON_STABLE = "You have a nightly build. Stable will update you when its next release is newer.";

export default function StatusFooter({
  status, doc, serverUrl, updateNotice, update, checkingUpdate, notes, mark, remote, waiting, setup, recovery, onInstall, onDismissUpdate,
}: {
  status: ReturnType<typeof statusBar>;
  doc: Document | undefined;
  serverUrl: string;
  updateNotice: string;
  update: AvailableUpdate | null;
  checkingUpdate: boolean;
  notes: string[];
  // The mark of the document on screen, when it has one.
  mark: DocumentKind | undefined;
  remote?: RemoteFooter;
  waiting?: WaitingFooter;
  setup?: SetupFooter;
  recovery?: RecoveryFooter;
  onInstall: (version: string) => void;
  onDismissUpdate: () => void;
}) {
  return (
    <footer className="statusbar" role="region" aria-label="Status">
        {status.path && (remote
          ? <span className="status-path" title={`${remote.path} on ${remote.machine}`}>{remote.machine}: {remote.path}</span>
          : <span className="status-path" title={serverUrl || doc?.path}>{serverUrl || doc?.path}</span>)}
        <span className="status-notices">
          {remote && <RemoteNote remote={remote} />}
          {updateNotice && <span className="status-notice" role="status">
            {checkingUpdate && updateNotice === CHECKING_UPDATES ? <Waiting word={updateNotice} live={false} /> : <span className="status-text" title={updateNotice}>{updateNotice}</span>}
            {update && <button disabled={checkingUpdate} title={checkingUpdate ? "Wait for the update check to finish" : undefined} onClick={() => onInstall(update.version)}>Install & Restart</button>}
            <button onClick={onDismissUpdate}>Dismiss</button>
          </span>}
          {waiting && <span className="status-notice" role="status">
            <span className="status-text" title={`${waiting.words}.`}>{waiting.words}.</span>
            <button onClick={waiting.onShow}>Show</button>
            <button aria-label="Dismiss the documents waiting notice" onClick={waiting.onDismiss}>Dismiss</button>
          </span>}
          {setup && <span className="status-notice" role="status">
            <span className="status-text" title={setup.words}>{setup.words}</span>
            <button onClick={setup.onUpdate}>Update…</button>
            <button aria-label="Dismiss the agent setup notice" onClick={setup.onDismiss}>Dismiss</button>
          </span>}
          {recovery && <span className="status-notice" role="status">
            <span className="status-text" title={recovery.words}>{recovery.words}</span>
            <button onClick={recovery.onOpen}>Session & Recovery…</button>
            <button aria-label="Dismiss the recovery notice" onClick={recovery.onDismiss}>Dismiss</button>
          </span>}
          {notes.map(note => <span key={note} className="status-text" title={note}>{note}</span>)}
        </span>
        {status.state !== "none" && !(remote && status.state === "saved") && <span className="status-state" role="status">
          {status.state === "server" ? 'Development server' : status.state === "mark" && doc
            ? <Mark kind={mark!} word large />
            : status.state === "notice" ? doc?.notice : "All changes saved"}
        </span>}
        {status.encoding && doc && <span className={"status-encoding" + (doc.text.includes("\r\n") ? " is-crlf" : "")}>{doc.text.includes("\r\n") ? "CRLF" : "LF"} · UTF-8</span>}
      </footer>
  );
}

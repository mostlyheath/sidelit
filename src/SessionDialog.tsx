import { useState } from "react";
import type { RecoveryStatus } from "./api";
import Dialog from "./Dialog";
import { ErrorText } from "./MessageView";
import { RECOVERY_LEFT_ALONE } from "./recovery";

// What the saved session holds besides its tabs. It comes back as a draft in the composer; nothing is sent.
const UNSENT: Record<string, string> = { request: ", and a request you had not sent", note: ", and an edit to a saved note you had not saved" };

export default function SessionDialog({ status, stored, startup, restore, change, close, quit }: {
  status: RecoveryStatus;
  // A recovery file is on disk, even one that cannot be read, so it can still be deleted.
  stored: boolean;
  startup: boolean;
  restore: () => Promise<void>;
  change: (enabled: boolean) => Promise<void>;
  close: () => void;
  quit: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>("");
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); } catch (e) { setError(e); }
    finally { setBusy(false); }
  };
  return <Dialog title={startup ? "Restore your last session?" : "Session & Recovery"}
    onClose={() => { if (!busy) { if (startup) void run(quit); else close(); } }} className="session-dialog">
    {startup && <p>{status.count} open {status.count === 1 ? "tab" : "tabs"}, including {status.dirty} unsaved {status.dirty === 1 ? "draft" : "drafts"}{UNSENT[status.unsent ?? ""] ?? ""}. Saved {new Date(status.savedAt * 1000).toLocaleString()}.</p>}
    {!!status.newer && <p role="status">{RECOVERY_LEFT_ALONE}</p>}
    <p>{status.enabled
      ? "Recovery is on: Sidelit keeps your open tabs, unsaved drafts, and unsent request on this computer, so they can come back after a crash."
      : "Recovery is off. Turn it on and Sidelit keeps your open tabs, unsaved drafts, and unsent request on this computer, so they can come back after a crash."}</p>
    <details className="session-details"><summary>Details</summary>
      <p>Original files still need an explicit Save, and a restored request is not sent until you choose to send it. Only the latest session is kept, for 7 days after its last checkpoint. Limits: 100 tabs and 64 MiB. Recovery files use private OS permissions but are not encrypted. Edits after the last successful checkpoint can be lost in a crash. Checkpoints start every 500 ms; disk writes can delay them.</p>
    </details>
    {!!error && <div className="dialog-error" role="alert"><ErrorText error={error} doing="finish that" /></div>}
    {(() => {
      const wait = busy ? "Wait for the current step to finish" : undefined;
      // One primary: the step the dialog is for. Closing is the primary only when there is nothing else to do.
      const primary = startup ? "restore" : status.enabled ? "close" : "turn-on";
      return <>
        <div className="session-actions">
          {startup && <button className="primary" disabled={busy} title={wait} onClick={() => void run(restore)}>Restore session</button>}
          <button className={primary === "turn-on" ? "primary" : status.enabled ? "destructive" : undefined} disabled={busy || (!status.enabled && !!status.newer)} title={wait ?? (!status.enabled && status.newer ? "Recovery data from a newer Sidelit is kept. Delete it to turn recovery on here." : undefined)} onClick={() => void run(() => change(!status.enabled))}>
            {status.enabled ? "Turn off and delete saved session" : "Turn on recovery"}
          </button>
          {!status.enabled && (stored || status.available) && <button className="destructive" disabled={busy} title={wait} onClick={() => void run(() => change(false))}>Delete saved recovery data</button>}
        </div>
        <div className="dialog-actions"><button className={primary === "close" ? "primary" : undefined} autoFocus disabled={busy} title={wait} onClick={() => { if (startup) void run(quit); else close(); }}>
          {startup ? "Quit without changes" : "Close"}
        </button></div>
      </>;
    })()}
  </Dialog>;
}

import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import type { RecoveryStatus } from "./api";
import { api } from "./api";
import CommandPalette from "./CommandPalette";
import type { Entry as CommandEntry } from "./command-list";
import type { Document } from "./documents";
import Dialog from "./Dialog";
import DevServerDialog from "./DevServerDialog";
import QuickOpen from "./QuickOpen";
import SessionDialog from "./SessionDialog";
import ShortcutsDialog from "./ShortcutsDialog";
import { CompareDialog, LinkCheckDialog } from "./ToolDialogs";

export type Prompt = {
  title: string;
  detail: string;
  choices: string[];
  resolve: (choice: string) => void;
};

function PromptDialog({
  prompt,
  done,
}: {
  prompt: Prompt;
  done: (choice: string) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  // Focus after showModal; mount-time autofocus runs while the app is inert.
  useEffect(() => { cancel.current?.focus(); }, [prompt]);
  return (
    <Dialog title={prompt.title} onClose={() => done("Cancel")}>
      <p>{prompt.detail}</p>
      <div className="dialog-actions">
        {prompt.choices.map((choice) => (
          <button
            key={choice}
            ref={choice === "Cancel" ? cancel : undefined}
            className={choice === "Save" || choice === "Save to Notes" ? "primary" : choice === "Discard" || choice === "Remove" ? "destructive" : undefined}
            onClick={() => done(choice)}
          >
            {choice}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

// Everything that opens over the app. Which of them is open stays in `App`; each is drawn only while its prop says so.
export default function Dialogs({
  installingUpdate,
  serverDialog, serverUrl, onServerOpen, onServerClose,
  selectionActions,
  paletteEntries, onPaletteRun, onPaletteClose,
  quick, workspace, open, onQuickFind, onQuickClose,
  tool, doc, onToolClose, onCompare, onLinkGo,
  sessionDialog, recovery, recoveryStored, startup, restore, changeRecovery, onSessionClose,
  prompt, onPromptDone,
}: {
  installingUpdate: boolean;
  serverDialog: boolean;
  serverUrl: string;
  onServerOpen: (url: string) => void;
  onServerClose: () => void;
  // Drawn between the server dialog and the palette, where it always was.
  selectionActions: ReactNode;
  // Undefined while the palette is closed.
  paletteEntries: CommandEntry[] | undefined;
  onPaletteRun: (id: string) => void;
  onPaletteClose: () => void;
  quick: false | "names" | "contents";
  workspace: string;
  open: (path: string) => Promise<void>;
  onQuickFind: (path: string, text: string) => Promise<void>;
  onQuickClose: () => void;
  tool: "compare" | "links" | "shortcuts" | undefined;
  doc: Document | undefined;
  onToolClose: () => void;
  onCompare: ComponentProps<typeof CompareDialog>["compare"];
  onLinkGo: ComponentProps<typeof LinkCheckDialog>["go"];
  sessionDialog: boolean;
  recovery: RecoveryStatus;
  recoveryStored: boolean;
  startup: boolean;
  restore: () => Promise<void>;
  changeRecovery: (enabled: boolean) => Promise<void>;
  onSessionClose: () => void;
  prompt: Prompt | undefined;
  onPromptDone: (choice: string) => void;
}) {
  return (
    <>
      {installingUpdate && <Dialog title="Installing update" onClose={() => {}}>
        <p role="status">Downloading, checking the signature, and installing. Sidelit will restart when finished.</p>
        <p>Keep Sidelit open. The download can take up to two minutes. macOS may ask for permission to replace the app.</p>
      </Dialog>}
      {serverDialog && <DevServerDialog value={serverUrl} onOpen={onServerOpen} onClose={onServerClose} />}
      {selectionActions}
      {paletteEntries && <CommandPalette entries={paletteEntries} run={onPaletteRun} close={onPaletteClose} />}
      {quick && <QuickOpen workspace={workspace} open={open} initialContents={quick === "contents"} close={onQuickClose} find={onQuickFind} />}
      {tool === "shortcuts" && <ShortcutsDialog close={onToolClose} />}
      {tool === "compare" && doc && <CompareDialog doc={doc} close={onToolClose} compare={onCompare} />}
      {tool === "links" && doc && <LinkCheckDialog doc={doc} close={onToolClose} go={onLinkGo} />}
      {sessionDialog && <SessionDialog status={recovery} stored={recoveryStored} startup={startup} restore={restore}
        change={changeRecovery} close={onSessionClose} quit={api.quit} />}
      {prompt && <PromptDialog prompt={prompt} done={onPromptDone} />}
    </>
  );
}

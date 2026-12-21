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
import SettingsDialog from "./SettingsDialog";
import ShortcutsDialog from "./ShortcutsDialog";
import { CompareDialog, LinkCheckDialog } from "./ToolDialogs";
import { AgentSetupDialog, CommandLineDialog } from "./SetupDialogs";
import Contained from "./Contained";
import type { AgentSetup } from "./api";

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
  tool, doc, onToolClose, onCompare, onLinkGo, machinesInUse,
  sessionDialog, recovery, recoveryStored, startup, restore, changeRecovery, onSessionClose, settings,
  setupDialog, onSetupClose, onAgentSetup,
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
  onQuickFind: (path: string, text: string, line: number) => Promise<void>;
  onQuickClose: () => void;
  tool: "compare" | "links" | "shortcuts" | undefined;
  doc: Document | undefined;
  onToolClose: () => void;
  /** Another machine is remembered or connected: Help lists the machine switcher's key. */
  machinesInUse: boolean;
  onCompare: ComponentProps<typeof CompareDialog>["compare"];
  onLinkGo: ComponentProps<typeof LinkCheckDialog>["go"];
  sessionDialog: boolean;
  recovery: RecoveryStatus;
  recoveryStored: boolean;
  startup: boolean;
  restore: () => Promise<void>;
  changeRecovery: (enabled: boolean) => Promise<void>;
  onSessionClose: () => void;
  // The props of the Settings dialog while it is open.
  settings: ComponentProps<typeof SettingsDialog> | undefined;
  // Install Command Line Tool or Set Up Agents, which hands on each state it reads.
  setupDialog: "command-line" | "agents" | undefined;
  onSetupClose: () => void;
  onAgentSetup: (setup: AgentSetup) => void;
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
      {tool === "shortcuts" && <ShortcutsDialog close={onToolClose} machines={machinesInUse} />}
      {tool === "compare" && doc && <CompareDialog doc={doc} close={onToolClose} compare={onCompare} />}
      {tool === "links" && doc && <LinkCheckDialog doc={doc} close={onToolClose} go={onLinkGo} />}
      {sessionDialog && <SessionDialog status={recovery} stored={recoveryStored} startup={startup} restore={restore}
        change={changeRecovery} close={onSessionClose} quit={api.quit} />}
      {settings && <Contained name="Settings" note="Open documents are not affected."><SettingsDialog {...settings} /></Contained>}
      {setupDialog && <Contained name={setupDialog === "agents" ? "Set Up Agents" : "Install Command Line Tool"} note="Open documents are not affected.">
        {setupDialog === "agents" ? <AgentSetupDialog close={onSetupClose} onRead={onAgentSetup} /> : <CommandLineDialog close={onSetupClose} />}
      </Contained>}
      {prompt && <PromptDialog prompt={prompt} done={onPromptDone} />}
    </>
  );
}

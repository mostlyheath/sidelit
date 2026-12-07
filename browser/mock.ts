// A fake Tauri backend for the browser suite. `installMock` runs in the page before the app loads
// (Playwright serializes it with `addInitScript`), so it must not use anything from this module's scope.
// It records every command the app invokes, with its arguments and result.
import type { AgentTarget, DeliveryAck, Entry, OpenRequest, SaveResult, Snapshot } from "../src/api";

export interface MockConfig {
  /** The folder the app starts with. */
  root: string;
  /** Every file on the fake disk, by absolute path. */
  files: Record<string, string>;
  /** Documents the app is asked to open at start, after the folder. */
  open?: string[];
  /** Pi sessions `agent_targets` lists. */
  targets?: AgentTarget[];
}

export interface Call {
  cmd: string;
  args: Record<string, unknown>;
  result?: unknown;
  error?: string;
}

export interface MockState {
  disk: Record<string, string>;
  calls: Call[];
  /** Bytes that reached the fake disk through `save_document`, as files.rs would write them. */
  writes: { path: string; text: string }[];
  /** Commands the app invoked that have no handler here. */
  unhandled: string[];
  /** Whether `feedback_status` reports Pi's turn as ended. */
  settled: boolean;
  handlers: Record<string, (args: any) => unknown>;
  hash(text: string): string;
  emit(event: string, payload?: unknown): void;
  queue(requests: OpenRequest[]): void;
  /** The next calls of `cmd` wait until `release(cmd)`. */
  hold(cmd: string): void;
  release(cmd: string): void;
}

declare global {
  interface Window {
    __mock: MockState;
    // @tauri-apps/api declares the event plugin's internals but not these.
    __TAURI_INTERNALS__: unknown;
  }
}

/**
 * Commands the frontend can invoke that the mock leaves out on purpose. `drift.spec.ts` fails
 * when `src/api.ts` gains a command that is in neither this list nor the mock's handlers.
 */
export const NOT_MOCKED: Record<string, string> = {
  choose: "Opens a native file dialog.",
  save_copy: "Opens a native save dialog.",
  install_update: "Replaces the app bundle and restarts.",
  quit: "Exits the app.",
  open_link: "Hands a link to the system browser.",
  focus_agent: "Focuses a Rex pane outside the app.",
  image_data: "No fixture document has an image.",
  preview_asset: "HTML and MDX previews need a served opaque origin; no flow here opens one.",
  publish_preview: "HTML and MDX previews need a served opaque origin; no flow here opens one.",
  release_preview: "HTML and MDX previews need a served opaque origin; no flow here opens one.",
};

export function installMock(cfg: MockConfig) {
  // Not SHA-256: the app only compares hashes, so any stable digest of the text will do.
  const hash = (text: string) => {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return "h" + (h >>> 0).toString(16) + "-" + text.length;
  };
  const disk: Record<string, string> = { ...cfg.files };
  const snapshot = (path: string): Snapshot => {
    if (!(path in disk)) throw `No such file: ${path}`;
    return { text: disk[path], hash: hash(disk[path]) };
  };
  const parent = (path: string) => path.slice(0, path.lastIndexOf("/"));
  let pending: OpenRequest[] = [
    { path: cfg.root, directory: true, source: false, stops: [], append: false },
    ...(cfg.open ?? []).map((path) => ({ path, directory: false, source: false, stops: [], append: false })),
  ];
  const callbacks = new Map<number, (event: unknown) => void>();
  const listeners = new Map<number, string>();
  let nextCallback = 0;
  const gates = new Map<string, (() => void)[]>();

  const handlers: Record<string, (args: any) => unknown> = {
    ready: () => { const out = pending; pending = []; return out; },
    check_update: () => null,
    recovery_status: () => ({ enabled: false, available: false, savedAt: 0, count: 0, dirty: 0 }),
    recovery_stored: () => false,
    set_recovery: ({ enabled }: { enabled: boolean }) => ({ enabled, available: false, savedAt: 0, count: 0, dirty: 0 }),
    save_session: () => null,
    restore_session: () => null,
    set_menu_state: () => null,
    set_frame_color: () => null,
    log_error: () => null,
    copy_text: () => null,
    diagnostics: () => ({ version: "0.0.0", buildId: "browser", desktopTest: false, os: "linux", osVersion: null, arch: "x86_64", pi: null, skill: null, rex: false }),
    set_workspace: () => null,
    open_document: ({ path }: { path: string }) => ({ path, parent: parent(path), snapshot: snapshot(path) }),
    read_document: ({ path }: { path: string }) => snapshot(path),
    // As files::save: refuse when disk differs from the expected baseline; skip the write when nothing changed.
    save_document: ({ path, expected, text }: { path: string; expected: string; text: string }): SaveResult => {
      if (!(path in disk)) return { kind: "conflict", snapshot: null, error: `No such file: ${path}` };
      const current = snapshot(path);
      if (current.hash !== expected) return { kind: "conflict", snapshot: current, error: null };
      if (current.text === text) return { kind: "saved", snapshot: current };
      disk[path] = text;
      state.writes.push({ path, text });
      return { kind: "saved", snapshot: snapshot(path) };
    },
    close_document: () => null,
    list_directory: ({ path }: { path: string }): Entry[] => {
      const seen = new Map<string, Entry>();
      for (const file of Object.keys(disk)) {
        if (!file.startsWith(path + "/")) continue;
        const rest = file.slice(path.length + 1);
        const name = rest.split("/")[0];
        seen.set(name, { path: `${path}/${name}`, name, directory: rest.includes("/") });
      }
      return [...seen.values()].sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    },
    collapse_directory: () => null,
    load_baseline: () => null,
    store_baseline: () => null,
    request_changes: () => ({ files: [], incomplete: false }),
    request_baseline: () => null,
    git_status: () => ({ files: [], incomplete: false }),
    git_committed: () => null,
    git_references: () => [],
    search_documents: ({ path, query }: { path: string; query: string }) => ({
      paths: Object.keys(disk).filter((file) => file.startsWith(path + "/") && file.toLowerCase().includes(query.toLowerCase())),
      incomplete: false,
    }),
    search_contents: ({ path, query }: { path: string; query: string }) => ({
      matches: Object.entries(disk).filter(([file]) => file.startsWith(path + "/")).flatMap(([file, text]) =>
        text.split("\n").flatMap((line, i) => line.toLowerCase().includes(query.toLowerCase()) ? [{ path: file, line: i + 1, snippet: line.trim(), text: query }] : [])),
      incomplete: false,
    }),
    link_targets: () => [],
    agent_targets: () => cfg.targets ?? [],
    send_feedback: ({ message }: { message: { id: string } }): DeliveryAck => ({ id: message.id, status: "received", delivery: "submitted" }),
    feedback_status: ({ id }: { id: string }): DeliveryAck =>
      state.settled ? { id, status: "settled", delivery: "consumed" } : { id, status: "accepted", delivery: "consumed" },
    load_review: () => ({ version: 1, notes: [] }),
    store_review: () => null,
    send_review: ({ message }: { message: { id: string } }): DeliveryAck => ({ id: message.id, status: "received", delivery: "submitted" }),
    "plugin:event|listen": ({ event, handler }: { event: string; handler: number }) => { listeners.set(handler, event); return handler; },
    "plugin:event|unlisten": ({ eventId }: { eventId: number }) => { listeners.delete(eventId); return null; },
  };

  const state: MockState = {
    disk, calls: [], writes: [], unhandled: [], settled: false, handlers, hash,
    emit(event, payload) {
      for (const [id, name] of listeners) if (name === event) callbacks.get(id)?.({ event, id, payload });
    },
    queue(requests) { pending.push(...requests); this.emit("open-requests"); },
    hold(cmd) { if (!gates.has(cmd)) gates.set(cmd, []); },
    release(cmd) {
      const waiting = gates.get(cmd) ?? [];
      gates.delete(cmd);
      waiting.forEach((go) => go());
    },
  };
  window.__mock = state;
  window.__TAURI_INTERNALS__ = {
    transformCallback(callback: (event: unknown) => void) { const id = ++nextCallback; callbacks.set(id, callback); return id; },
    unregisterCallback(id: number) { callbacks.delete(id); },
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    async invoke(cmd: string, args: Record<string, unknown> = {}) {
      const call: Call = { cmd, args: JSON.parse(JSON.stringify(args)) };
      state.calls.push(call);
      const gate = gates.get(cmd);
      if (gate) await new Promise<void>((go) => gate.push(go));
      const handler = handlers[cmd];
      if (!handler) {
        state.unhandled.push(cmd);
        call.error = "not mocked";
        throw `The browser mock has no handler for ${cmd}.`;
      }
      try {
        call.result = await handler(args);
        return call.result;
      } catch (error) {
        call.error = String(error);
        throw error;
      }
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(_event: string, id: number) { listeners.delete(id); } };
}

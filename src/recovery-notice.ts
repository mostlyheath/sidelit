// What Sidelit remembers about saying that recovery is on by default: nothing yet, "due" from the first time Rust
// reported recovery on without the person having chosen it, and "seen" once the notice was dismissed or acted on.
// Rust can tell "never chose" only until the first checkpoint is written, so the notice is kept due here until then.
// This file is the one place that reads the key and the one that writes it.

export const RECOVERY_NOTICE_KEY = "recoveryNotice";
export type RecoveryNotice = "due" | "seen";

import { windowStore, type Store } from "./storage";

export function readRecoveryNotice(store: Store = windowStore): RecoveryNotice | null {
  try {
    const value = store.getItem(RECOVERY_NOTICE_KEY);
    return value === "due" || value === "seen" ? value : null;
  } catch { return null; }
}

export function writeRecoveryNotice(value: RecoveryNotice, store: Store = windowStore) {
  try { store.setItem(RECOVERY_NOTICE_KEY, value); } catch { /* A full or blocked store only loses the memory. */ }
}

/** What the notice should be after Rust reports recovery's state: due the first time it is on without a choice.
 * Recovery data from a newer Sidelit leaves recovery off and not by default, so the notice is not made due then;
 * the window's one sentence that the data was left alone is all it says. */
export function nextRecoveryNotice(saved: RecoveryNotice | null, status: { enabled: boolean; byDefault?: boolean }): RecoveryNotice | null {
  if (saved) return saved;
  return status.enabled && status.byDefault ? "due" : null;
}

export const RECOVERY_NOTICE_WORDS = "Recovery is on, so unsaved work comes back after a crash.";

// What Sidelit remembers about offering set-up: the app version the footer's "from an older Sidelit" notice was
// dismissed or acted on for, and whether the welcome page's first-run offer has gone. This file is the one place
// that reads them from storage and the one that writes them.
import type { AgentSetup, PlaceState } from "./api";
import { windowStore } from "./storage";

export const SETUP_NOTICE_KEY = "setupNoticeSeen";
export const WELCOME_OFFER_KEY = "welcomeSetupOffered";
// A saved value longer than this is not ours.
const MAX_SAVED = 64;

type Store = Pick<Storage, "getItem" | "setItem">;

function read(key: string, store: Store): string | null {
  try {
    const value = store.getItem(key);
    return value && value.length <= MAX_SAVED ? value : null;
  } catch { return null; }
}

function write(key: string, value: string, store: Store) {
  try { store.setItem(key, value.slice(0, MAX_SAVED)); } catch { /* A full or blocked store only loses the memory. */ }
}

/** The version the notice last said its piece for, or null. */
export const readNoticeSeen = (store: Store = windowStore) => read(SETUP_NOTICE_KEY, store);
export const writeNoticeSeen = (version: string, store: Store = windowStore) => write(SETUP_NOTICE_KEY, version, store);

/** True once the welcome page's offer was used or dismissed. */
export const readWelcomeOffered = (store: Store = windowStore) => read(WELCOME_OFFER_KEY, store) === "1";
export const writeWelcomeOffered = (store: Store = windowStore) => write(WELCOME_OFFER_KEY, "1", store);

const older = (setup: AgentSetup) => setup.places.filter((p) => p.state === "older");

/** The footer's words when something setup installed is from an older Sidelit and the notice has not had its say for
 * this version; otherwise nothing. Nothing is installed until the person chooses Update. */
export function noticeWords(setup: AgentSetup | undefined, seen: string | null): string | undefined {
  if (!setup || setup.version === seen) return undefined;
  const places = older(setup);
  // A plan hook the person turned on whose Sidelit is gone, such as one moved or deleted. One that runs another copy
  // of Sidelit that is there is that copy's, and the footer says nothing of it.
  const hook = setup.hook?.state === "broken" && !setup.hook.refused ? "Claude Code's plan hook runs a copy of Sidelit that is gone." : undefined;
  if (!places.length) return hook;
  const pi = places.some((p) => p.id === "pi");
  const skill = places.some((p) => p.id !== "pi");
  const what = pi && skill ? "The Pi extension and agent skill are" : pi ? "The Pi extension is" : "The agent skill is";
  return [`${what} from an older Sidelit.`, hook].filter(Boolean).join(" ");
}

/** A place's state in the dialog's words. */
export const STATE_WORDS: Record<PlaceState, string> = {
  missing: "Not installed",
  current: "Current",
  older: "From an older Sidelit. Install updates it.",
  yours: "Yours. Setup keeps it and does not replace it.",
};

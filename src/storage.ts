// The window's saved preferences, in localStorage: appearance and its legacy theme, text size, fonts, reading width, PDF layout, direct Scorro opens, whether to
// notify when a document arrives, whether the text caret blinks, the Show switches, the set-up notice, the notice that recovery is on, remembered machines with each one's tint and what the sidebar shows, and the Pi session chosen for
// each project. They are one format,
// whose version is in `storageFormat`. Storage with none is what 0.12 wrote, format 1. The key is written with the
// first preference this version saves. When it names a later format, a newer Sidelit wrote these keys: this version
// reads none of them, so it starts from its defaults, and writes none, so they are left as they are.
// Every reader and writer of these keys goes through `windowStore`.
export const STORAGE_FORMAT = 1;
export const FORMAT_KEY = "storageFormat";

export type Store = Pick<Storage, "getItem" | "setItem">;

const local = (): Store | undefined => {
  try { return globalThis.localStorage; } catch { return undefined; }
};

/** The format a newer Sidelit gave the window's storage, if it did; otherwise nothing. */
export function storageNewer(store: Pick<Storage, "getItem"> | undefined = local()): number | undefined {
  let raw: string | null = null;
  try { raw = store?.getItem(FORMAT_KEY) ?? null; } catch { return undefined; }
  const format = Number(raw);
  return raw !== null && Number.isInteger(format) && format > STORAGE_FORMAT ? format : undefined;
}

/** The window's storage as this version may use it. */
export const windowStore: Store = {
  getItem(key) {
    const store = local();
    return !store || storageNewer(store) ? null : store.getItem(key);
  },
  setItem(key, value) {
    const store = local();
    if (!store || storageNewer(store)) return;
    if (store.getItem(FORMAT_KEY) === null) store.setItem(FORMAT_KEY, String(STORAGE_FORMAT));
    store.setItem(key, value);
  },
};

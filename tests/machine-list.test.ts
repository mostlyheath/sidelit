import { describe, expect, it } from "vitest";
import { LOOKS_KEY, allWaiting, countWords, filterRows, machineRows, readLooks, switcherHint, switcherShown, writeLooks } from "../src/machine-list";
import { Machines } from "../src/remote";
import { MAX_REMEMBERED, REMEMBERED_KEY } from "../src/remote-id";
import { BY_ID, commandFor, glyphs, matches, words } from "../src/shortcuts";

const empty = { states: {}, remembered: [], waiting: {} };
const entry = (id: string, at: number) => ({ id, path: `remote://arthur/home/me/${id}.md`, at, walk: false });
const memory = () => {
  const store = new Map<string, string>();
  return { store, storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } };
};

describe("the machine switcher", () => {
  it("is not drawn for someone with one Mac and no other machine", () => {
    expect(switcherShown(empty)).toBe(false);
    expect(switcherShown({ ...empty, states: { arthur: { machine: "arthur", state: "notConnected", reason: "Disconnected." } } })).toBe(false);
    expect(switcherShown({ ...empty, remembered: ["arthur"] })).toBe(true);
    expect(switcherShown({ ...empty, states: { arthur: { machine: "arthur", state: "connected", version: "0.12.13" } } })).toBe(true);
  });

  it("says each machine's state and what waits there in words, This Mac first", () => {
    const rows = machineRows({
      remembered: ["arthur", "zaphod", "build", "fresh"],
      states: {
        arthur: { machine: "arthur", state: "connected", version: "0.12.13" },
        zaphod: { machine: "zaphod", state: "notConnected", reason: "This Mac could not reach the Sidelit host." },
        build: { machine: "build", state: "notInstalled" },
        other: { machine: "other", state: "connected", version: "0.12.13" },
      },
      waiting: { arthur: [entry("a", 2), entry("b", 1)], zaphod: [entry("c", 3)] },
    }, [{ machine: "arthur" }, { machine: null }], "/work/import-service", { arthur: "teal" });
    expect(rows.map((r) => [r.name, r.reach, r.line])).toEqual([
      ["This Mac", "on", "import-service"],
      ["arthur", "on", "2 waiting · 1 review"],
      ["zaphod", "off", "Not reachable"],
      ["build", "off", "Host not installed"],
      ["fresh", "busy", "Checking…"],
      ["other", "on", "Nothing waiting"],
    ]);
    expect(rows[1].tint).toBe("teal");
    expect(rows[2].failure).toEqual({ text: "This Mac could not reach the Sidelit host.", retry: true });
    expect(rows[3].failure).toMatchObject({ install: true, retry: true });
    expect(switcherHint(rows[0], "all")).toBe("All machines");
    expect(switcherHint(rows[2], "all")).toBe("Not reachable");
    expect(filterRows(rows, "ZAP")).toEqual([rows[2]]);
  });

  it("counts in words", () => {
    expect(countWords(0, 0)).toBe("Nothing waiting");
    expect(countWords(3, 0)).toBe("3 waiting");
    expect(countWords(0, 2)).toBe("2 reviews");
  });

  it("lists what waits on every machine newest first", () => {
    const listed = allWaiting({ arthur: [entry("a", 5), entry("b", 1)], zaphod: [entry("c", 3)] }, ["arthur", "zaphod"]);
    expect(listed.map((w) => `${w.machine}:${w.entry.id}`)).toEqual(["arthur:a", "zaphod:c", "arthur:b"]);
  });

  it("opens its menu with Control-M alone, and leaves Ctrl-1 to Read", () => {
    const key = BY_ID.get("machines")!.keys[0];
    const press = (k: string, more: Partial<KeyboardEvent> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
    expect(matches(key, press("m", { ctrlKey: true }))).toBe(true);
    expect(matches(key, press("m", { metaKey: true }))).toBe(false);
    expect(matches(key, press("m", { ctrlKey: true, metaKey: true }))).toBe(false);
    expect(glyphs(key)).toBe("⌃M");
    expect(words(key)).toBe("Control+M");
    // It has no menu item, so with one Mac it is nowhere in the menus.
    expect(BY_ID.get("machines")!.menu).toBe("");
    expect(commandFor(press("1", { ctrlKey: true }))?.id).toBe("mode-read");
  });
});

describe("a machine's tint and what the sidebar shows", () => {
  it("are read leniently, and a newer Sidelit's are left alone", () => {
    expect(readLooks(null)).toEqual({ tints: {}, shows: "this" });
    expect(readLooks("not json")).toEqual({ tints: {}, shows: "this" });
    expect(readLooks(JSON.stringify({ v: 1, tints: { arthur: "teal", zaphod: "magenta", "a/b": "lime" }, shows: "all" }))).toEqual({ tints: { arthur: "teal" }, shows: "all" });
    expect(readLooks(JSON.stringify({ v: 2, tints: { arthur: "teal" }, shows: "all" }))).toEqual({ tints: {}, shows: "this", newer: true });
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`m${i}`, "lime"]));
    expect(Object.keys(readLooks(JSON.stringify({ v: 1, tints: many })).tints)).toHaveLength(MAX_REMEMBERED);
    expect(JSON.parse(writeLooks({ tints: { arthur: "teal" }, shows: "all" }))).toEqual({ v: 1, tints: { arthur: "teal" }, shows: "all" });
  });

  it("are kept in a key of their own, only for a remembered machine, and go with it", () => {
    const { store, storage } = memory();
    const machines = new Machines(storage);
    machines.setTint("arthur", "teal");
    expect(store.has(LOOKS_KEY)).toBe(false);
    machines.remember("arthur");
    machines.setTint("arthur", "teal");
    machines.setShows("all");
    expect(JSON.parse(store.get(LOOKS_KEY)!)).toEqual({ v: 1, tints: { arthur: "teal" }, shows: "all" });
    // The remembered list is the list of labels an older Sidelit reads.
    expect(JSON.parse(store.get(REMEMBERED_KEY)!)).toEqual(["arthur"]);
    expect(new Machines(storage).snapshot().looks).toEqual({ tints: { arthur: "teal" }, shows: "all" });
    machines.forget("arthur");
    expect(JSON.parse(store.get(LOOKS_KEY)!).tints).toEqual({});
  });

  it("never write over what a newer Sidelit saved", () => {
    const { store, storage } = memory();
    const newer = JSON.stringify({ v: 2, tints: { arthur: "teal" }, shows: "all", more: true });
    store.set(LOOKS_KEY, newer);
    store.set(REMEMBERED_KEY, JSON.stringify(["arthur"]));
    const machines = new Machines(storage);
    machines.setTint("arthur", "lime");
    machines.setShows("all");
    expect(machines.snapshot().looks).toMatchObject({ tints: { arthur: "lime" }, shows: "all", newer: true });
    expect(store.get(LOOKS_KEY)).toBe(newer);
  });

  it("keep the folder there in this run only", () => {
    const { store, storage } = memory();
    const machines = new Machines(storage);
    machines.remember("arthur");
    machines.granted("arthur", "remote://arthur/home/me");
    expect(machines.snapshot().folders).toEqual({ arthur: "remote://arthur/home/me" });
    expect([...store.values()].some((v) => v.includes("/home/me"))).toBe(false);
    machines.ungranted("arthur");
    expect(machines.snapshot().folders).toEqual({});
  });
});

import { describe, expect, it } from "vitest";
import { LOOKS_KEY, allWaiting, countWords, filterRows, machineRows, readLooks, switcherHint, switcherShown, writeLooks } from "../src/machine-list";
import { Machines } from "../src/remote";
import { MAX_REMEMBERED, REMEMBERED_KEY, waitingNotice } from "../src/remote-id";
import { BY_ID, commandFor, glyphs, matches, words } from "../src/shortcuts";

const empty = { states: {}, remembered: [], waiting: {} };
const entry = (id: string, at: number) => ({ id, path: `remote://arthur/home/me/${id}.md`, at, walk: false });
const memory = () => {
  const store = new Map<string, string>();
  return { store, storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } };
};

describe("a machine reached over SSH", () => {
  it("is marked in its row, as the one Rust said, and is no different otherwise", () => {
    const view = { states: {}, remembered: ["arthur", "me@box"], waiting: {}, ssh: ["me@box"] };
    const rows = machineRows(view, [], "", {});
    expect(rows.map((r) => [r.name, r.via])).toEqual([["This Mac", undefined], ["arthur", undefined], ["me@box", "ssh"]]);
    expect(machineRows({ ...view, ssh: undefined }, [], "", {}).map((r) => r.via)).toEqual([undefined, undefined, undefined]);
    const store = new Machines(memory().storage);
    store.routes(["me@box"]);
    expect(store.snapshot().ssh).toEqual(["me@box"]);
    const seen = store.snapshot();
    store.routes(["me@box"]);
    expect(store.snapshot()).toBe(seen);
  });
});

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

  it("drop the tint of a machine an older Sidelit forgot, and never write it back", () => {
    const { store, storage } = memory();
    // 0.12 forgot arthur, and knows nothing of tints.
    store.set(LOOKS_KEY, JSON.stringify({ v: 1, tints: { arthur: "teal", build: "lime" }, shows: "all" }));
    store.set(REMEMBERED_KEY, JSON.stringify(["build"]));
    const machines = new Machines(storage);
    expect(machines.snapshot().looks).toEqual({ tints: { build: "lime" }, shows: "all" });
    machines.setShows("this");
    expect(JSON.parse(store.get(LOOKS_KEY)!)).toEqual({ v: 1, tints: { build: "lime" }, shows: "this" });
    // Remembered again, it starts with no tint.
    machines.remember("arthur");
    expect(machines.snapshot().looks.tints.arthur).toBeUndefined();
  });

  it("leave tints alone when the remembered list is not one this Sidelit can read", () => {
    const { storage, store } = memory();
    store.set(LOOKS_KEY, JSON.stringify({ v: 1, tints: { arthur: "teal" }, shows: "this" }));
    store.set(REMEMBERED_KEY, JSON.stringify({ v: 2, machines: ["arthur"] }));
    expect(new Machines(storage).snapshot().looks.tints).toEqual({ arthur: "teal" });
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

  it("keep a machine's last list while it is away, out of the notice, until it answers with a new one", () => {
    const { storage } = memory();
    const machines = new Machines(storage);
    machines.remember("arthur");
    machines.status({ machine: "arthur", state: "connected", version: "0.12.13" });
    machines.waitingList("arthur", [entry("a1", 20), entry("a2", 10)]);
    expect(machines.snapshot().notice?.count).toBe(2);
    machines.announce();
    machines.status({ machine: "arthur", state: "notConnected", reason: "Lost." });
    machines.wentAway("arthur");
    expect(machines.snapshot().waiting.arthur).toBeUndefined();
    expect(machines.snapshot().away.arthur.map((e) => e.id)).toEqual(["a1", "a2"]);
    expect(machines.snapshot().notice).toBeUndefined();
    expect(allWaiting({}, ["arthur"], machines.snapshot().away).map((w) => [w.entry.id, w.away])).toEqual([["a1", true], ["a2", true]]);
    // The same list on return was seen already; the new list replaces the kept one.
    machines.waitingList("arthur", [entry("a1", 20)]);
    expect(machines.snapshot().away.arthur).toBeUndefined();
    expect(machines.snapshot().notice).toBeUndefined();
  });

  it("keep nothing of a forgotten machine's list, even when its disconnect reports it away", () => {
    const { storage } = memory();
    const machines = new Machines(storage);
    machines.remember("arthur");
    machines.status({ machine: "arthur", state: "connected", version: "0.12.13" });
    machines.waitingList("arthur", [entry("a1", 20)]);
    machines.forget("arthur");
    expect(machines.snapshot().waiting.arthur).toBeUndefined();
    // The disconnect that follows: Rust's away list, then the state.
    machines.wentAway("arthur");
    machines.status({ machine: "arthur", state: "notConnected", reason: "Disconnected." });
    machines.wentAway("arthur");
    expect(machines.snapshot().away.arthur).toBeUndefined();
    expect(machines.snapshot().waiting.arthur).toBeUndefined();
    expect(allWaiting(machines.snapshot().waiting, ["arthur"], machines.snapshot().away)).toEqual([]);
  });

  it("keep a list aside only for a machine still remembered or connected", () => {
    const { storage } = memory();
    const machines = new Machines(storage);
    // Connected without being remembered, as one past the eight is: kept while connected, as any.
    machines.status({ machine: "zaphod", state: "connected", version: "0.12.13" });
    machines.waitingList("zaphod", [entry("z1", 5)]);
    machines.wentAway("zaphod");
    expect(machines.snapshot().away.zaphod).toHaveLength(1);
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

// Rex labels may be any of these: each must read only what was put there under it, never a property of every object.
const PROTOTYPE_NAMES = ["constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "__proto__"];

describe("a machine named like a property of every object", () => {
  it("has no tint, state, list, or folder it was not given", () => {
    const { storage } = memory();
    const machines = new Machines(storage);
    for (const name of PROTOTYPE_NAMES) machines.remember(name);
    const view = machines.snapshot();
    for (const name of PROTOTYPE_NAMES) {
      expect(view.states[name], name).toBeUndefined();
      expect(view.waiting[name], name).toBeUndefined();
      expect(view.folders[name], name).toBeUndefined();
      expect(view.looks.tints[name], name).toBeUndefined();
    }
    expect(view.notice).toBeUndefined();
    const rows = machineRows(view, [], "/home/me/notes", view.looks.tints);
    for (const row of rows.slice(1)) {
      expect(row.tint, row.name).toBeUndefined();
      expect(row.line, row.name).toBe("Checking…");
    }
  });

  it("says which machines can keep a tint", () => {
    const view = { states: { zaphod: { machine: "zaphod", state: "connected" as const, version: "0.12.13" } }, remembered: ["arthur"], waiting: {} };
    expect(machineRows(view, [], "", {}).slice(1).map((r) => [r.name, r.kept])).toEqual([["arthur", true], ["zaphod", false]]);
  });

  it("keeps a tint, a list, and a folder of its own", () => {
    const { storage } = memory();
    const machines = new Machines(storage);
    machines.remember("constructor");
    machines.remember("toString");
    machines.setTint("constructor", "teal");
    expect(machines.snapshot().looks.tints.constructor).toBe("teal");
    expect(machines.snapshot().looks.tints.toString).toBeUndefined();
    machines.setTint("constructor", undefined);
    expect(machines.snapshot().looks.tints.constructor).toBeUndefined();
    machines.status({ machine: "valueOf", state: "connected", version: "0.12.13" });
    machines.waitingList("valueOf", [entry("a1", 10)]);
    machines.granted("toString", "remote://toString/home/me");
    expect(machines.snapshot().folders.toString).toBe("remote://toString/home/me");
    expect(machines.snapshot().waiting.valueOf).toHaveLength(1);
    const rows = machineRows(machines.snapshot(), [], "", {});
    expect(rows.find((r) => r.machine === "valueOf")?.line).toBe("1 waiting");
    expect(allWaiting(machines.snapshot().waiting, ["constructor", "valueOf"]).map((w) => w.machine)).toEqual(["valueOf"]);
  });

  it("is read from plain records without reaching their prototype", () => {
    const plain = { states: {}, remembered: ["constructor", "toString"], waiting: {} };
    expect(machineRows(plain, [], "", {}).slice(1).map((r) => r.line)).toEqual(["Checking…", "Checking…"]);
    expect(allWaiting({}, ["constructor", "valueOf"])).toEqual([]);
    expect(waitingNotice({}, ["constructor", "hasOwnProperty"], new Set())).toBeUndefined();
    expect(readLooks(JSON.stringify({ v: 1, tints: { constructor: "teal", __proto__: "teal" }, shows: "this" })).tints.constructor).toBe("teal");
  });
});

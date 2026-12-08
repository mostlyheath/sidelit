// Documents handed over from another machine while Sidelit was away: what the notice says, and when.
import { describe, expect, it } from "vitest";
import type { WaitingEntry } from "../src/api";
import { Machines } from "../src/remote";
import { waitingKey, waitingNotice, waitingWords, whenWords } from "../src/remote-id";

const entry = (id: string, at = 0): WaitingEntry => ({ id, path: `remote://arthur/home/me/${id}.md`, at, walk: false });
const storage = (remembered: string[]) => {
  const store = new Map([["remoteMachines", JSON.stringify(remembered)]]);
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
};

describe("the notice of documents waiting", () => {
  it("counts every document on the machines in use, while one is not yet announced", () => {
    const waiting = { arthur: [entry("a"), entry("b")], zaphod: [entry("z")], other: [entry("o")] };
    expect(waitingNotice(waiting, ["arthur"], new Set())).toEqual({ count: 2, machines: ["arthur"] });
    expect(waitingNotice(waiting, ["zaphod", "arthur"], new Set())).toEqual({ count: 3, machines: ["zaphod", "arthur"] });
    expect(waitingNotice(waiting, [], new Set())).toBeUndefined();
    const seen = new Set([waitingKey("arthur", "a"), waitingKey("arthur", "b")]);
    expect(waitingNotice(waiting, ["arthur"], seen)).toBeUndefined();
    // A machine's id is its own: the same id elsewhere is another entry.
    expect(waitingNotice({ arthur: [entry("a")], zaphod: [entry("a")] }, ["arthur", "zaphod"], new Set([waitingKey("arthur", "a")]))).toEqual({ count: 2, machines: ["arthur", "zaphod"] });
    expect(waitingNotice({ arthur: [] }, ["arthur"], new Set())).toBeUndefined();
  });

  it("says how many, from where", () => {
    expect(waitingWords({ count: 1, machines: ["arthur"] })).toBe("1 document from arthur is waiting");
    expect(waitingWords({ count: 3, machines: ["arthur"] })).toBe("3 documents from arthur are waiting");
    expect(waitingWords({ count: 5, machines: ["arthur", "zaphod"] })).toBe("5 documents from 2 machines are waiting");
  });

  it("says when in words, and a clock ahead of this Mac's as just now", () => {
    const now = 1_765_190_400;
    expect(whenWords(now, now)).toBe("just now");
    expect(whenWords(now + 300, now)).toBe("just now");
    expect(whenWords(now - 59, now)).toBe("just now");
    expect(whenWords(now - 60, now)).toBe("1 minute ago");
    expect(whenWords(now - 12 * 60, now)).toBe("12 minutes ago");
    expect(whenWords(now - 3600, now)).toBe("1 hour ago");
    expect(whenWords(now - 3 * 3600 - 59, now)).toBe("3 hours ago");
    const older = whenWords(now - 2 * 86400, now);
    expect(older).not.toMatch(/ago/);
    expect(older).toMatch(/\d/);
  });
});

describe("the store", () => {
  it("shows the notice for new entries only, until the person closes it or sees the list", () => {
    const machines = new Machines(storage(["arthur"]));
    expect(machines.snapshot().notice).toBeUndefined();
    machines.waitingList("arthur", [entry("a"), entry("b")]);
    expect(machines.snapshot().notice).toEqual({ count: 2, machines: ["arthur"] });
    machines.announce();
    expect(machines.snapshot().notice).toBeUndefined();
    // The same list again, as after a reconnect.
    machines.waitingList("arthur", [entry("a"), entry("b")]);
    expect(machines.snapshot().notice).toBeUndefined();
    machines.waitingList("arthur", [entry("c"), entry("a"), entry("b")]);
    expect(machines.snapshot().notice).toEqual({ count: 3, machines: ["arthur"] });
    machines.waitingList("arthur", []);
    expect(machines.snapshot().notice).toBeUndefined();
    expect(machines.snapshot().waiting).toEqual({});
  });

  it("says nothing of a machine the person does not use, and announcing nothing new changes nothing", () => {
    const machines = new Machines(storage([]));
    let told = 0;
    machines.subscribe(() => told++);
    machines.waitingList("arthur", [entry("a")]);
    expect(machines.snapshot().notice).toBeUndefined();
    expect(machines.snapshot().waiting.arthur).toHaveLength(1);
    machines.remember("arthur");
    expect(machines.snapshot().notice).toEqual({ count: 1, machines: ["arthur"] });
    machines.announce();
    const after = told;
    machines.announce();
    expect(told).toBe(after);
  });

  it("forgets what it announced once an entry leaves every list, so an entry that returns is new", () => {
    const machines = new Machines(storage(["arthur"]));
    machines.waitingList("arthur", [entry("a")]);
    machines.announce();
    machines.waitingList("arthur", []);
    machines.waitingList("arthur", [entry("a")]);
    expect(machines.snapshot().notice).toEqual({ count: 1, machines: ["arthur"] });
  });
});

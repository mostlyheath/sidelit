import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { barWords, sendBackWhy, Verdicts, waiter } from "../src/verdicts";

const shown = { path: "/a.md", text: "plan", disk: { text: "plan", hash: "hash" } };
const store = (send = vi.fn(async () => ({ verdict: "approved" })), dismiss = vi.fn(async () => {})) =>
  ({ store: new Verdicts({ send, dismiss } as never), send, dismiss });

describe("a review an agent waits for", () => {
  it("says who waits and where, and never more", () => {
    expect(waiter({ from: "Claude Code", machine: "arthur" })).toBe("Claude Code on arthur");
    expect(waiter({ from: "  ", machine: null })).toBe("An agent");
  });

  it("sends back only real notes, with their captured quotes, once", async () => {
    const { store: s, send } = store();
    s.arrive({ id: "r1", from: "Codex" }, "/a.md", null);
    const review = () => s.get("r1")!;
    expect(sendBackWhy(review())).toBe("Write a note first");
    const n = s.addNote("r1", "a passage")!;
    expect(sendBackWhy(review())).toBe("Write a note first");
    s.editNote("r1", n, "Change it.");
    s.addNote("r1", "");
    expect(sendBackWhy(review())).toMatch(/empty/);
    s.editNote("r1", review().notes[1].id, "On the whole.");
    expect(sendBackWhy(review())).toBeUndefined();
    await s.send("r1", "changes");
    expect(send).toHaveBeenCalledWith("r1", "changes", [{ quote: "a passage", note: "Change it." }, { quote: "", note: "On the whole." }]);
    expect(barWords(review())).toBe("Sent back with 2 notes. Codex has your verdict.");
    await s.send("r1", "approved", shown);
    s.addNote("r1", "late");
    expect(send).toHaveBeenCalledTimes(1);
    expect(review().notes).toHaveLength(2);
  });

  it("keeps a failed send until the person tries again, and a newer review replaces the older", async () => {
    const send = vi.fn().mockRejectedValueOnce("The verdict could not be sent. Try again.").mockResolvedValue({ verdict: "approved" });
    const { store: s } = store(send);
    s.arrive({ id: "r1" }, "/a.md", "arthur");
    await s.send("r1", "approved", shown);
    expect(s.get("r1")!.state).toBe("failed");
    expect(send).toHaveBeenCalledTimes(1);
    s.addNote("r1", "kept");
    expect(s.texts()).toEqual(["kept"]);
    s.arrive({ id: "r2" }, "/a.md", "arthur");
    expect(s.get("r1")).toBeUndefined();
    // Its send was tried, so its notes do not move.
    expect(s.get("r2")!.notes).toEqual([]);
  });

  it("carries notes to a newer review in the order Rust tells it, but never from one whose verdict went out", async () => {
    const { store: s } = store(vi.fn(async () => { throw "The verdict could not be sent. Try again."; }));
    s.arrive({ id: "old" }, "/a.md", null);
    s.addNote("old", "kept passage");
    // Rust ends the old one first, then the new one arrives.
    s.ended("old", "replaced");
    s.arrive({ id: "new" }, "/a.md", null);
    expect(s.get("new")!.notes.map((n) => n.quote)).toEqual(["kept passage"]);
    // A send that failed may have reached the command: its notes stay with it.
    await s.send("new", "approved", shown);
    expect(s.get("new")!.state).toBe("failed");
    s.ended("new", "replaced");
    s.arrive({ id: "newer" }, "/a.md", null);
    expect(s.get("newer")!.notes).toEqual([]);
    // Nor from one that ended any other way.
    s.addNote("newer", "x");
    s.ended("newer", "withdrawn");
    s.arrive({ id: "last" }, "/a.md", null);
    expect(s.get("last")!.notes).toEqual([]);
  });

  it("explains an oversized review and carries its unsent notes to the replacement", async () => {
    const refusal = "This review is too long to send. Shorten or remove some notes, then send it again.";
    const { store: s } = store(vi.fn().mockRejectedValue(refusal));
    s.arrive({ id: "old" }, "/a.md", null);
    for (let i = 0; i < 12; i++) s.editNote("old", s.addNote("old", "")!, "字".repeat(1999));
    await s.send("old", "changes");
    const old = s.get("old")!;
    expect(barWords(old)).toBe(refusal);
    s.ended("old", "replaced");
    s.arrive({ id: "new" }, "/a.md", null);
    expect(s.get("new")!.notes).toHaveLength(12);
    expect(s.get("new")!.notes).toEqual(old.notes);
  });

  it("gives no verdict on dismiss, close, or quit, and says when the agent went", async () => {
    const { store: s, dismiss } = store();
    s.arrive({ id: "a" }, "/a.md", null);
    s.arrive({ id: "b" }, "/b.md", null);
    s.arrive({ id: "c" }, "/c.md", null);
    await s.dismiss("a", "dismissed");
    expect(barWords(s.get("a")!)).toMatch(/^Dismissed\. An agent gets no verdict/);
    s.ended("b", "withdrawn");
    expect(barWords(s.get("b")!)).toBe("An agent stopped waiting. No verdict was sent.");
    s.arrive({ id: "d" }, "/d.md", "arthur");
    s.ended("d", "answered");
    expect(barWords(s.get("d")!)).toBe("The verdict was given from another Sidelit connected to arthur. Nothing was sent from here.");
    await s.endAll("quit");
    expect(dismiss.mock.calls).toEqual([["a", "dismissed"], ["c", "quit"]]);
    expect(s.waiting()).toEqual([]);
  });
});

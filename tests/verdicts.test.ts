import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { barWords, sendBackWhy, Verdicts, waiter } from "../src/verdicts";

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
    await s.send("r1", "approved");
    s.addNote("r1", "late");
    expect(send).toHaveBeenCalledTimes(1);
    expect(review().notes).toHaveLength(2);
  });

  it("keeps a failed send until the person tries again, and a newer review replaces the older", async () => {
    const send = vi.fn().mockRejectedValueOnce("The verdict could not be sent. Try again.").mockResolvedValue({ verdict: "approved" });
    const { store: s } = store(send);
    s.arrive({ id: "r1" }, "/a.md", "arthur");
    await s.send("r1", "approved");
    expect(s.get("r1")!.state).toBe("failed");
    expect(send).toHaveBeenCalledTimes(1);
    s.addNote("r1", "kept");
    s.arrive({ id: "r2" }, "/a.md", "arthur");
    expect(s.get("r1")).toBeUndefined();
    expect(s.get("r2")!.notes.map((n) => n.quote)).toEqual(["kept"]);
    expect(s.texts()).toEqual(["kept"]);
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

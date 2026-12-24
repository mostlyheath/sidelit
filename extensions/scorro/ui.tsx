import { createRoot } from "react-dom/client";
import { SCORRO_LIMIT } from "@sidelit/scorro";
import { Reader } from "../../src/scorro/Reader";

const host = document.getElementById("reader")!;
const data = document.getElementById("snapshot")!;
try {
  const { version, title, text } = JSON.parse(data.textContent!);
  if (version !== 1 || typeof title !== "string" || typeof text !== "string" ||
      text.length > SCORRO_LIMIT || text.includes("\0")) throw Error();
  // Each frame is one immutable revision. No workspace, file, or link handlers.
  const input = { id: "snapshot", revision: "1", text };
  createRoot(host).render(<Reader input={input} title={title} detail="Read only"
    onReady={() => { document.title = "Scorro · Ready"; }} />);
} catch {
  host.textContent = "Scorro couldn’t load this snapshot.";
} finally {
  data.remove();
}

import "@sidelit/scorro/page.css";
import { createReader } from "@sidelit/scorro/reader";

const reader = createReader(document.querySelector("main"), {
  onLink({ block }) {
    if (block !== undefined) reader.goTo(block);
  },
});
await reader.open({
  id: "field-notes", revision: "1",
  text: "# Field notes\n\nAt dusk, we counted **four** lights.\n\nThe distance is $d = ct$.",
});

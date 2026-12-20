import { useState } from "react";
import { createRoot } from "react-dom/client";

type ViewerComponent = typeof import("./Viewer").default;

function Reference() {
  const [opened, setOpened] = useState<{ file: File; Viewer: ViewerComponent }>();
  return <>
    <label>Open PDF <input type="file" accept=".pdf,application/pdf" onChange={async event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) setOpened({ file, Viewer: (await import("./Viewer")).default });
    }} /></label>
    {opened && <opened.Viewer file={opened.file} onClose={() => setOpened(undefined)} />}
  </>;
}

createRoot(document.getElementById("root")!).render(<Reference />);

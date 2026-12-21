import React, { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { createReader } from "@sidelit/scorro/reader";
import "@sidelit/scorro/page.css";

function Article({ id, revision, text }) {
  const host = useRef(null);
  const reader = useRef(null);
  useEffect(() => {
    const instance = createReader(host.current);
    reader.current = instance;
    return () => instance.dispose();
  }, []);
  useEffect(() => {
    reader.current.open({ id, revision, text }).catch(error => {
      if (error.name !== "AbortError") console.error("Unable to open article");
    });
  }, [id, revision, text]);
  return <div style={{ height: "100dvh" }} ref={host} />;
}

createRoot(document.querySelector("main")).render(
  <React.StrictMode>
    <Article id="field-notes" revision="1" text={"# Field notes\n\nAt dusk, we counted **four** lights."} />
  </React.StrictMode>,
);

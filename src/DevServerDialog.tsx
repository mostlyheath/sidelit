import { useEffect, useRef, useState } from "react";
import Dialog from "./Dialog";
import { localServerUrl } from './preview-security';
import { ErrorText } from "./MessageView";

export default function DevServerDialog({
  value, onOpen, onClose,
}: {
  value: string;
  onOpen: (url: string) => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(value || "http://localhost:3000");
  const [error, setError] = useState<unknown>("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const open = () => {
    try {
      onOpen(localServerUrl(url));
    } catch (reason) {
      setError(reason);
    }
  };
  return (
    <Dialog title="Open development server" onClose={onClose} className="server-dialog">
      <p>Show a page from a development server on this computer. Its scripts run as that server’s own page, apart from Sidelit.</p>
      <details className="server-details"><summary>Details</summary><p>Only localhost, 127.0.0.1, and [::1] open. Hot reload stays with the development server. To select elements on the page, enable the inspection bridge above the preview.</p></details>
      <label className="field-label" htmlFor="dev-server-url">URL</label>
      <input ref={input} className="field" id="dev-server-url" value={url} onChange={(event) => setUrl(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") open(); }} placeholder="http://localhost:5173" />
      {!!error && <div className="dialog-error" role="alert"><ErrorText error={error} doing="open that address" /></div>}
      <div className="dialog-actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={open}>Open preview</button></div>
    </Dialog>
  );
}

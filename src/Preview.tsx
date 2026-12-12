import { useReadingTime, type Reading } from "./reading";
import { FRAME_KEYS } from './shortcuts';
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Waiting } from './marks';
import { preparePreview } from './preview-html';
import { lineForText, parseSelection, parseRect, type SelectionContext } from './inspection';
import { localServerUrl } from './preview-security';
import { parsePreviewPosition, previewPosition, rememberPreviewPosition } from './preview-position';
import runtime from '../public/preview-runtime/runtime.js?raw';
import { claimJump, claimReveal, type Jump } from './jump';
import type { ResolvedTheme } from './appearance';
import { ErrorText, MessageText } from './MessageView';
import { rawText } from './messages';
import { BRIDGE_FORMAT, BRIDGE_WORDS, bridgeProblem, type BridgeProblem } from './bridge';

// Preparing the page worked and handing it to the preview did not, so the document is not at fault.
export class PublishFailure extends Error {
  constructor(readonly cause: unknown) { super(rawText(cause)); }
}
export default function Preview({ reading, path, source = '', format, url, inspect, onText, onElement, onError, refresh = 0, onDismiss, onShortcut, theme = 'dark', fontSize = 16, fullWidth = false, jump, onJumpMissed, attachment, reveal = 0 }: {
  reading?: Reading;
  path?: string; source?: string; format: 'html' | 'mdx' | 'url'; url?: string; jump?: Jump; onJumpMissed?: (jump: Jump) => void;
  inspect: boolean; onText: (value: SelectionContext | null) => void; onElement: (value: SelectionContext) => void;
  onError: (error: unknown) => void; refresh?: number; onDismiss?: () => void; onShortcut?: (key: string) => void;
  theme?: ResolvedTheme; fontSize?: number; fullWidth?: boolean;
  attachment?: SelectionContext; reveal?: number;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [trustedPath, setTrustedPath] = useState('');
  const [src, setSrc] = useState('');
  const [error, setError] = useState<unknown>('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [reload, setReload] = useState(0);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [bridgeEnabled, setBridgeEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  useReadingTime(ready && format === "html" ? reading : undefined, path, source);
  // The page's bridge speaks a format this app does not read.
  const [bridgeOff, setBridgeOff] = useState<BridgeProblem>();
  const compiled = useRef<string | undefined>(undefined);
  const callbacks = useRef({ onText, onElement, onError, onDismiss, onShortcut });
  callbacks.current = { onText, onElement, onError, onDismiss, onShortcut };
  const jumpMissed = useRef(onJumpMissed);
  jumpMissed.current = onJumpMissed;
  const remote = format === 'url';
  const positionKey = path || url || '';
  const allowScripts = !!path && trustedPath === path;
  const connect = () => {
    const enabled = !remote || bridgeEnabled;
    const place = path && reading?.anchor(path, 'read');
    const position = previewPosition(positionKey) ?? (place ? { x: 0, y: 0, place } : undefined);
    frame.current?.contentWindow?.postMessage({ source: 'sidelit-host', v: BRIDGE_FORMAT, token: id, enabled, inspect: enabled && inspect, attachment: attachment ?? null, places: !!reading, position: enabled ? position : undefined, appearance: format === 'mdx' ? { theme, fontSize, fullWidth } : undefined }, remote && url ? new URL(url).origin : '*');
  };
  useEffect(() => {
    let alive = true; setReady(false); setWarnings([]); setBridgeOff(undefined);
    // While typing MDX, wait for a pause and keep the last good render through syntax errors.
    if (format !== 'mdx') setError('');
    const typing = format === 'mdx' && compiled.current !== undefined && compiled.current !== source;
    compiled.current = source;
    const publication = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (remote) {
      try { setSrc(localServerUrl(url || '')); } catch (error) { setError(error); }
    } else if (path) {
      timer = setTimeout(() => {
        void preparePreview(source, path, format, allowScripts, runtime, api.previewAsset)
          .then(async result => {
            if (!alive) return;
            const address = await api.publishPreview(publication, result.html).catch(cause => { throw new PublishFailure(cause); });
            if (alive) { setError(''); setWarnings(result.warnings); setSrc(address + '?revision=' + crypto.randomUUID()); }
            else void api.releasePreview(publication).catch(() => {});
          }).catch(error => { if (alive) setError(error); });
      }, typing ? 300 : 0);
    }
    return () => { alive = false; clearTimeout(timer); void api.releasePreview(publication).catch(() => {}); };
  }, [path, source, format, url, allowScripts, reload, refresh, id, remote]);
  useEffect(() => { connect(); }, [inspect, src, bridgeEnabled, theme, fontSize, fullWidth, attachment]);
  useEffect(() => {
    if (ready && attachment && (!remote || bridgeEnabled) && claimReveal(reveal)) {
      frame.current?.contentWindow?.postMessage({ source: 'sidelit-host', v: BRIDGE_FORMAT, token: id, reveal: true }, remote && url ? new URL(url).origin : '*');
    }
  }, [reveal, ready, attachment, remote, bridgeEnabled, url, id]);
  const location = useRef(path && reading?.anchor(path, 'read') || { block: 0, offset: 0 });
  useEffect(() => {
    // A dev-server page may run an older copy of sidelit.js, which would read an unknown message as a new connection.
    if (!reading || !path || remote) return;
    return reading.track(path, 'page', () => location.current, place => {
      location.current = place;
      frame.current?.contentWindow?.postMessage({ source: 'sidelit-host', v: BRIDGE_FORMAT, token: id, restorePlace: place }, '*');
    });
  }, [reading, path, id, remote]);
  // Kept until a frame answers: a file watcher can replace the frame while a request is on its way.
  const pendingJump = useRef<Jump | undefined>(undefined);
  useEffect(() => {
    if (!remote && claimJump(jump, 'preview')) pendingJump.current = jump;
    const pending = pendingJump.current;
    if (!ready || !pending) return;
    if (!pending.heading && !pending.text) {
      pendingJump.current = undefined;
      if (pending.restore) reading?.restore(pending.restore, 'page');
      pending.arrived?.();
      return;
    }
    frame.current?.contentWindow?.postMessage({ source: 'sidelit-host', v: BRIDGE_FORMAT, token: id, ...(pending.heading ? { heading: pending.heading.index } : { find: pending.text }) }, '*');
  }, [jump?.nonce, ready, remote, id]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data?.source !== 'sidelit-preview' || event.data.token !== id) return;
      if (remote && (!bridgeEnabled || event.origin !== new URL(url!).origin)) return;
      if (!remote && event.origin !== 'null') return;
      const problem = bridgeProblem(event.data);
      if (problem) { setBridgeOff(problem); return; }
      if (event.data.type === 'position') {
        const position = parsePreviewPosition(event.data.context);
        if (position) {
          rememberPreviewPosition(positionKey, position);
          const place = event.data.context?.anchor?.place;
          if (path && reading && Number.isInteger(place?.block) && place.block >= 0 && place.block <= 100000 &&
              Number.isInteger(place.offset) && place.offset >= 0 && place.offset <= 1e6) {
            location.current = { block: place.block, offset: place.offset };
            if (place.block || reading.anchor(path, 'read')) reading.move(path, 'read', location.current);
          }
        }
        return;
      }
      if (event.data.type === 'ready') { setReady(true); return; }
      if (event.data.type === 'find-found') { pendingJump.current?.arrived?.(); pendingJump.current = undefined; return; }
      if (event.data.type === 'find-missed') {
        const missed = pendingJump.current; pendingJump.current = undefined;
        if (missed) { jumpMissed.current?.(missed); missed.arrived?.(); }
        return;
      }
      if (event.data.type === 'clear-selection') { callbacks.current.onText(null); return; }
      if (event.data.type === 'dismiss') { callbacks.current.onDismiss?.(); return; }
      if (event.data.type === 'shortcut' && Object.hasOwn(FRAME_KEYS, event.data.context)) { callbacks.current.onShortcut?.(event.data.context); return; }
      if (event.data.type === 'error' && typeof event.data.context === 'string') { setWarnings(old => [...old.slice(-4), event.data.context.slice(0, 1000)]); return; }
      const selection = parseSelection(event.data.context);
      if (!selection || !['text', 'element'].includes(event.data.type) || selection.type !== event.data.type) return;
      const line = !remote && path ? lineForText(source, selection.text) : null;
      const rect = parseRect(event.data.context?.rect), bounds = frame.current!.getBoundingClientRect();
      let pageUrl: string | undefined;
      if (remote && typeof event.data.context?.url === 'string' && event.data.context.url.length <= 4096) {
        try { const current = new URL(event.data.context.url); if (current.origin === new URL(url!).origin) pageUrl = current.href; } catch { /* Page URLs are untrusted. */ }
      }
      const context = { ...selection, sourceLine: line, locatorConfidence: line ? 'inferred' as const : undefined,
        pageUrl,
        rect: rect ? { x: bounds.x + Math.max(0, Math.min(bounds.width, rect.x)), y: bounds.y + Math.max(0, Math.min(bounds.height, rect.y)), width: Math.min(bounds.width, rect.width), height: Math.min(bounds.height, rect.height) } : undefined };
      (event.data.type === 'text' ? callbacks.current.onText : callbacks.current.onElement)(context);
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, [id, path, source, remote, url, bridgeEnabled, positionKey, reading]);
  const [details, setDetails] = useState(false);
  return <section className="preview-shell">
    <div className="preview-toolbar">
      <div className="preview-actions">
        <button aria-expanded={details} aria-controls="preview-details" onClick={() => setDetails(value => !value)}>Details</button>
        {format === 'html' && <label><input type="checkbox" checked={allowScripts} aria-describedby="trust-note trust-bridge" onChange={event => setTrustedPath(event.target.checked ? path! : '')} />Trust page scripts{allowScripts && <span className="preview-trust"> · running, this tab only</span>}</label>}
        {remote && <label><input type="checkbox" checked={bridgeEnabled} onChange={event => setBridgeEnabled(event.target.checked)} />Enable inspection bridge</label>}
        <button onClick={() => setReload(value => value + 1)}>Refresh</button>
      </div>
    </div>
    <div id="preview-details" className="preview-trust-note" hidden={!details}>
      {remote && <p className="preview-address">{url}</p>}
      <div className="preview-size">
        <label>Width <input className="field" aria-label="Preview width" type="number" min={240} max={3840} placeholder="Fluid" value={width || ''} onChange={event => setWidth(Math.min(3840, Math.max(0, Number(event.target.value))))} /></label>
        <label>Height <input className="field" aria-label="Preview height" type="number" min={240} max={2160} placeholder="Auto" value={height || ''} onChange={event => setHeight(Math.min(2160, Math.max(0, Number(event.target.value))))} /></label>
      </div>
      {format === 'html' && !remote && <>
        <strong>What trusting a page allows</strong>
        <p id="trust-note">The page's own scripts run in the preview, in a frame with no network, no file access, and no native APIs. They can still send the same messages the preview sends: a text or element selection, a shortcut key (inspect, request, search, refresh, sidebar, command palette), or a warning. Sidelit handles those as it would your own. Trust ends when you leave the tab or untick it.</p>
        <div id="trust-bridge"><p>The page's preview bridge can also ask Sidelit to:</p>
        <ul><li>hide the open request composer (Escape in the page);</li><li>clear the current selection;</li><li>remember the page's scroll position;</li><li>say it is ready, or that a search found or missed its text;</li><li>show a warning.</li></ul></div>
      </>}
    </div>
    {bridgeOff && <div className="fidelity-note" role="status">{BRIDGE_WORDS[bridgeOff]}</div>}
    {remote && bridgeEnabled && !ready && !bridgeOff && <div className="fidelity-note">Waiting for the page’s inspection bridge. Include extensions/preview-bridge/sidelit.js in your development app. If the page is blank, check that the server is running and allows embedding.</div>}
    {warnings.length > 0 && <details className="preview-warnings"><summary>{warnings.length} preview warning{warnings.length === 1 ? '' : 's'}</summary>{warnings.map((warning, i) => <p key={i}>{warning}</p>)}</details>}
    {!!error && src && format === 'mdx' && <div className="fidelity-note" role="status"><MessageText message={error instanceof PublishFailure
      ? { text: 'Showing the last good render.', next: 'Sidelit could not show the new version. Use Refresh to try again.', details: rawText(error.cause) }
      : { text: 'Showing the last good render.', next: 'The document has an error. Use Source to correct it.', details: rawText(error) }} /></div>}
    {!!error && !(src && format === 'mdx') ? <div className="preview-error" role="alert"><strong>Preview unavailable</strong><div><ErrorText error={error} doing="prepare the preview" /></div><small>Use Source to correct the document, or Dev Server for project imports and runtime dependencies.</small></div>
      : src ? <div className={'preview-viewport' + (!width ? ' viewport-fluid' : '')}>
        <iframe key={remote ? src + ':' + reload + ':' + refresh : src} ref={frame} className="preview-frame" title="Sidelit preview" sandbox={remote ? 'allow-scripts allow-same-origin allow-forms' : 'allow-scripts'} src={src}
          style={{ width: width ? Math.max(240, width) : '100%', height: height ? Math.max(240, height) : '100%', minHeight: height ? Math.max(240, height) : '100%' }} onLoad={connect} />
      </div> : <div className="loading"><Waiting word="Preparing preview…" /></div>}
  </section>;
}

// This component is bundled only into the opaque-origin preview frame.
import { isValidElement, useEffect, useRef, useState, type ComponentProps } from 'react';
import { mount } from 'pele';
import { TOO_LARGE, mermaidOptions, pastLimit, tooLarge } from './mermaid-options';

function Diagram({ source, limited }: { source: string; limited: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  // Past the limit, the source is shown and nothing is drawn: a drawing cannot be stopped once it starts.
  const [large, setLarge] = useState(false);
  const skipped = limited || tooLarge(source);
  useEffect(() => {
    setLarge(false);
    if (skipped) return;
    const options = () => ({
      ...mermaidOptions, fontSize: parseFloat(getComputedStyle(document.body).fontSize) || 16,
      onRender: () => setError(''), onError: (error: unknown) => { setLarge(pastLimit(error)); setError(String(error).slice(0, 1000)); },
    });
    let diagram: ReturnType<typeof mount>;
    try { diagram = mount(container.current!, source, options()); }
    catch (error) { setLarge(pastLimit(error)); setError(String(error).slice(0, 1000)); return; }
    // Font-size changes do not always change the container width.
    const appearance = new MutationObserver(() => diagram.update(source, options()));
    appearance.observe(document.body, { attributes: true, attributeFilter: ['style'] });
    return () => { appearance.disconnect(); diagram.destroy(); };
  }, [source, skipped]);
  const tooBig = !limited && (skipped || large);
  const failure = limited ? 'Only the first 32 diagrams are rendered.' : tooBig ? TOO_LARGE : error;
  return <figure className="sidelit-diagram">
    <div ref={container} hidden={!!failure} />
    {failure && <div role="status">{tooBig ? failure : limited ? <>Diagram unavailable. Use Source to edit it. {failure}</> : <>Diagram unavailable. Use Source to edit it. <details className="message-details"><summary>Details</summary><pre>{failure}</pre></details></>}</div>}
    <details open={failure ? true : undefined}>
      <summary>Diagram source</summary>
      <pre><code>{source}</code></pre>
    </details>
  </figure>;
}

export function PreviewCodeBlock({ children, ...props }: ComponentProps<'pre'>) {
  if (isValidElement<{ children?: unknown; 'data-mermaid'?: string }>(children) &&
      typeof children.props.children === 'string' && children.props['data-mermaid']) {
    return <Diagram source={children.props.children} limited={children.props['data-mermaid'] === 'limit'} />;
  }
  return <pre {...props}>{children}</pre>;
}

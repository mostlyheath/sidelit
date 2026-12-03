// This bundle executes only in the opaque-origin preview frame.
import React from 'react';
import { createRoot } from 'react-dom/client';
import * as runtime from 'react/jsx-runtime';
import { PreviewCodeBlock } from './preview-mermaid';

const config = JSON.parse(document.getElementById('sidelit-mdx')!.textContent!);
// CSS cannot see text beside an image, so a paragraph that mixes the two says so and keeps the reading width.
const Paragraph = ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
  const parts = React.Children.toArray(children);
  const mixed = parts.some(c => React.isValidElement(c) && c.type === 'img') && parts.some(c => typeof c === 'string' && c.trim());
  return React.createElement('p', mixed ? { ...props, 'data-mixed': '' } : props, children);
};
const components = { p: Paragraph, pre: PreviewCodeBlock, ...Object.fromEntries(['Callout', 'Card', 'Badge', 'Stack'].map(name => [name,
  ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => React.createElement(name === 'Badge' ? 'span' : 'div', { ...props, className: `sidelit-${name.toLowerCase()} ${props.className || ''}` }, children),
])) };
// A sentence and what to do, with the system's text under Details.
const failure = (error: string) => React.createElement('div', { role: 'alert' }, 'Preview rendering failed. Use Source to correct the document.',
  React.createElement('details', null, React.createElement('summary', null, 'Details'), React.createElement('pre', null, error)));
class RenderBoundary extends React.Component<React.PropsWithChildren, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(error: unknown) { return { error: String(error) }; }
  render() { return this.state.error ? failure(this.state.error) : this.props.children; }
}
try {
  const { default: Content } = new Function(config.code)({ ...runtime, baseUrl: 'https://sidelit.invalid/' });
  createRoot(document.getElementById('sidelit-root')!).render(React.createElement(RenderBoundary, null, React.createElement(Content, { components })));
} catch (error) {
  createRoot(document.getElementById('sidelit-root')!).render(failure(String(error)));
  throw error;
}

import { useRef, useState, type CSSProperties } from "react";
import { defaults, dimensions, loadPreferences, papers, savePreferences, type Preferences } from "./preferences";
import "./appearance.css";

export { defaults, papers, type Preferences } from "./preferences";

export type ReadingPreferences = ReturnType<typeof useReadingPreferences>;

export function useReadingPreferences() {
  const [{ prefs, notice }, update] = useState(loadPreferences);
  const beforeReflow = useRef<(() => void) | null>(null);
  // This hook outlives keyed reading sessions in both the desktop and playground.
  // The engine uses only the object identity for its short-lived layout policy.
  const layoutOwner = useRef(null);
  // Opening a document or a settings panel never writes to storage.
  const apply = (next: Preferences) => {
    if (next.serif !== prefs.serif || next.medium !== prefs.medium || next.justify !== prefs.justify ||
      next.size !== prefs.size || next.width !== prefs.width || next.leading !== prefs.leading || next.gap !== prefs.gap) {
      beforeReflow.current?.();
    }
    update({ prefs: next, notice: savePreferences(next) });
  };
  return [prefs, apply, notice, beforeReflow, layoutOwner] as const;
}

export function readingStyle(p: Preferences): CSSProperties {
  return {
    "--sc-size": p.size === null ? undefined : p.size + "px",
    "--sc-width": p.width + "em",
    "--sc-leading": p.leading,
    "--sc-gap": p.gap + "em",
    "--sc-prose": p.serif ? "var(--sc-serif)" : "var(--sc-sans)",
    "--sc-weight": p.medium ? 500 : 400,
    "--sc-align": p.justify ? "justify" : "left",
  } as CSSProperties;
}

interface Props {
  history?: boolean;
  prefs: Preferences;
  compact: boolean;
  notice?: string;
  apply: (p: Preferences) => void;
}
export function PaperChoices({ prefs, apply }: Pick<Props, "prefs" | "apply">) {
  return <div className="sc-swatches" role="group" aria-label="Page color">
    {(Object.keys(papers) as (keyof typeof papers)[]).map(key => {
      const [name, background, color] = papers[key];
      return <button key={key} aria-pressed={prefs.theme === key} onClick={() => apply({ ...prefs, theme: key })}>
        <b aria-hidden="true" style={{ background, color }}>Aa</b>{name}
      </button>;
    })}
  </div>;
}

export function ReadingType({ prefs, compact, apply }: Props) {
  const pair = (key: "serif" | "medium" | "justify", label: string, first: string, second: string, firstValue = true) => (
    <div className={"sc-pair sc-" + key} role="group" aria-label={label}>
      {[first, second].map((name, i) => {
        const value = i === 0 ? firstValue : !firstValue;
        return <button key={name} aria-pressed={prefs[key] === value}
          onClick={() => apply({ ...prefs, [key]: value })}>{name}</button>;
      })}
    </div>
  );
  function slider(key: keyof typeof dimensions) {
    const value = prefs[key] ?? (compact ? 18 : 20);
    const { label, min, max, step, unit } = dimensions[key];
    const text = (step < 1 ? value.toFixed(2) : value) + unit;
    return <label className="sc-slide">
      <span>{label}</span>
      <input type="range" aria-label={label} aria-valuetext={text} min={min} max={max} step={step}
        value={value} style={{ "--sc-fill": (value - min) / (max - min) * 100 + "%" } as CSSProperties}
        onChange={e => apply({ ...prefs, [key]: e.currentTarget.valueAsNumber })} />
      <span className="sc-value">{text}</span>
    </label>;
  }
  return <>
    {pair("serif", "Typeface", "Plex Serif", "Plex Sans")}
    {slider("size")}
    <div className="sc-spacing">
      {slider("leading")}
      {slider("gap")}
      {slider("width")}
    </div>
    {pair("medium", "Weight", "Regular", "Medium", false)}
    {pair("justify", "Alignment", "Left aligned", "Justified", false)}
  </>;
}

export function ReadingSwitches({ prefs, apply, history }: Pick<Props, "prefs" | "apply" | "history">) {
  return <>
    <button className="sc-progress-switch" role="switch" aria-checked={prefs.progress}
      onClick={() => apply({ ...prefs, progress: !prefs.progress })}>
      Reading progress<span aria-hidden="true" />
    </button>
    <button className="sc-progress-switch" role="switch" aria-checked={prefs.margins}
      onClick={() => apply({ ...prefs, margins: !prefs.margins })}>
      Margin marks<span aria-hidden="true" />
    </button>
    {history && <button className="sc-progress-switch" role="switch" aria-checked={prefs.resume}
      onClick={() => apply({ ...prefs, resume: !prefs.resume })}>
      Remember reading position<span aria-hidden="true" />
    </button>}
  </>;
}

export function Appearance({ prefs, compact, notice, apply, history }: Props) {
  return <>
    {notice && <p className="sc-pref-notice" role="status">{notice}</p>}
    <PaperChoices prefs={prefs} apply={apply} />
    <ReadingType prefs={prefs} compact={compact} apply={apply} />
    <ReadingSwitches prefs={prefs} apply={apply} history={history} />
    <button className="sc-reset" onClick={() => apply(defaults)}>Restore reading defaults</button>
  </>;
}

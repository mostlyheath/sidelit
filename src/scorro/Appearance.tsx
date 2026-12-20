import type { CSSProperties } from "react";

export const papers = {
  paper: ["Paper", "#faf8f2", "#272824"],
  white: ["White", "#fff", "#191d21"],
  dusk: ["Dusk", "#272522", "#eae0cd"],
  deep: ["Deep", "#171a24", "#e0e3ef"],
} as const;
type Paper = keyof typeof papers;
export interface Preferences {
  theme: Paper;
  serif: boolean;
  size: number | null;
  width: number;
  leading: number;
  gap: number;
  medium: boolean;
  justify: boolean;
}
export const defaults: Preferences = {
  theme: "paper", serif: true, size: null, width: 33, leading: 1.63, gap: .89, medium: false, justify: false,
};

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
  prefs: Preferences;
  compact: boolean;
  apply: (p: Preferences) => void;
}
export function Appearance({ prefs, compact, apply }: Props) {
  const pair = (key: "serif" | "medium" | "justify", a: string, b: string) => (
    <div className="sc-pair">
      {[a, b].map((label, i) => <button key={label} aria-pressed={prefs[key] === !i}
        onClick={() => apply({ ...prefs, [key]: !i })}>{label}</button>)}
    </div>
  );
  function slider(key: "size" | "leading" | "gap" | "width", label: string, min: number, max: number, step: number, unit = "") {
    const value = prefs[key] ?? (compact ? 18 : 20);
    return <label className="sc-slide">{label}<span>{value}{unit}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
        onChange={e => apply({ ...prefs, [key]: e.currentTarget.valueAsNumber })} />
    </label>;
  }
  return <>
    <div className="sc-swatches">
      {(Object.keys(papers) as Paper[]).map(key => {
        const [name, background, color] = papers[key];
        return <button key={key} aria-pressed={prefs.theme === key} onClick={() => apply({ ...prefs, theme: key })}>
          <b aria-hidden="true" style={{ background, color }}>Aa</b>{name}
        </button>;
      })}
    </div>
    {pair("serif", "Plex Serif", "Plex Sans")}
    {slider("size", "Text size", 14, 32, 1, " px")}
    {slider("leading", "Line spacing", 1.2, 2.1, .01)}
    {slider("gap", "Paragraph spacing", .2, 1.6, .01, " em")}
    {slider("width", "Maximum width", 21, 44, 1, " em")}
    {pair("medium", "Medium", "Regular")}
    {pair("justify", "Justified", "Left aligned")}
    <button className="sc-reset" onClick={() => apply(defaults)}>Restore reading defaults</button>
  </>;
}

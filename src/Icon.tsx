const paths = {
  edit: "M4 16L16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4",
  settings: "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h5m4 0h9M7 4v4h4V4zM13 10v4h4v-4zM8 16v4h4v-4z",
  folder: "M3 6h6l2 2h10v11H3z",
  file: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6",
  sidebar: "M3 4h18v16H3z M9 4v16",
  chevron: "m9 5 7 7-7 7",
  close: "m6 6 12 12 M18 6 6 18",
  plus: "M12 5v14 M5 12h14",
  minus: "M5 12h14",
  sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.93 4.93l1.42 1.42 M17.65 17.65l1.42 1.42 M4.93 19.07l1.42-1.42 M17.65 6.35l1.42-1.42",
  moon: "M20.9 13.1A9 9 0 0 1 10.9 3.1a7 7 0 1 0 10 10Z",
  system: "M3 4h18v12H3z M8 21h8 M12 16v5",
  // A machine in the switcher, its menu, the sidebar's lists, and a tab: a computer, drawn as a laptop.
  machine: "M5 6h14v9H5z M3 18h18",
  open: "M3 7h6l2 2h9l-3 11H3z M3 7V4h7l2 2h8v3",
  server: "M3 4h18v16H3z M3 9h18 M7 6.5h.01 M10 6.5h.01 M9 12l-3 2.5 3 2.5 M15 12l3 2.5-3 2.5",
  inspect: "M8 3H3v5 M16 3h5v5 M3 16v5h5 M8 8l5 13 2-6 6-2z",
  feedback: "M4 4h16v12H9l-5 4z M8 8h8 M8 12h5",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.5 15.5 20 20",
  notes: "M4 5h2v2H4z M10 6h10 M4 11h2v2H4z M10 12h10 M4 17h2v2H4z M10 18h10",
  // GitHub alerts, drawn on the page while reading (src/github-draw.ts), and the way back from a footnote.
  note: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v5 M12 7.5h.01",
  tip: "M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z",
  important: "M4 4h16v12H9l-5 4z M12 7v4 M12 13.5h.01",
  warning: "M12 3 2 20h20z M12 9v5 M12 17h.01",
  caution: "M8 3h8l5 5v8l-5 5H8l-5-5V8z M12 7.5v5 M12 16h.01",
  back: "m9 14-5-5 5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  // Settings sections (SID-109): the Fonts tab, a letter A drawn as a stroke.
  type: "M6 19 12 5l6 14 M8.6 14.5h6.8",
  // The Updates tab: an arrow down into a tray.
  download: "M12 4v9 M8.5 9.5 12 13l3.5-3.5 M4 16.5v1.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5",
};
export type IconType = keyof typeof paths;

export default function Icon({ type }: { type: IconType }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {type === "sun" && <circle cx="12" cy="12" r="4" />}
      <path d={paths[type]} />
    </svg>
  );
}

/** The same icon as DOM, for drawing outside React, as on the page. */
export function iconElement(type: Exclude<IconType, "sun">) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [name, value] of Object.entries({ "aria-hidden": "true", width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }))
    svg.setAttribute(name, value);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[type]);
  svg.append(path);
  return svg;
}

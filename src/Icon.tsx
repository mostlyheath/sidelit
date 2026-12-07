export default function Icon({
  type,
}: {
  type:
    | "folder"
    | "file"
    | "sidebar"
    | "chevron"
    | "close"
    | "sun"
    | "moon"
    | "system"
    | "open"
    | "server"
    | "inspect"
    | "feedback"
    | "notes"
    | "search";
}) {
  const paths = {
    folder: "M3 6h6l2 2h10v11H3z",
    file: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6",
    sidebar: "M3 4h18v16H3z M9 4v16",
    chevron: "m9 5 7 7-7 7",
    close: "m6 6 12 12 M18 6 6 18",
    sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.93 4.93l1.42 1.42 M17.65 17.65l1.42 1.42 M4.93 19.07l1.42-1.42 M17.65 6.35l1.42-1.42",
    moon: "M20.9 13.1A9 9 0 0 1 10.9 3.1a7 7 0 1 0 10 10Z",
    system: "M3 4h18v12H3z M8 21h8 M12 16v5",
    open: "M3 7h6l2 2h9l-3 11H3z M3 7V4h7l2 2h8v3",
    server: "M3 4h18v16H3z M3 9h18 M7 6.5h.01 M10 6.5h.01 M9 12l-3 2.5 3 2.5 M15 12l3 2.5-3 2.5",
    inspect: "M8 3H3v5 M16 3h5v5 M3 16v5h5 M8 8l5 13 2-6 6-2z",
    feedback: "M4 4h16v12H9l-5 4z M8 8h8 M8 12h5",
    search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.5 15.5 20 20",
    notes: "M4 5h2v2H4z M10 6h10 M4 11h2v2H4z M10 12h10 M4 17h2v2H4z M10 18h10",
  };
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

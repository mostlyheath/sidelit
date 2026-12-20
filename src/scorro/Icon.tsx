const paths = {
  library: "M4 4v16M8 4v16M12 6v14M15 5l5 15",
  contents: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2 M9 4v16 M5.6 8h.7m-.7 3h.7m-.7 3h.7",
  focus: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  close: "m6 6 12 12M6 18 18 6",
  open: "M3 18V6q0-2 2-2h4l3 3h7q2 0 2 2v1M3 19l3-8h16l-3 8q-.4 1-2 1H4q-1 0-1-1",
  find: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M16 16l5 5",
  up: "m5 15 7-7 7 7",
  down: "m5 9 7 7 7-7",
  back: "M20 12H4m7-7-7 7 7 7",
  forward: "M4 12h16m-7-7 7 7-7 7",
  bookmark: "M6 21V5q0-2 2-2h8q2 0 2 2v16l-6-4Z",
};
export function Icon({ name }: {name: keyof typeof paths}) {
  return <svg aria-hidden="true" width="21" height="21" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" fill="none" viewBox="0 0 24 24"><path d={paths[name]} /></svg>;
}

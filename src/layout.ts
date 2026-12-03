// Where the composer and Notes go, and when the sidebar steps aside. Pure, so it can be checked without
// a layout engine.

export const COLUMN_FROM = 1000;
export const COLUMN_MIN = 360;
export const DOCUMENT_MIN = 420;
export const SIDEBAR_CLOSES_BELOW = 860;
// The document pane's margin on both sides, and the column's own margin at its right.
const MARGINS = 16 + 8;

/**
 * The width of the column beside the document, or nothing when the request and Notes overlay it instead:
 * the window is under 1000, or the column cannot be 360 wide and leave the document 420.
 */
export function columnWidth(windowWidth: number, sidebarWidth: number, preferred: number): number | undefined {
  if (windowWidth < COLUMN_FROM) return undefined;
  const room = windowWidth - sidebarWidth - MARGINS - DOCUMENT_MIN;
  const width = Math.min(preferred, room);
  return width >= COLUMN_MIN ? width : undefined;
}

/**
 * The sidebar as the person left it, and whether the window's narrowing closed it. The person's choice is
 * `open`; the window only sets `auto`, and gives it back when it widens, so it never reopens one the person closed.
 */
export interface SidebarState { open: boolean; auto: boolean; narrow: boolean }
export const sidebarShown = (state: SidebarState) => state.open && !state.auto;
export const initialSidebar = (windowWidth: number): SidebarState => ({ open: true, auto: windowWidth < SIDEBAR_CLOSES_BELOW, narrow: windowWidth < SIDEBAR_CLOSES_BELOW });
export function sidebarResized(state: SidebarState, windowWidth: number): SidebarState {
  const narrow = windowWidth < SIDEBAR_CLOSES_BELOW;
  if (narrow === state.narrow) return state;
  return { open: state.open, auto: narrow && state.open, narrow };
}
/** The toggle and the menu item: the person's choice, which is also what shows. */
export const sidebarToggled = (state: SidebarState): SidebarState => ({ ...state, open: !sidebarShown(state), auto: false });
/** A folder was opened: the person wants its tree, but a narrow window still keeps the sidebar shut until they ask. */
export const sidebarOpened = (state: SidebarState): SidebarState => ({ ...state, open: true });

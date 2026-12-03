import type { AgentTarget } from './api';

const segments = (path: string) => path.split('/').filter(Boolean);
/** The same project, as the Rust side decides it: equal, or one inside the other. */
export function sameProject(a: string, b: string) {
  const [x, y] = [segments(a), segments(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((part, index) => part === long[index]);
}

/**
 * What to preselect. A session the person used before for this project or page, if it is connected;
 * otherwise the single connected session for the same project. A note or request with no project root
 * gets no preselection, because a session from another project is not a guess to make for the person.
 */
export function chooseTarget(targets: AgentTarget[], remembered: string, projectRoot?: string): string {
  const connected = targets.filter(target => target.connected);
  if (connected.some(target => target.id === remembered)) return remembered;
  if (!projectRoot) return '';
  const same = connected.filter(target => sameProject(projectRoot, target.projectRoot));
  return same.length === 1 ? same[0].id : '';
}

/**
 * The destination after the list of sessions was read again. A choice the person made is never replaced by
 * another session: if theirs is gone it stays, shown as unavailable, and sending stays off until they choose.
 */
export function nextTarget(current: string, chosenByPerson: boolean, targets: AgentTarget[], remembered: string, projectRoot?: string): string {
  return chosenByPerson ? current : chooseTarget(targets, remembered, projectRoot);
}

// One place for how a Pi session is remembered and preselected, shared by the composer and Notes.
export const targetKey = (projectRoot?: string, url?: string) => 'sidelit.target:' + (projectRoot || url || 'default');
export const rememberedTarget = (key: string) => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
export const rememberTarget = (key: string, id: string) => { try { localStorage.setItem(key, id); } catch { /* the choice just is not kept */ } };

/** Why sending is off for the destination, or nothing when it can go. */
export function targetBlocked(id: string, target: AgentTarget | undefined): string | undefined {
  if (target?.connected) return undefined;
  if (target) return 'This session needs setup. Run sidelit doctor';
  return id ? 'The session you chose is no longer connected. Choose a session again' : 'Choose a connected Pi session first';
}

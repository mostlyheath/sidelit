import type { AgentTarget } from './api';

export function chooseTarget(targets: AgentTarget[], remembered: string): string {
  const connected = targets.filter(target => target.connected);
  if (connected.some(target => target.id === remembered)) return remembered;
  return connected.length === 1 ? connected[0].id : '';
}

// One place for how a Pi session is remembered and preselected, shared by the composer and Notes.
export const targetKey = (projectRoot?: string, url?: string) => 'sidelit.target:' + (projectRoot || url || 'default');
export const rememberedTarget = (key: string) => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
export const rememberTarget = (key: string, id: string) => { try { localStorage.setItem(key, id); } catch { /* the choice just is not kept */ } };

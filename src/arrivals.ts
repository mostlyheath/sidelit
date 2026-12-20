import { useCallback, useEffect, useRef, useState } from "react";
import type { OpenRequest } from "./api";
import { documents } from "./open-documents";
import { extendWalk, isWalk, type Walk } from "./walk";

// A pointer belongs to its tab. Only one walkthrough exists, including while its first stop is waiting.
export function useArrivals(active: string, pointTo: (path: string, target: { text: string }) => void, report: (e: unknown) => void) {
  const pending = useRef<Walk | undefined>(undefined);
  const [walk, showWalk] = useState<Walk>();
  const current = useRef(walk);
  const navigation = useRef(0);
  const setWalk = useCallback((next: Walk | undefined) => {
    navigation.current++;
    current.current = next;
    showWalk(next);
  }, []);
  const [notice, announce] = useState<{ path: string }>();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => announce(undefined), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const append = useCallback((request: OpenRequest) => {
    if (!request.append || !(pending.current || current.current)) return false;
    const next = extendWalk(pending.current ?? current.current, request).walk;
    if (pending.current) pending.current = next;
    else { current.current = next; showWalk(next); }
    return true;
  }, []);
  const start = useCallback((request: OpenRequest, background: boolean) => {
    const next = extendWalk(undefined, request).walk;
    pending.current = background ? next : undefined;
    setWalk(background ? undefined : next);
  }, [setWalk]);
  const defer = useCallback((request: OpenRequest) => {
    if (isWalk(request)) start(request, true);
    documents.update(request.path, { arrival: { find: isWalk(request) ? undefined : request.stops[0]?.find, source: request.source, walk: isWalk(request) } });
    announce({ path: request.path });
  }, [start]);
  const forget = useCallback((path: string) => {
    if (pending.current?.stops[0].path === path) pending.current = undefined;
    announce(old => old?.path === path ? undefined : old);
  }, []);
  const visit = useCallback((path: string) => {
    const arrival = documents.get(path)?.arrival;
    if (!arrival) return;
    const first = pending.current?.stops[0];
    const stop = first?.path === path ? first : undefined;
    if (stop) setWalk(pending.current);
    const turn = navigation.current;
    forget(path);
    documents.update(path, { arrival: undefined });
    if (stop?.source || arrival.source) documents.setMode(path, "source");
    const text = stop?.find ?? arrival.find;
    if (text) void documents.refresh(path).then(() => {
      if (turn === navigation.current) pointTo(path, { text });
    }).catch(report);
  }, [forget, pointTo, report, setWalk]);
  useEffect(() => { if (active) visit(active); }, [active, visit]);
  return { walk, setWalk, navigation, append, start, defer, visit, forget, notice };
}

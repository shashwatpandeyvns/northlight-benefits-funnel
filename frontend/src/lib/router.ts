import { useSyncExternalStore } from 'react';

const NAV_EVENT = 'funnel:navigate';

interface HistoryMark {
  idx?: number;
}

function mark(): number {
  const s = window.history.state as HistoryMark | null;
  return typeof s?.idx === 'number' ? s.idx : 0;
}

export function currentPath(): string {
  const p = window.location.pathname.replace(/\/+$/, '');
  return p === '' ? '/' : p;
}

function subscribe(cb: () => void): () => void {
  window.addEventListener('popstate', cb);
  window.addEventListener(NAV_EVENT, cb);
  return () => {
    window.removeEventListener('popstate', cb);
    window.removeEventListener(NAV_EVENT, cb);
  };
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/');
}

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const idx = mark();
  if (opts.replace) window.history.replaceState({ idx }, '', path);
  else window.history.pushState({ idx: idx + 1 }, '', path);
  window.dispatchEvent(new Event(NAV_EVENT));
}

/** Back control: real history step when the visitor came from inside the app, else a direct jump. */
export function goBack(fallback: string): void {
  if (mark() > 0) window.history.back();
  else navigate(fallback, { replace: true });
}

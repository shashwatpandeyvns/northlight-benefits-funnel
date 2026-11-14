import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

const read = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

/** Browser connectivity as reported by `navigator.onLine` (true when unknown). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

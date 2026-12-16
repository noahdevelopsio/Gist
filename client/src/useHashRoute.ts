import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** The current route from the URL hash: "#/terms" -> "/terms", "" -> "/". */
export function useHashRoute(): string {
  return useSyncExternalStore(subscribe, () => location.hash.slice(1) || '/');
}

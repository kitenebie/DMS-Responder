import { useSyncExternalStore } from 'react';
import { api } from '../components/lib/axios';

let boundary: number[][] = [];
let revision = 0;
const listeners = new Set<() => void>();
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export function useBoundary() {
  return useSyncExternalStore(subscribe, () => boundary);
}

export async function refreshBoundary() {
  const current = ++revision;
  try {
    const { data } = await api.get('/get-geonfence', { validateStatus: code => code === 200 || code === 404 });
    const points = data.IrosinBoundery ?? [];
    if (revision !== current || !Array.isArray(points) ||
      !points.every(point => Array.isArray(point) && point.length >= 2 &&
        Number.isFinite(point[0]) && Number.isFinite(point[1]))) return;
    boundary = points;
    listeners.forEach(listener => listener());
  } catch { console.warn('Unable to refresh map boundary'); }
}

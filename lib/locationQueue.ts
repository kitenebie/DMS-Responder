import type { LocationCoords } from '../components/services/locationService';
import type AsyncStorage from '@react-native-async-storage/async-storage';

type Storage = Pick<typeof AsyncStorage, 'setItem' | 'getAllKeys' | 'multiGet' | 'multiRemove'>;
type Post = (path: string, data: object) => Promise<{ data: { confirmed?: number } }>;

export function locationQueue(storage: Storage, post: Post, user: number, unit: number, synced: (ok: boolean) => void, changed?: (confirmed: boolean) => void) {
  const owner = { responder_id: user, unit_id: unit };
  const prefix = 'gps.' + user + '.' + unit + '.';
  let lastBucket = 0;
  let connected = true;
  let flushing = false;
  let active = true;

  async function flush() {
    if (!connected || flushing || !active) return;
    flushing = true;
    try {
      const keys = (await storage.getAllKeys()).filter(key => key.startsWith(prefix)).sort();
      while (keys.length && connected && active) {
        const batch = keys.splice(0, 120);
        const entries = await storage.multiGet(batch);
        if (!active || entries.some(([, value]) => !value)) return;
        const points = entries.map(([, value]) => JSON.parse(value!));
        const result = await post('/responder/location/batch', { ...owner, points });
        if (result.data?.confirmed !== batch.length) return;
        await storage.multiRemove(batch);
        if (active) changed?.(true);
      }
    } catch {
      // Keep this snapshot intact on timeout, including a lost acknowledgement.
    } finally {
      flushing = false;
    }
  }

  function capture(fix: LocationCoords) {
    const { latitude: lat, longitude: lng, accuracy, heading } = fix;
    const captured_at_ms = Math.trunc(fix.capturedAtMs ?? Date.now());
    const bucket = Math.floor(captured_at_ms / 5000);
    if (!active || !Number.isSafeInteger(captured_at_ms) || bucket <= lastBucket ||
        !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 ||
        captured_at_ms > Date.now() + 5000) return;
    lastBucket = bucket;
    const point = { lat, lng, captured_at_ms,
      accuracy_m: accuracy != null && accuracy >= 0 && accuracy <= 100000 ? accuracy : undefined,
    };
    if (connected && Date.now() - captured_at_ms < 90_000) {
      void post('/responder/location/live', { ...owner, ...point,
        speed_mps: fix.speed != null && fix.speed >= 0 && fix.speed <= 1000 ? fix.speed : undefined,
      })
        .then(() => { if (active) synced(true); })
        .catch(() => { if (active) synced(false); });
    }
    return storage.setItem(prefix + captured_at_ms, JSON.stringify({
      ...point,
      degree: heading != null && heading >= 0 && heading <= 360 ? heading : undefined,
    })).then(() => { if (active) changed?.(false); }).catch(() => console.warn('Unable to store GPS point'));
  }

  return {
    capture, flush,
    network(online: boolean) {
      const restored = !connected && online;
      connected = online;
      if (restored) void flush();
    },
    stop() { active = false; },
  };
}

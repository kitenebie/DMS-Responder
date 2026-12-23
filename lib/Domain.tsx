import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra as
  | {
      networkMode?: 'auto' | 'online' | 'offline';
      onlineApiUrl?: string;
      offlineMeshApiUrl?: string;
      offlineNominatimUrl?: string;
      offlineMartinApi?: string;
      offlineMapLibreApiUrl?: string;
      routeOsrmUrl?: string;
    }
  | undefined;

export const ONLINE_API_URL = (extra?.onlineApiUrl || 'https://cc.earms.site').replace(/\/+$/, '');
export const OFFLINE_MESH_API_URL = (extra?.offlineMeshApiUrl || 'https://earms.site').replace(/\/+$/, '');
export type NetworkMode = 'online' | 'offline-full-access' | 'offline';
const mode = extra?.networkMode || 'auto';
export let ip = mode === 'offline' ? OFFLINE_MESH_API_URL : ONLINE_API_URL;
let networkMode: NetworkMode = mode === 'offline' ? 'offline' : 'online';
const networkModeListeners = new Set<(mode: NetworkMode) => void>();

const setNetworkMode = (mode: NetworkMode) => {
  if (networkMode === mode) return;
  networkMode = mode;
  networkModeListeners.forEach((listener) => listener(mode));
};

export const getNetworkMode = () => networkMode;
export const subscribeNetworkMode = (listener: (mode: NetworkMode) => void) => {
  networkModeListeners.add(listener);
  listener(networkMode);
  return () => {
    networkModeListeners.delete(listener);
  };
};

let checked = false;
export const invalidateNetwork = () => { checked = false; };
let checkInProgress: Promise<string> | null = null;

const isReachable = async (baseUrl: string) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    return (await fetch(`${baseUrl}/api/validate/network`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })).ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
};

const offlineServicesReachable = async () => {
  const nominatimUrl = (extra?.offlineNominatimUrl || 'https://geocoding.earms.site').replace(/\/+$/, '');
  const martinUrl = (extra?.offlineMartinApi || 'https://martin.earms.site/irosin-satellite-v2').replace(/\/+$/, '');
  const mapLibreUrl = (extra?.offlineMapLibreApiUrl || 'https://map.earms.site').replace(/\/+$/, '');
  const osrmUrl = (extra?.routeOsrmUrl || 'https://osrm.earms.site').replace(/\/+$/, '');
  const urls = [
    `${nominatimUrl}/search?q=Irosin&format=json`,
    `${mapLibreUrl}/`,
    `${martinUrl}/15/27668/15218`,
    new URL('/catalog', martinUrl).toString(),
    `${osrmUrl}/route/v1/driving/124.0340,12.7027;124.0392,12.7237?overview=false`,
  ];
  return Promise.all(urls.map(async (url) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      return (await fetch(url, { signal: controller.signal })).ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  })).then((results) => results.every(Boolean));
};

export const getApiBaseUrl = () => {
  if (mode !== 'auto') return Promise.resolve(ip);
  if (checkInProgress) return checkInProgress;
  if (checked) return Promise.resolve(ip);

  checkInProgress = (async () => {
    if (await isReachable(ONLINE_API_URL)) {
      ip = ONLINE_API_URL;
      setNetworkMode('online');
    } else if (await isReachable(OFFLINE_MESH_API_URL)) {
      ip = OFFLINE_MESH_API_URL;
      setNetworkMode(await offlineServicesReachable() ? 'offline-full-access' : 'offline');
    } else {
      ip = ONLINE_API_URL;
      setNetworkMode('offline');
    }
    checked = true;
    return ip;
  })().finally(() => {
    checkInProgress = null;
  });

  return checkInProgress;
};

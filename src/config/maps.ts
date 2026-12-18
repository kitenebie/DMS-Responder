import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra as
  | {
      googleMapsApiKey?: unknown;
      googleMapId?: unknown;
      openRouteServiceApiKey?: unknown;
      onlineNominatimUrl?: unknown;
      onlineMartinApi?: unknown;
      onlineMapLibreApiUrl?: unknown;
      offlineNominatimUrl?: unknown;
      offlineMartinApi?: unknown;
      offlineMapLibreApiUrl?: unknown;
    }
  | undefined;

const stringExtra = (value: unknown) => (typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '');

// This key is intentionally injected from app.json for native Google Maps and
// the Directions REST endpoint. Restrict it to the Android package/SHA-1 and
// only the Maps SDK + Directions API in Google Cloud before production use.
export const GOOGLE_MAPS_API_KEY =
  typeof extra?.googleMapsApiKey === 'string' ? extra.googleMapsApiKey : '';

export const GOOGLE_MAP_ID = typeof extra?.googleMapId === 'string' ? extra.googleMapId : '';

export const OPEN_ROUTE_SERVICE_API_KEY =
  typeof extra?.openRouteServiceApiKey === 'string' ? extra.openRouteServiceApiKey : '';

export const ONLINE_NOMINATIM_URL = stringExtra(extra?.onlineNominatimUrl) || 'https://nominatim.openstreetmap.org';
export const ONLINE_MARTIN_API = stringExtra(extra?.onlineMartinApi);
export const ONLINE_MAPLIBRE_API_URL = stringExtra(extra?.onlineMapLibreApiUrl) || 'https://tiles.openfreemap.org';

export const OFFLINE_NOMINATIM_URL = stringExtra(extra?.offlineNominatimUrl) || 'https://geocoding.earms.site';
export const OFFLINE_MARTIN_API = stringExtra(extra?.offlineMartinApi) || 'https://martin.earms.site/irosin-satellite-v2';
export const OFFLINE_MAPLIBRE_API_URL = stringExtra(extra?.offlineMapLibreApiUrl) || 'https://map.earms.site';

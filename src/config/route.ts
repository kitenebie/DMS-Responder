import Constants from 'expo-constants';
import { getNetworkMode } from '../../lib/Domain';

const extra = Constants.expoConfig?.extra;
export const getOsrmBaseUrl = () => {
  const base = getNetworkMode() === 'online'
    ? extra?.onlineRouteOsrmUrl || 'https://router.project-osrm.org'
    : extra?.routeOsrmUrl || 'https://osrm.earms.site';
  return base.replace(/\/+$/, '') + '/route/v1';
};

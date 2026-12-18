module.exports = ({ config }) => {
  const networkMode = process.env.NETWORK_MODE || 'auto';
  if (!['online', 'offline', 'auto'].includes(networkMode)) {
    throw new Error('NETWORK_MODE must be online, offline or auto');
  }
  return {
    ...config,
    extra: {
      ...config.extra,
      networkMode,
      onlineApiUrl: process.env.ONLINE_API_URL,
      onlineRouteOsrmUrl: process.env.ONLINE_ROUTE_OSRM_URL,
      onlineNominatimUrl: process.env.ONLINE_NOMINATIM_URL,
      onlineMartinApi: process.env.ONLINE_MARTIN_API,
      onlineMapLibreApiUrl: process.env.ONLINE_MAPLIBRE_API_URL,
      offlineMeshApiUrl: process.env.OFFLINE_MESH_API_URL,
      routeOsrmUrl: process.env.ROUTE_OSRM_URL,
      offlineNominatimUrl: process.env.OFFLINE_NOMINATIM_OFFLINE_URL,
      offlineMartinApi: process.env.OFFLINE_MARTIN_API,
      offlineMapLibreApiUrl: process.env.OFFLINE_MAPLIBRE_API_URL,
    },
  };
};

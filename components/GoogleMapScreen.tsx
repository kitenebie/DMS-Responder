import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { getMarkerImage } from './MarkerSelectScreen';
import { useBoundary } from '../lib/boundary';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useMapFix } from './services/useMapFix';
import { Incident } from '../src/types';
import { GOOGLE_MAP_ID, GOOGLE_MAPS_API_KEY } from '../src/config/maps';
import { locationService, type LocationCoords } from './services/locationService';
import { useRouteStore } from './routeStore';

interface GoogleMapScreenProps {
  markerKey?: string | null;
  onMapPress?: () => void;
  onMapRelease?: () => void;
  isDarkMode: boolean;
  incident?: Incident | null;
  satellite?: boolean;
  isActive?: boolean;
  isFollowingUser?: boolean;
  onFollowingUserChange?: (following: boolean) => void;
  onStreetViewChange: (visible: boolean) => void;
  onGoogleMapUnavailable: (reason: string) => void;
}

type MapMessage = {
  type: 'ready' | 'click' | 'long-press' | 'move' | 'streetview-change' | 'map-error';
  message?: string;
  visible?: boolean;
};

function cachedFix() {
  const cache = locationService.getCacheInfo();
  return cache.permissionStatus === 'granted' && cache.age < 20000 ? cache.current : null;
}

const GOOGLE_DARK_MAP_STYLES = [
  { elementType: 'geometry', stylers: [{ color: '#12263C' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#C5D5E8' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#09182A' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#29425D' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#10243A' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#183149' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#104238' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#AFC4DE' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#304761' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#496485' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3C648B' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#E2ECF8' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#1C344D' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0B426C' }] },
];

const normalizeCoordinates = (coords?: { lat: number; lng: number } | null) => {
  if (!coords) return null;
  if (Math.abs(coords.lat) <= 90 && Math.abs(coords.lng) <= 180) return coords;
  if (Math.abs(coords.lng) <= 90 && Math.abs(coords.lat) <= 180) {
    return { lat: coords.lng, lng: coords.lat };
  }
  return null;
};

const createGoogleMapHtml = (apiKey: string, mapId: string, isDarkMode: boolean, satellite: boolean, center: LocationCoords) => `<!doctype html>
<html><head><meta name="viewport" content="initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>html,body,#map{height:100%;width:100%;margin:0;padding:0;background:${isDarkMode ? '#071426' : '#e5e7eb'}}
${isDarkMode ? '.gm-style-mtc, .gm-bundled-control .gmnoprint, .gm-svpc, .gm-control-active.gm-compass, .gm-style .gm-bundled-control-on-bottom > div > button { filter:invert(90%) hue-rotate(180deg); }' : ''}
</style></head>
<body><div id="map"></div><script>
  let vehicle, heading = 0, following = false, showArrow = false;
  let map, responderMarker, arrowMarker, glowMarker, destinationMarker, routePolyline, boundaryLine, streetView;
  const send = (type, extra = {}) => window.ReactNativeWebView?.postMessage(JSON.stringify({ type, ...extra }));
  const asLatLng = (point) => ({ lat: point.latitude, lng: point.longitude });
  window.gm_authFailure = () => send('map-error', { message: 'Google Maps authentication failed.' });
  const hideGoogleMapWhenOffline = () => !navigator.onLine && send('map-error', { message: 'No internet connection. MapLibre is now active.' });
  window.addEventListener('offline', hideGoogleMapWhenOffline);
  hideGoogleMapWhenOffline();
  window.updateResponderMap = (payload) => {
    if (!map || !payload) return;
    if (typeof payload.satellite === 'boolean') {
      map.setMapTypeId(payload.satellite ? 'hybrid' : 'roadmap');
    }
    if (payload.boundary) {
      if (!boundaryLine) boundaryLine = new google.maps.Polyline({ map, strokeColor: '#0D9488', strokeWeight: 2 });
      boundaryLine.setPath(payload.boundary.map(([lng, lat]) => ({ lat, lng })));
    }
    if ('markerImage' in payload) {
      showArrow = !payload.markerImage;
      if (vehicle) vehicle.setMap(null);
      vehicle = null;
      if (payload.markerImage) {
        const img = document.createElement('img');
        img.src = payload.markerImage;
        img.style.cssText = 'position:absolute;width:56px;height:56px;pointer-events:none;';
        vehicle = new google.maps.OverlayView();
        vehicle.onAdd = () => vehicle.getPanes().overlayMouseTarget.appendChild(img);
        vehicle.onRemove = () => img.remove();
        vehicle.draw = () => {
          if (!responderMarker) return;
          const point = vehicle.getProjection().fromLatLngToDivPixel(responderMarker.getPosition());
          if (point) img.style.transform = 'translate(' + (point.x-28) + 'px,' + (point.y-28) + 'px) rotate(' + (heading - (map.getHeading() || 0)) + 'deg)';
        };
        vehicle.setMap(map);
      }
      responderMarker?.setVisible(!vehicle);
      arrowMarker?.setVisible(!vehicle);
    }
    if (payload.userLocation) {
      const position = asLatLng(payload.userLocation);
      const rotation = payload.userLocation.heading;
      if (!responderMarker) {
        const circle = (scale, fillColor, fillOpacity, strokeWeight) => ({
          path: google.maps.SymbolPath.CIRCLE, scale, fillColor, fillOpacity, strokeColor: '#fff', strokeWeight
        });
        glowMarker = new google.maps.Marker({ position, map, clickable: false, zIndex: 998, icon: circle(25, '#168CFF', 0.24, 0) });
        responderMarker = new google.maps.Marker({ position, map, title: 'Your location', visible: showArrow, zIndex: 999, icon: circle(16, '#0765EF', 1, 2) });
        arrowMarker = new google.maps.Marker({ position, map, clickable: false, visible: showArrow, zIndex: 1000, icon: {
          path: 'M0 -11 L9 9 L0 5 L-9 9 Z', fillColor: '#fff', fillOpacity: 1, strokeWeight: 0
        } });
      } else {
        responderMarker.setPosition(position);
        glowMarker.setPosition(position);
        arrowMarker.setPosition(position);
      }
      if (Number.isFinite(rotation) && rotation >= 0) heading = rotation;
      if (vehicle) {
        if (vehicle.getProjection()) vehicle.draw();
      } else arrowMarker.setIcon({ ...arrowMarker.getIcon(), rotation: heading });
      following = payload.followUser;
      if (following) map.setCenter(position);
    }
    if (payload.destination) {
      const position = { lat: payload.destination.lat, lng: payload.destination.lng };
      if (!destinationMarker) destinationMarker = new google.maps.Marker({ position, map, title: payload.destinationTitle || 'Incident destination', zIndex: 1001, icon: {
        path: 'M0 0 C-4 -7 -16 -17 -16 -24 A16 16 0 1 1 16 -24 C16 -17 4 -7 0 0 Z M-6 -24 A6 6 0 1 0 6 -24 A6 6 0 1 0 -6 -24 Z',
        fillColor: '#E91E38', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2
      } });
      else { destinationMarker.setPosition(position); destinationMarker.setTitle(payload.destinationTitle); }
    } else if ('destination' in payload && destinationMarker) { destinationMarker.setMap(null); destinationMarker = null; }
    if (Array.isArray(payload.routeCoordinates) && payload.routeCoordinates.length > 1) {
      const path = payload.routeCoordinates.map(([lng, lat]) => ({ lat, lng }));
      if (!routePolyline) routePolyline = new google.maps.Polyline({ map, path, strokeColor: '${isDarkMode ? '#00D9FF' : '#075AFF'}', strokeWeight: 7, strokeOpacity: 0.92, zIndex: 1 });
      else routePolyline.setPath(path);
    } else if ('routeCoordinates' in payload && routePolyline) { routePolyline.setMap(null); routePolyline = null; }
  };
  window.initGoogleMap = () => {
    // The Google renderer intentionally uses the Maps JavaScript API directly.
    map = new google.maps.Map(document.getElementById('map'), {
      center: { lat: ${center.latitude}, lng: ${center.longitude} }, zoom: 16,
      ${isDarkMode ? `styles: ${JSON.stringify(GOOGLE_DARK_MAP_STYLES)},` : mapId ? `mapId: ${JSON.stringify(mapId)},` : ''}
      mapTypeId: google.maps.MapTypeId.${satellite ? 'HYBRID' : 'ROADMAP'},
      mapTypeControl: true, mapTypeControlOptions: { position: google.maps.ControlPosition.LEFT_TOP, mapTypeIds: ['roadmap', 'satellite', 'hybrid', 'terrain'] },
      zoomControl: true, zoomControlOptions: { position: google.maps.ControlPosition.LEFT_CENTER },
      rotateControl: true, rotateControlOptions: { position: google.maps.ControlPosition.LEFT_CENTER },
      scaleControl: true, streetViewControl: true,
      streetViewControlOptions: { position: google.maps.ControlPosition.LEFT_CENTER },
      fullscreenControl: false, cameraControl: false, gestureHandling: 'greedy',
    });
    streetView = map.getStreetView();
    streetView.addListener('visible_changed', () => send('streetview-change', { visible: streetView.getVisible() }));
    streetView.setOptions({ enableCloseButton: true, fullscreenControl: false });
    map.addListener('click', () => send('click'));
    map.addListener('rightclick', () => send('long-press'));
    map.addListener('dragstart', () => { following = false; send('move'); });
    window.addEventListener('resize', () => {
      if (following && responderMarker) map.setCenter(responderMarker.getPosition());
    });
    send('ready');
  };
</script><script async defer src="https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&callback=initGoogleMap" onerror="send('map-error',{message:'Google Maps JavaScript API could not load.'})"></script></body></html>`;

const GoogleMapScreen = memo(function GoogleMapScreen({
  markerKey,
  onMapPress,
  onMapRelease,
  isDarkMode,
  incident,
  satellite = false,
  isActive = true,
  isFollowingUser: isFollowingUserProp,
  onFollowingUserChange,
  onGoogleMapUnavailable,
  onStreetViewChange,
}: GoogleMapScreenProps) {
  const webViewRef = useRef<WebView>(null);
  const fallbackSentRef = useRef(false);
  const mapReadyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestedDirectionKeyRef = useRef<string | null>(null);
  const [userLocation, setUserLocation] = useState<LocationCoords | null>(cachedFix);
  const [hasLocationPermission, setHasLocationPermission] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [isMapReady, setIsMapReady] = useState(false);
  const [isFollowingUserLocal, setIsFollowingUserLocal] = useState(true);
  useEffect(() => () => onStreetViewChange(false), [onStreetViewChange]);
  const routeGeometry = useRouteStore((state) => state.routeGeometry);
  const routeProfile = useRouteStore((state) => state.routeProfile);
  const fetchRoute = useRouteStore((state) => state.fetchRoute);
  const isFollowingUser = isFollowingUserProp ?? isFollowingUserLocal;
  const setIsFollowingUser = onFollowingUserChange ?? setIsFollowingUserLocal;

  const boundary = useBoundary();
  const destination = useMemo(
    () => normalizeCoordinates(incident?.coordinates),
    [incident?.coordinates]
  );
  // Seed a new themed document once. Subsequent fixes and tile changes go through updateMap.
  const canOpenMap = !!userLocation || !!permissionMessage;
  const mapSource = useMemo(() => {
    if (!canOpenMap) return null;
    const center = userLocation ?? locationService.getDefaultLocation();
    return {
      html: createGoogleMapHtml(GOOGLE_MAPS_API_KEY, GOOGLE_MAP_ID, isDarkMode, satellite, center),
      baseUrl: 'https://localhost',
    };
  }, [isDarkMode, canOpenMap]);

  const switchToMapLibre = useCallback(
    (reason: string) => {
      if (fallbackSentRef.current) return;
      fallbackSentRef.current = true;
      onGoogleMapUnavailable(reason);
    },
    [onGoogleMapUnavailable]
  );

  useEffect(() => {
    if (!GOOGLE_MAPS_API_KEY)
      switchToMapLibre('Google Maps is not configured. MapLibre is now active.');
  }, [switchToMapLibre]);

  const updatePosition = useCallback((fix: LocationCoords) => {
    setUserLocation(previous => previous && (previous.capturedAtMs ?? 0) >= (fix.capturedAtMs ?? 0)
      ? previous : fix);
  }, []);

  useEffect(() => {
    let mounted = true;
    const start = async () => {
      const granted = await locationService.requestPermission();
      if (!mounted) return;
      setHasLocationPermission(granted);
      setPermissionMessage(
        granted ? null : 'Location permission is required to show your position.'
      );
      if (!granted) {
        setUserLocation(null);
        return;
      }
      const location = await locationService.getCurrentLocation(true);
      if (mounted && location !== locationService.getDefaultLocation()) updatePosition(location);
    };
    void start().catch(() => {
      if (mounted) setPermissionMessage('Waiting for a GPS fix.');
    });
    return () => { mounted = false; };
  }, [isActive, updatePosition]);

  useMapFix(isActive && hasLocationPermission, updatePosition);

  useEffect(() => {
    if (!isActive || isMapReady || !canOpenMap) return;
    mapReadyTimerRef.current = setTimeout(
      () => switchToMapLibre('Google Maps did not finish loading. MapLibre is now active.'),
      20_000
    );
    return () => {
      if (mapReadyTimerRef.current) clearTimeout(mapReadyTimerRef.current);
    };
  }, [isActive, isMapReady, canOpenMap, switchToMapLibre]);

  useEffect(() => {
    if (!userLocation || !destination || !incident?.id) return;
    const directionKey = `${incident.id}:${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}:${routeProfile}`;
    if (requestedDirectionKeyRef.current === directionKey) return;
    requestedDirectionKeyRef.current = directionKey;
    void fetchRoute({
      reportId: String(incident.id),
      userLat: userLocation.latitude,
      userLng: userLocation.longitude,
      destLat: destination.lat,
      destLng: destination.lng,
    });
  }, [destination, fetchRoute, incident?.id, routeProfile, userLocation]);

  const updateMap = useCallback((payload: object) => {
    webViewRef.current?.injectJavaScript(
      `window.updateResponderMap(${JSON.stringify(payload)}); true;`
    );
  }, []);

  useEffect(() => {
    if (!isMapReady) return;
    const image = getMarkerImage(markerKey);
    if (image == null) {
      updateMap({ markerImage: null });
      return;
    }
    let active = true;
    const asset = Asset.fromModule(image);
    // Android release builds can resolve a drawable name instead of a file URI.
    const source = asset.uri.includes(':') ? asset : new Asset({ name: asset.name, type: 'png', uri: asset.uri });
    source.downloadAsync().then(async ({ localUri }) => {
      if (!localUri) throw new Error('Missing marker');
      const base64 = await new File(localUri).base64();
      if (active) updateMap({ markerImage: 'data:image/png;base64,' + base64 });
    }).catch(() => {
      if (active) switchToMapLibre('Unable to load your unit marker. MapLibre is now active.');
    });
    return () => { active = false; };
  }, [isMapReady, markerKey, switchToMapLibre, updateMap]);

  useEffect(() => {
    if (isMapReady) updateMap({ satellite });
  }, [isMapReady, satellite, updateMap]);

  useEffect(() => {
    if (isMapReady && userLocation) updateMap({ userLocation, followUser: isFollowingUser });
  }, [isMapReady, userLocation, isFollowingUser, updateMap]);

  useEffect(() => {
    if (isMapReady && boundary) updateMap({ boundary });
  }, [isMapReady, boundary, updateMap]);

  useEffect(() => {
    if (!isMapReady) return;
    updateMap({
      destination: destination ?? null,
      destinationTitle: incident?.location ?? incident?.type ?? 'Incident destination',
      routeCoordinates: routeGeometry?.coordinates ?? [],
    });
  }, [isMapReady, destination, incident?.location, incident?.type, routeGeometry, updateMap]);

  const onMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const message = JSON.parse(event.nativeEvent.data) as MapMessage;
        if (message.type === 'ready') setIsMapReady(true);
        else if (message.type === 'click') onMapPress?.();
        else if (message.type === 'long-press') onMapRelease?.();
        else if (message.type === 'move') setIsFollowingUser(false);
        else if (message.type === 'streetview-change')
          onStreetViewChange(message.visible === true);
        else if (message.type === 'map-error')
          switchToMapLibre(
            message.message ?? 'Google Maps failed to load. MapLibre is now active.'
          );
      } catch {
        /* Ignore messages from pages outside the controlled map document. */
      }
    },
    [onMapPress, onMapRelease, switchToMapLibre, onStreetViewChange, setIsFollowingUser]
  );

  if (!mapSource) return <ActivityIndicator style={styles.loading} size="large" color={isDarkMode ? '#38D9FF' : '#0755DD'} />;

  return (
    <>
      <WebView
        key={isDarkMode ? 'google-map-dark' : 'google-map-light'}
        ref={webViewRef}
        originWhitelist={['*']}
        source={mapSource}
        nestedScrollEnabled
        javaScriptEnabled
        domStorageEnabled
        onMessage={onMessage}
        onLoadStart={() => { setIsMapReady(false); onStreetViewChange(false); }}
        onError={() => switchToMapLibre('Google Maps page failed to load. MapLibre is now active.')}
        renderLoading={() => (
          <ActivityIndicator style={styles.loading} size="large" color="#2563EB" />
        )}
        startInLoadingState
        style={StyleSheet.absoluteFill}
      />
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        {permissionMessage && (
          <View style={styles.permissionError}>
            <Text style={styles.permissionErrorText}>{permissionMessage}</Text>
          </View>
        )}
      </View>
    </>
  );
});

const styles = StyleSheet.create({
  loading: { ...StyleSheet.absoluteFillObject },
  permissionError: {
    position: 'absolute',
    top: 16,
    left: 16,
    right: 16,
    backgroundColor: '#B91C1C',
    padding: 10,
    borderRadius: 10,
  },
  permissionErrorText: { color: '#fff', fontWeight: '700', textAlign: 'center' },

});

export default GoogleMapScreen;

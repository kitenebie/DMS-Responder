import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Dimensions,
  StyleProp,
  ViewStyle,
  NativeModules,
  Platform,
  TouchableOpacity,
  UIManager,
} from 'react-native';
import { Incident as IncidentType } from '@/types';
import MapScreen from './MapScreen';
import { Icon } from './Icon';
import GoogleMapScreen from './GoogleMapScreen';
import { getNetworkMode, subscribeNetworkMode } from '../lib/Domain';

export type MapProvider = 'google' | 'maplibre';

interface MapProps {
  isDarkMode: boolean;
  isFullscreen: boolean;
  incident: IncidentType | null;
  onToggleFullscreen: () => void;
  onRestoreSize: () => void;
  onOptions?: () => void;
  onMapPress?: () => void;
  onMapRelease?: () => void;
  showFullscreenToggle?: boolean;
  mapHeight?: number;
  containerStyle?: StyleProp<ViewStyle>;
  isMovingBearingEnabled?: boolean;
  onMovingBearingChange?: (enabled: boolean) => void;
  isFollowingUser?: boolean;
  onFollowingUserChange?: (following: boolean) => void;
  isActive?: boolean;
  markerKey?: string | null;
  satellite?: boolean;
  mapProvider?: MapProvider;
  onMapProviderChange?: (provider: MapProvider) => void;
}

const MAPLIBRE_NATIVE_MODULE_NAME = 'MLRNModule';
const MAPLIBRE_VIEW_MANAGER_NAME = 'MLRNMapView';
const MAPLIBRE_ANDROID_TEXTURE_VIEW_MANAGER_NAME = 'MLRNAndroidTextureMapView';

const hasViewManager = (name: string) => {
  try {
    if (typeof UIManager.getViewManagerConfig !== 'function') {
      return true;
    }

    return Boolean(UIManager.getViewManagerConfig(name));
  } catch {
    return false;
  }
};

const isMapLibreAvailable = () => {
  const nativeModules = NativeModules as Record<string, unknown>;
  if (!nativeModules[MAPLIBRE_NATIVE_MODULE_NAME]) {
    return false;
  }

  if (Platform.OS !== 'android') {
    return hasViewManager(MAPLIBRE_VIEW_MANAGER_NAME);
  }

  return (
    hasViewManager(MAPLIBRE_ANDROID_TEXTURE_VIEW_MANAGER_NAME) ||
    hasViewManager(MAPLIBRE_VIEW_MANAGER_NAME)
  );
};

// Google is rendered by the Maps JavaScript API inside react-native-webview,
// so it does not rely on a separately registered native map view manager.
const isGoogleMapsAvailable = () => Platform.OS !== 'web';

export const Map: React.FC<MapProps> = ({
  isDarkMode,
  isFullscreen,
  incident,
  onToggleFullscreen,
  onOptions,
  onMapPress,
  onMapRelease,
  showFullscreenToggle,
  mapHeight,
  containerStyle,
  isMovingBearingEnabled: isMovingBearingEnabledProp,
  onMovingBearingChange,
  isFollowingUser: followingProp,
  onFollowingUserChange: onFollowingChange,
  isActive = true,
  markerKey,
  satellite,
  mapProvider: mapProviderProp,
  onMapProviderChange,
}) => {
  const [isMovingBearingEnabledLocal, setIsMovingBearingEnabledLocal] = useState(false);
  const [streetView, setStreetView] = useState(false);
  const [localFollowing, setLocalFollowing] = useState(true);
  const isFollowingUser = followingProp ?? localFollowing;
  const onFollowingUserChange = onFollowingChange ?? setLocalFollowing;
  const [mapProviderLocal, setMapProviderLocal] = useState<MapProvider>('google');
  const [fallbackMessage, setFallbackMessage] = useState<string | null>(null);
  const [useOfflineMap, setUseOfflineMap] = useState(getNetworkMode() !== 'online');
  const isMovingBearingEnabled = isMovingBearingEnabledProp ?? isMovingBearingEnabledLocal;
  const setIsMovingBearingEnabled = onMovingBearingChange ?? setIsMovingBearingEnabledLocal;
  const mapProvider = mapProviderProp ?? mapProviderLocal;

  useEffect(() => subscribeNetworkMode((mode) => setUseOfflineMap(mode !== 'online')), []);

  const handleGoogleUnavailable = useCallback((reason: string) => {
    setMapProviderLocal('maplibre');
    onMapProviderChange?.('maplibre');
    setFallbackMessage(reason);
    setUseOfflineMap(getNetworkMode() !== 'online');
  }, [onMapProviderChange]);

  const controlColor = isDarkMode ? '#FFFFFF' : '#10233D';
  const controlBackground = isDarkMode ? '#11243D' : '#FFFFFF';
  const resolvedMapHeight = mapHeight ?? (isFullscreen ? Dimensions.get('window').height : 600);
  const canRenderNativeMap = isMapLibreAvailable();
  const canRenderGoogleMap = !useOfflineMap && isGoogleMapsAvailable();
  const activeProvider = mapProvider === 'google' && canRenderGoogleMap ? 'google' : 'maplibre';

  useEffect(() => {
    if (mapProvider === 'google') setFallbackMessage(null);
  }, [mapProvider]);

  return (
    <View style={[styles.mapLayout, containerStyle]}>
      <View
        style={[
          styles.mapContainer,
          {
            backgroundColor: isDarkMode ? '#1a1a2e' : '#E0E7FF',
            height: resolvedMapHeight,
            borderRadius: isFullscreen ? 0 : 12,
          },
        ]}>
        {activeProvider === 'google' ? (
          <View style={[styles.mapScreenWrapper, { opacity: 1 }]}>
            <GoogleMapScreen
              markerKey={markerKey}
              satellite={satellite}
              onMapPress={onMapPress}
              onMapRelease={onMapRelease}
              isDarkMode={isDarkMode}
              incident={incident}
              isActive={isActive}
              isFollowingUser={isFollowingUser}
              onFollowingUserChange={onFollowingUserChange}
              onStreetViewChange={setStreetView}
              onGoogleMapUnavailable={handleGoogleUnavailable}
            />
          </View>
        ) : canRenderNativeMap ? (
          <View style={[styles.mapScreenWrapper, { opacity: 1 }]}>
            <MapScreen
              onMapPress={onMapPress}
              onMapRelease={onMapRelease}
              isDarkMode={isDarkMode}
              incident={incident}
              isFullscreen={isFullscreen}
              isMovingBearingEnabled={isMovingBearingEnabled}
              onMovingBearingChange={setIsMovingBearingEnabled}
              isFollowingUser={isFollowingUser}
              onFollowingUserChange={onFollowingUserChange}
              isActive={isActive}
              markerKey={markerKey}
              useOfflineMap={useOfflineMap}
            />
          </View>
        ) : (
          <View
            style={[
              styles.mapFallback,
              {
                backgroundColor: isDarkMode
                  ? 'rgba(15, 23, 42, 0.88)'
                  : 'rgba(255, 255, 255, 0.94)',
                borderColor: isDarkMode ? '#1E3A8A' : '#BFDBFE',
              },
            ]}>
            <Text style={[styles.mapFallbackTitle, { color: isDarkMode ? '#F8FAFC' : '#0F172A' }]}>
              Map unavailable in this build
            </Text>
            <Text style={[styles.mapFallbackBody, { color: isDarkMode ? '#CBD5E1' : '#334155' }]}>
              Rebuild and reinstall the responder development app so the MapLibre native view is
              registered before loading this project.
            </Text>
          </View>
        )}

        {!(activeProvider === 'google' && streetView) && (
        <View pointerEvents="box-none" style={styles.mapControls}>
          {onOptions && (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Map options" onPress={onOptions}
              style={[styles.mapControl, { backgroundColor: controlBackground }]}>
              <Icon name="layers" size={20} color={controlColor} />
            </TouchableOpacity>
          )}
          {showFullscreenToggle !== false && (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={isFullscreen ? 'Exit full screen' : 'Full screen'}
              onPress={onToggleFullscreen} style={[styles.mapControl, { backgroundColor: controlBackground }]}>
              <Icon name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'} size={20} color={controlColor} />
            </TouchableOpacity>
          )}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Follow location" accessibilityState={{ selected: isFollowingUser }}
            onPress={() => {
              if (isFollowingUser && isMovingBearingEnabled) setIsMovingBearingEnabled(false);
              onFollowingUserChange(!isFollowingUser);
            }}
            style={[styles.mapControl, { backgroundColor: isFollowingUser ? isDarkMode ? '#E85C00' : '#0755DD' : controlBackground }]}>
            <Icon name="my-location" size={20} color={isFollowingUser ? '#FFFFFF' : controlColor} />
          </TouchableOpacity>
        </View>
        )}
        {fallbackMessage && (
          <View style={styles.fallbackNotice} pointerEvents="none">
            <Text style={styles.fallbackNoticeText}>{fallbackMessage}</Text>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  mapControls: { position: 'absolute', right: 16, bottom: 30, zIndex: 30, gap: 10 },
  mapControl: {
    width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 14, elevation: 4,
  },
  mapLayout: {
    width: '100%',
  },
  mapContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 12,
  },
  mapGrid: {
    position: 'absolute',
    inset: 0,
    backgroundColor: 'transparent',
  },
  mapRoads: {
    position: 'absolute',
    inset: 0,
  },
  roadHorizontal: {
    position: 'absolute',
    width: '100%',
    height: 8,
    top: '50%',
    transform: [{ translateY: -4 }],
  },
  roadVertical: {
    position: 'absolute',
    width: 8,
    height: '100%',
    left: '50%',
    transform: [{ translateX: -4 }],
  },
  roadDiagonal1: {
    position: 'absolute',
    width: 4,
    height: '150%',
    top: '-25%',
    left: '50%',
    transform: [{ rotate: '45deg' }, { translateX: -2 }],
  },
  roadDiagonal2: {
    position: 'absolute',
    width: 4,
    height: '150%',
    top: '-25%',
    left: '50%',
    transform: [{ rotate: '-45deg' }, { translateX: -2 }],
  },
  incidentMarkerContainer: {
    position: 'absolute',
    top: '55%',
    left: '48%',
    alignItems: 'center',
  },
  markerPulse: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 30,
    transform: [{ translateX: -30 }, { translateY: -30 }],
  },
  markerIcon: {
    zIndex: 10,
  },
  locationLabel: {
    position: 'absolute',
    bottom: -40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  locationText: {
    fontSize: 12,
    fontWeight: '500',
  },
  noIncidentContainer: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noIncidentText: {
    fontSize: 16,
  },
  mapScreenWrapper: {
    position: 'absolute',
    inset: 0,
  },
  fallbackNotice: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: 12,
    zIndex: 31,
    backgroundColor: 'rgba(146, 64, 14, 0.94)',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  fallbackNoticeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
  },
  mapFallback: {
    position: 'absolute',
    inset: 16,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    gap: 10,
  },
  mapFallbackTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  mapFallbackBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
});

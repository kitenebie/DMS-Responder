// services/locationService.ts
import axios, { AxiosInstance } from 'axios';
import * as Location from 'expo-location';
import { PermissionsAndroid, Platform } from 'react-native';

export interface LocationCoords {
  latitude: number;
  longitude: number;
  heading?: number;
  accuracy?: number;
  capturedAtMs?: number;
  speed?: number;
}

interface LocationState {
  current: LocationCoords;
  lastUpdated: number;
  accuracy?: number;
  permissionStatus: Location.LocationPermissionResponse | null;
}

// Default location - Irosin, Sorsogon, Philippines
const DEFAULT_LOCATION: LocationCoords = {
  latitude: 12.706220102613308,
  longitude: 124.02982096568188,
};

const LOCATION_CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
const HIGH_ACCURACY_TIMEOUT = 15000; // 15 seconds
const LOW_ACCURACY_TIMEOUT = 10000; // 10 seconds

class LocationService {
  private static instance: LocationService;
  private locationState: LocationState = {
    current: DEFAULT_LOCATION,
    lastUpdated: 0,
    permissionStatus: null,
  };
  private watchSubscription: Promise<Location.LocationSubscription> | null = null;
  private listeners = new Set<(location: LocationCoords) => void>();

  private locationApi: AxiosInstance | null = null;

  static getInstance(): LocationService {
    if (!LocationService.instance) {
      LocationService.instance = new LocationService();
    }
    return LocationService.instance;
  }

  private isLocationCacheValid(): boolean {
    const now = Date.now();
    return now - this.locationState.lastUpdated < LOCATION_CACHE_DURATION;
  }

  private isValidCoordinate(lat: number, lng: number): boolean {
    return (
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !isNaN(lat) &&
      !isNaN(lng)
    );
  }

  async requestPermission(askAgain = true): Promise<boolean> {
    try {
      if (Platform.OS === 'android') {
        const fine = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
        );
        const coarse = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION
        );
        let androidGranted = fine || coarse;

        if (!androidGranted && askAgain) {
          const result = await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
          ]);
          androidGranted =
            result[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
              PermissionsAndroid.RESULTS.GRANTED ||
            result[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] ===
              PermissionsAndroid.RESULTS.GRANTED;
        }

        this.locationState.permissionStatus = {
          status: androidGranted
            ? Location.PermissionStatus.GRANTED
            : Location.PermissionStatus.DENIED,
          canAskAgain: askAgain,
        } as Location.LocationPermissionResponse;

        if (!androidGranted) {
          console.log('Location permission denied on Android');
        }

        return androidGranted;
      }

      // iOS / other platforms use Expo permission flow
      const currentStatus = await Location.getForegroundPermissionsAsync();

      if (currentStatus.status === Location.PermissionStatus.GRANTED) {
        this.locationState.permissionStatus = currentStatus;
        return true;
      }

      if (!askAgain && currentStatus.status === Location.PermissionStatus.DENIED) {
        console.log('Location permission previously denied, not asking again');
        return false;
      }

      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      this.locationState.permissionStatus = {
        status,
        canAskAgain,
      } as Location.LocationPermissionResponse;

      const granted = status === Location.PermissionStatus.GRANTED;
      if (!granted) {
        console.log(`Location permission ${status}. Can ask again: ${canAskAgain}`);
      }

      return granted;
    } catch (error) {
      console.log('Error requesting location permission:', error);
      return false;
    }
  }

  async getCurrentLocation(forceRefresh = false): Promise<LocationCoords> {
    // Return cached location if valid and not forcing refresh
    if (!forceRefresh && this.isLocationCacheValid()) {
      console.log('Returning cached location');
      return this.locationState.current;
    }

    // Check/request permission
    const hasPermission = await this.requestPermission();
    if (!hasPermission) {
      console.log('No location permission, returning default location');
      return DEFAULT_LOCATION;
    }

    try {
      // Try high accuracy first
      const location = await this.attemptLocationFetch({
        accuracy: Location.Accuracy.Balanced,
      });

      if (location) {
        return location;
      }

      // Fallback to lower accuracy
      console.log('High accuracy failed, trying lower accuracy');
      const fallbackLocation = await this.attemptLocationFetch({
        accuracy: Location.Accuracy.Low,
      });

      return fallbackLocation || DEFAULT_LOCATION;
    } catch (error) {
      console.log('All location attempts failed:', error);
      return DEFAULT_LOCATION;
    }
  }

  private async attemptLocationFetch(
    options: Location.LocationOptions
  ): Promise<LocationCoords | null> {
    try {
      console.log(`Attempting location fetch with accuracy: ${options.accuracy}`);

      const locationResult = await Location.getCurrentPositionAsync(options);

      const { latitude, longitude, accuracy, heading } = locationResult.coords;

      console.log(`[Location] Raw heading value: ${heading}, type: ${typeof heading}`);

      // Validate coordinates
      if (!this.isValidCoordinate(latitude, longitude)) {
        throw new Error(`Invalid coordinates: ${latitude}, ${longitude}`);
      }

      // Normalize heading to 0-360 range
      let normalizedHeading: number | undefined = undefined;
      if (heading !== null && heading !== undefined && !isNaN(heading)) {
        normalizedHeading = ((heading % 360) + 360) % 360;
        console.log(`[Location] Normalized heading: ${normalizedHeading}`);
      }

      return this.updateMapFix({
        latitude, longitude, heading: normalizedHeading, capturedAtMs: locationResult.timestamp,
        accuracy: accuracy ?? undefined, speed: locationResult.coords.speed ?? undefined,
      });
    } catch (error) {
      console.log(`Location fetch failed with accuracy ${options.accuracy}:`, error);
      return null;
    }
  }

  // Same display radius as DMS UnitGps. Uploaders still receive each original fix.
  private anchorAccuracy = 0;

  private updateMapFix(point: LocationCoords) {
    const previous = this.locationState.current;
    const ms = point.capturedAtMs;
    if (!ms || ms > Date.now() + 5000 || ms < Date.now() - 15000 ||
        ms <= (previous.capturedAtMs ?? 0)) return previous;
    const accuracy = point.accuracy && point.accuracy > 0 ? point.accuracy : 12;
    const radius = (point.speed ?? 0) >= 1 ? 2 : Math.max(3, Math.min(50, Math.max(accuracy, this.anchorAccuracy)));
    if (previous.capturedAtMs && ms - previous.capturedAtMs <= 15000 &&
        this.calculateDistance(previous, point) <= radius) {
      point = { ...point, latitude: previous.latitude, longitude: previous.longitude, heading: previous.heading };
    } else {
      this.anchorAccuracy = accuracy;
    }
    this.locationState = { ...this.locationState, current: point, lastUpdated: ms, accuracy: point.accuracy };
    return point;
  }

  // Watch position with callback
  async watchPosition(
    callback: (location: LocationCoords) => void,
    errorCallback?: (error: Error) => void
  ): Promise<{ remove: () => void } | null> {
    const hasPermission = await this.requestPermission();
    if (!hasPermission) {
      const error = new Error('Location permission not granted');
      errorCallback?.(error);
      return null;
    }

    // Tracking and the visible map share one Expo watch, including during fullscreen transitions.
    const listener = (point: LocationCoords) => callback(point);
    this.listeners.add(listener);
    const watch = this.watchSubscription ??= this.startWatch();
    try {
      await watch;
      return {
        remove: () => {
          if (this.listeners.delete(listener) && !this.listeners.size) void this.stopWatching();
        },
      };
    } catch (error) {
      this.listeners.delete(listener);
      if (this.watchSubscription === watch) this.watchSubscription = null;
      errorCallback?.(new Error(`Failed to watch position: ${error}`));
      return null;
    }
  }

  private async startWatch() {
    // Expo's balanced request can fail on offline Android devices with GPS only.
    const providers = Platform.OS === 'android'
      ? await Location.getProviderStatusAsync().catch(() => null)
      : null;
    const gpsOnly = providers?.gpsAvailable === true && providers.networkAvailable === false;
    return Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        mayShowUserSettingsDialog: !gpsOnly,
        timeInterval: 5000,
        distanceInterval: 0, // Stationary fixes keep the unit online.
      },
      (location) => {
        const { latitude, longitude, accuracy, heading } = location.coords;

        // Validate coordinates
        if (!this.isValidCoordinate(latitude, longitude)) {
          console.log('Invalid coordinates received from watch:', latitude, longitude);
          return;
        }

        const point = {
          latitude,
          longitude,
          heading: heading ?? undefined,
          accuracy: accuracy ?? undefined,
          capturedAtMs: location.timestamp,
          speed: location.coords.speed ?? undefined,
        };
        this.updateMapFix(point);
        for (const listener of this.listeners) listener(point);
      }
    );
  }

  async stopWatching(): Promise<void> {
    const watch = this.watchSubscription;
    this.watchSubscription = null;
    this.listeners.clear();
    if (watch) (await watch.catch(() => null))?.remove();
  }

  // Get location with timeout
  async getLocationWithTimeout(timeout = 10000): Promise<LocationCoords> {
    return new Promise(async (resolve) => {
      const timeoutId = setTimeout(() => {
        console.log('Location request timed out, returning cached/default location');
        resolve(this.getLastKnownLocation());
      }, timeout);

      try {
        const location = await this.getCurrentLocation();
        clearTimeout(timeoutId);
        resolve(location);
      } catch (error) {
        clearTimeout(timeoutId);
        console.log('Location request failed:', error);
        resolve(this.getLastKnownLocation());
      }
    });
  }

  getLastKnownLocation(): LocationCoords {
    return this.locationState.current;
  }

  getDefaultLocation(): LocationCoords {
    return DEFAULT_LOCATION;
  }

  // Get location accuracy info
  getLocationAccuracy(): number | undefined {
    return this.locationState.accuracy;
  }

  // Get permission status
  getPermissionStatus(): Location.LocationPermissionResponse | null {
    return this.locationState.permissionStatus;
  }

  // Check if location is cached/fresh
  isLocationFresh(): boolean {
    return this.isLocationCacheValid();
  }

  // Calculate distance between two coordinates in meters
  calculateDistance(from: LocationCoords, to: LocationCoords): number {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = (from.latitude * Math.PI) / 180;
    const φ2 = (to.latitude * Math.PI) / 180;
    const Δφ = ((to.latitude - from.latitude) * Math.PI) / 180;
    const Δλ = ((to.longitude - from.longitude) * Math.PI) / 180;

    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // Distance in meters
  }

  // Check if coordinates are within a certain radius
  isWithinRadius(center: LocationCoords, point: LocationCoords, radiusMeters: number): boolean {
    const distance = this.calculateDistance(center, point);
    return distance <= radiusMeters;
  }

  // Format coordinates for display
  formatCoordinates(coords: LocationCoords, precision = 6): string {
    return `${coords.latitude.toFixed(precision)}°, ${coords.longitude.toFixed(precision)}°`;
  }

  // Get location cache info for debugging
  getCacheInfo(): {
    current: LocationCoords;
    lastUpdated: Date;
    age: number;
    accuracy?: number;
    isValid: boolean;
    permissionStatus: string;
  } {
    return {
      current: this.locationState.current,
      lastUpdated: new Date(this.locationState.lastUpdated),
      age: Date.now() - this.locationState.lastUpdated,
      accuracy: this.locationState.accuracy,
      isValid: this.isLocationCacheValid(),
      permissionStatus: this.locationState.permissionStatus?.status || 'unknown',
    };
  }

  // Clear location cache
  clearCache(): void {
    this.locationState = {
      current: DEFAULT_LOCATION,
      lastUpdated: 0,
      permissionStatus: this.locationState.permissionStatus,
    };
    console.log('Location cache cleared');
  }

  // Health check
  async healthCheck(): Promise<{
    status: 'healthy' | 'degraded' | 'error';
    details: {
      permission: boolean;
      locationAge: number;
      accuracy?: number;
      canGetLocation: boolean;
      lastError?: string;
    };
  }> {
    try {
      const startTime = Date.now();
      const hasPermission = await this.requestPermission(false);

      if (!hasPermission) {
        return {
          status: 'error',
          details: {
            permission: false,
            locationAge: Date.now() - this.locationState.lastUpdated,
            canGetLocation: false,
            lastError: 'Location permission denied',
          },
        };
      }

      // Try to get fresh location
      try {
        await this.getCurrentLocation(true);
        const responseTime = Date.now() - startTime;

        return {
          status: responseTime < 10000 ? 'healthy' : 'degraded',
          details: {
            permission: true,
            locationAge: Date.now() - this.locationState.lastUpdated,
            accuracy: this.locationState.accuracy,
            canGetLocation: true,
          },
        };
      } catch (locationError) {
        return {
          status: 'degraded',
          details: {
            permission: true,
            locationAge: Date.now() - this.locationState.lastUpdated,
            accuracy: this.locationState.accuracy,
            canGetLocation: false,
            lastError: String(locationError),
          },
        };
      }
    } catch (error) {
      return {
        status: 'error',
        details: {
          permission: false,
          locationAge: Date.now() - this.locationState.lastUpdated,
          canGetLocation: false,
          lastError: String(error),
        },
      };
    }
  }

  // Initialize location API client
  initializeLocationApi(apiInstance: AxiosInstance): void {
    this.locationApi = apiInstance;
  }

  // Start real-time location tracking using watchPositionAsync.
  // Uses GPS watch instead of polling cached location, so every real movement
  // is immediately sent to the server without waiting for cache expiry.
  async startLocationTracking(): Promise<{ remove: () => void } | null> {
    if (!this.locationApi) {
      console.log('[LocationTracking] Location API not initialized. Call initializeLocationApi first.');
      return null;
    }

    const hasPermission = await this.requestPermission();
    if (!hasPermission) {
      console.log('[LocationTracking] Location permission not granted');
      return null;
    }

    console.log('[LocationTracking] Starting real-time GPS tracking...');

    // Send initial location immediately (force fresh GPS, not cache)
    try {
      const location = await this.getCurrentLocation(true);
      await this.sendLocationToServer(location);
      console.log('[LocationTracking] Initial location sent successfully');
    } catch (error) {
      console.log('[LocationTracking] Failed to send initial location:', error);
    }

    // Watch for real GPS position changes and send each update to server.
    let trackingSubscription: Location.LocationSubscription | null = null;
    try {
      trackingSubscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          timeInterval: 3000,  // Emit at most every 3 seconds
          distanceInterval: 5, // Or when moved at least 5 meters
        },
        async (locationResult) => {
          const { latitude, longitude, accuracy, heading } = locationResult.coords;

          if (!this.isValidCoordinate(latitude, longitude)) {
            console.log('[LocationTracking] Invalid coordinates, skipping:', latitude, longitude);
            return;
          }

          // Normalize heading
          let normalizedHeading: number | undefined = undefined;
          if (heading !== null && heading !== undefined && !isNaN(heading)) {
            normalizedHeading = ((heading % 360) + 360) % 360;
          }

          const coords: LocationCoords = { latitude, longitude, heading: normalizedHeading };

          // Update internal cache with fresh position
          this.locationState = {
            current: coords,
            lastUpdated: Date.now(),
            accuracy: accuracy ?? undefined,
            permissionStatus: this.locationState.permissionStatus,
          };

          try {
            await this.sendLocationToServer(coords);
            console.log(`[LocationTracking] Location sent: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} heading: ${normalizedHeading ?? 'N/A'}°`);
          } catch (error) {
            console.log('[LocationTracking] Failed to send location update:', error);
          }
        }
      );
    } catch (error) {
      console.warn('[LocationTracking] Failed to start GPS watch:', error);
      return null;
    }

    return {
      remove: () => {
        if (trackingSubscription) {
          trackingSubscription.remove();
          trackingSubscription = null;
        }
      },
    };
  }

  // Send location to server with optional heading override
  private async sendLocationToServer(location: LocationCoords, headingOverride?: number): Promise<void> {
    if (!this.locationApi) {
      console.log('[LocationTracking] Location API not initialized');
      return;
    }

    try {
      const payload: any = {
        lat: location.latitude,
        lng: location.longitude,
      };

      // Use heading override if provided, otherwise use location.heading
      const heading = headingOverride !== undefined ? headingOverride : location.heading;

      // Add heading/degree if available (including 0)
      if (typeof heading === 'number' && !isNaN(heading)) {
        payload.degree = heading;
        console.log(`[LocationTracking] Sending degree: ${heading}`);
      } else {
        console.log(`[LocationTracking] No heading available (value: ${heading})`);
      }

      console.log(`[LocationTracking] Payload:`, JSON.stringify(payload));
      const response = await this.locationApi.post('/responder/location', payload);
      console.log(`[LocationTracking] Server response: ${response.status} - ${response.statusText}`);
    } catch (error: any) {
      console.log('[LocationTracking] Server error:', error.response?.data || error.message);
      throw error;
    }
  }

  // Send location with heading to server (public method for map component)
  async sendLocationWithHeading(location: LocationCoords, heading: number): Promise<void> {
    return this.sendLocationToServer(location, heading);
  }

  // Cleanup method to be called on app shutdown
  cleanup(): void {
    this.stopWatching();
    this.clearCache();
  }
}

export const locationService = LocationService.getInstance();

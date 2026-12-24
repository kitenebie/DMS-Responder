import { useEffect } from 'react';
import { locationService, type LocationCoords } from './locationService';

export function useMapFix(active: boolean, update: (fix: LocationCoords) => void) {
  useEffect(() => {
    if (!active) return;
    let mounted = true;
    let subscription: { remove: () => void } | null = null;
    void locationService.watchPosition(() => {
      const fix = locationService.getLastKnownLocation();
      if (mounted && fix.capturedAtMs) update(fix);
    }).then(watch => {
      if (mounted) subscription = watch;
      else watch?.remove();
    });
    return () => {
      mounted = false;
      subscription?.remove();
    };
  }, [active, update]);
}

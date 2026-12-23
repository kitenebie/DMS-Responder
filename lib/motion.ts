export type Motion = 'Standby' | 'Moving' | 'Driving';

export function motionStatus(speed: number | undefined, meters: number, seconds: number, uncertainty: number): Motion {
  // Prefer the GPS speed. Only infer travel outside the combined accuracy radius.
  const mps = speed != null && Number.isFinite(speed) && speed >= 0
    ? speed
    : seconds >= 1 && seconds <= 20 && meters > Math.max(6, uncertainty)
      ? meters / seconds : 0;
  if (mps >= 15 / 3.6) return 'Driving';
  return mps >= 0.7 ? 'Moving' : 'Standby';
}

export interface LogarithmicZoomProfile {
  targetRadiusMeters: number;
  minimumClearanceMeters: number;
  maximumClearanceMeters: number;
}

const LOGARITHMIC_ZOOM_EXPONENT_PER_PIXEL = 0.0015;
const MAXIMUM_LOGARITHMIC_ZOOM_STEP = Math.log(1.5);

/**
 * Converts a wheel delta into a multiplicative clearance change.
 *
 * Spherical targets use clearance above their surface, while point-like targets
 * (such as the ISS) use distance from their center by setting targetRadiusMeters
 * to zero. This keeps each wheel step proportionally smaller near the target.
 */
export function getLogarithmicZoomCenterDistance(
  currentCenterDistanceMeters: number,
  wheelDeltaPixels: number,
  profile: LogarithmicZoomProfile
): number {
  const minimumClearance = Math.max(profile.minimumClearanceMeters, Number.EPSILON);
  const maximumClearance = Math.max(profile.maximumClearanceMeters, minimumClearance);
  const currentClearance = clamp(
    currentCenterDistanceMeters - profile.targetRadiusMeters,
    minimumClearance,
    maximumClearance
  );
  const logarithmicStep = clamp(
    wheelDeltaPixels * LOGARITHMIC_ZOOM_EXPONENT_PER_PIXEL,
    -MAXIMUM_LOGARITHMIC_ZOOM_STEP,
    MAXIMUM_LOGARITHMIC_ZOOM_STEP
  );
  const requestedClearance = clamp(
    currentClearance * Math.exp(logarithmicStep),
    minimumClearance,
    maximumClearance
  );

  return profile.targetRadiusMeters + requestedClearance;
}

export function clampZoomCenterDistance(
  centerDistanceMeters: number,
  profile: LogarithmicZoomProfile
): number {
  return (
    profile.targetRadiusMeters +
    clamp(
      centerDistanceMeters - profile.targetRadiusMeters,
      profile.minimumClearanceMeters,
      profile.maximumClearanceMeters
    )
  );
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

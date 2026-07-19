import {
  EARTH_FLATTENING,
  EARTH_POLAR_RADIUS_METERS,
  EARTH_RADIUS_METERS
} from "./constants";
import type { Vector3Meters } from "./types";

const FIRST_ECCENTRICITY_SQUARED =
  EARTH_FLATTENING * (2 - EARTH_FLATTENING);
const SECOND_ECCENTRICITY_SQUARED =
  (EARTH_RADIUS_METERS ** 2 - EARTH_POLAR_RADIUS_METERS ** 2) /
  EARTH_POLAR_RADIUS_METERS ** 2;

export interface GeodeticGeometry {
  /** Longitude in the input frame; geodetic longitude only for Earth-fixed input. */
  longitudeRadians: number;
  latitudeRadians: number;
  heightMeters: number;
  surfaceNormal: Vector3Meters;
}

export function wgs84GeodeticToCartesian(
  latitudeRadians: number,
  longitudeRadians: number,
  heightMeters: number
): Vector3Meters {
  if (
    !Number.isFinite(latitudeRadians) ||
    latitudeRadians < -Math.PI / 2 ||
    latitudeRadians > Math.PI / 2
  ) {
    throw new RangeError("Geodetic latitude must be finite and within [-pi/2, pi/2].");
  }
  if (!Number.isFinite(longitudeRadians) || !Number.isFinite(heightMeters)) {
    throw new RangeError("Geodetic longitude and height must be finite.");
  }

  const sinLatitude = Math.sin(latitudeRadians);
  const cosLatitude = Math.cos(latitudeRadians);
  const primeVerticalRadius = EARTH_RADIUS_METERS /
    Math.sqrt(1 - FIRST_ECCENTRICITY_SQUARED * sinLatitude ** 2);

  return {
    x: (primeVerticalRadius + heightMeters) *
      cosLatitude * Math.cos(longitudeRadians),
    y: (primeVerticalRadius + heightMeters) *
      cosLatitude * Math.sin(longitudeRadians),
    z: (
      primeVerticalRadius * (1 - FIRST_ECCENTRICITY_SQUARED) + heightMeters
    ) * sinLatitude
  };
}

/**
 * Converts an Earth-centered Cartesian position to WGS-84 geodetic geometry.
 * Rotation about the z axis does not change latitude or height, so the input
 * may be Earth-fixed or Earth-centered inertial with the WGS-84 pole as z.
 * Longitude remains expressed in the input frame and is therefore not a ground
 * longitude for an inertial input.
 */
export function cartesianToWgs84Geodetic(
  positionMeters: Vector3Meters
): GeodeticGeometry {
  assertFiniteVector(positionMeters);
  const horizontalRadius = Math.hypot(positionMeters.x, positionMeters.y);
  const geocentricRadius = Math.hypot(horizontalRadius, positionMeters.z);

  if (geocentricRadius === 0) {
    throw new RangeError("A geodetic position cannot be computed at Earth's center.");
  }

  const longitudeRadians = Math.atan2(positionMeters.y, positionMeters.x);

  if (horizontalRadius < 1e-9) {
    const sign = Math.sign(positionMeters.z) || 1;
    return {
      longitudeRadians: 0,
      latitudeRadians: sign * Math.PI / 2,
      heightMeters: Math.abs(positionMeters.z) - EARTH_POLAR_RADIUS_METERS,
      surfaceNormal: { x: 0, y: 0, z: sign }
    };
  }

  // Bowring's closed-form latitude estimate is sub-millimetre accurate for
  // positions near Earth and remains stable throughout the modeled LEO range.
  const auxiliaryLatitude = Math.atan2(
    positionMeters.z * EARTH_RADIUS_METERS,
    horizontalRadius * EARTH_POLAR_RADIUS_METERS
  );
  const sinAuxiliary = Math.sin(auxiliaryLatitude);
  const cosAuxiliary = Math.cos(auxiliaryLatitude);
  const latitudeRadians = Math.atan2(
    positionMeters.z +
      SECOND_ECCENTRICITY_SQUARED * EARTH_POLAR_RADIUS_METERS *
        sinAuxiliary ** 3,
    horizontalRadius -
      FIRST_ECCENTRICITY_SQUARED * EARTH_RADIUS_METERS * cosAuxiliary ** 3
  );
  const sinLatitude = Math.sin(latitudeRadians);
  const cosLatitude = Math.cos(latitudeRadians);
  const primeVerticalRadius = EARTH_RADIUS_METERS /
    Math.sqrt(1 - FIRST_ECCENTRICITY_SQUARED * sinLatitude ** 2);
  const heightMeters = Math.abs(cosLatitude) > 1e-12
    ? horizontalRadius / cosLatitude - primeVerticalRadius
    : Math.abs(positionMeters.z) - EARTH_POLAR_RADIUS_METERS;
  const horizontalUnitX = positionMeters.x / horizontalRadius;
  const horizontalUnitY = positionMeters.y / horizontalRadius;

  return {
    longitudeRadians,
    latitudeRadians,
    heightMeters,
    surfaceNormal: {
      x: cosLatitude * horizontalUnitX,
      y: cosLatitude * horizontalUnitY,
      z: sinLatitude
    }
  };
}

export function wgs84GeodeticHeightMeters(positionMeters: Vector3Meters): number {
  return cartesianToWgs84Geodetic(positionMeters).heightMeters;
}

export function wgs84SurfaceNormal(positionMeters: Vector3Meters): Vector3Meters {
  return cartesianToWgs84Geodetic(positionMeters).surfaceNormal;
}

function assertFiniteVector(positionMeters: Vector3Meters): void {
  if (
    !positionMeters ||
    !Number.isFinite(positionMeters.x) ||
    !Number.isFinite(positionMeters.y) ||
    !Number.isFinite(positionMeters.z)
  ) {
    throw new RangeError("Cartesian position components must be finite.");
  }
}

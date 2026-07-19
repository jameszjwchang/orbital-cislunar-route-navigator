import {
  degreesToRadians,
  ecfToEci,
  geodeticToEcf,
  gstime
} from "satellite.js";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import {
  EARTH_ROTATION_RATE_RAD_PER_S
} from "./constants";
import { wgs84SurfaceNormal } from "./earthGeometry";
import type { LaunchSite, LaunchWindowSuggestion, Vector3Meters } from "./types";
import { cross, dot, normalize, scale, subtract } from "./vectors";

const SEARCH_DURATION_SECONDS = 38 * 60 * 60;
export const ISS_LAUNCH_PROFILE_SEARCH_DURATION_SECONDS = 72 * 60 * 60;
const SEARCH_STEP_SECONDS = 120;
const BISECTION_ITERATIONS = 24;
const RADIANS_TO_DEGREES = 180 / Math.PI;

export function findIssLaunchWindows(
  omm: IssOmmRecord,
  site: LaunchSite,
  searchStart: Date,
  maximumResults = 3,
  searchDurationSeconds = SEARCH_DURATION_SECONDS
): LaunchWindowSuggestion[] {
  if (!Number.isFinite(searchDurationSeconds) || searchDurationSeconds <= 0) {
    throw new RangeError("Launch-window search duration must be positive and finite.");
  }

  const results: LaunchWindowSuggestion[] = [];
  let previousDate = searchStart;
  let previousValue = getPlaneSide(omm, site, previousDate);

  for (
    let seconds = SEARCH_STEP_SECONDS;
    seconds <= searchDurationSeconds && results.length < maximumResults;
    seconds += SEARCH_STEP_SECONDS
  ) {
    const date = new Date(searchStart.getTime() + seconds * 1_000);
    const value = getPlaneSide(omm, site, date);

    if (previousValue === 0 || value === 0 || Math.sign(previousValue) !== Math.sign(value)) {
      const crossing = refineCrossing(omm, site, previousDate, date);
      if (crossing.getTime() >= searchStart.getTime() + 1_000) {
        results.push(describeWindow(omm, site, crossing, results.length));
      }
    }

    previousDate = date;
    previousValue = value;
  }

  return results;
}

export function getLaunchSiteInertialState(
  site: LaunchSite,
  date: Date
): { positionMeters: Vector3Meters; velocityMetersPerSecond: Vector3Meters } {
  const ecfKilometers = geodeticToEcf({
    longitude: degreesToRadians(site.longitudeDeg),
    latitude: degreesToRadians(site.latitudeDeg),
    height: 0
  });
  const eciKilometers = ecfToEci(ecfKilometers, gstime(date));
  const positionMeters = {
    x: eciKilometers.x * 1_000,
    y: eciKilometers.y * 1_000,
    z: eciKilometers.z * 1_000
  };
  const velocityMetersPerSecond = {
    x: -EARTH_ROTATION_RATE_RAD_PER_S * positionMeters.y,
    y: EARTH_ROTATION_RATE_RAD_PER_S * positionMeters.x,
    z: 0
  };

  return { positionMeters, velocityMetersPerSecond };
}

function getPlaneSide(omm: IssOmmRecord, site: LaunchSite, date: Date): number {
  const iss = propagateIssState(omm, date);
  const planeNormal = normalize(cross(iss.positionMeters, iss.velocityMetersPerSecond));
  const sitePosition = getLaunchSiteInertialState(site, date).positionMeters;

  return dot(planeNormal, normalize(sitePosition));
}

function refineCrossing(
  omm: IssOmmRecord,
  site: LaunchSite,
  leftDate: Date,
  rightDate: Date
): Date {
  let left = leftDate.getTime();
  let right = rightDate.getTime();
  let leftValue = getPlaneSide(omm, site, new Date(left));

  for (let iteration = 0; iteration < BISECTION_ITERATIONS; iteration += 1) {
    const middle = (left + right) / 2;
    const middleValue = getPlaneSide(omm, site, new Date(middle));

    if (Math.sign(leftValue) === Math.sign(middleValue)) {
      left = middle;
      leftValue = middleValue;
    } else {
      right = middle;
    }
  }

  return new Date((left + right) / 2);
}

function describeWindow(
  omm: IssOmmRecord,
  site: LaunchSite,
  date: Date,
  index: number
): LaunchWindowSuggestion {
  const iss = propagateIssState(omm, date);
  const normal = normalize(cross(iss.positionMeters, iss.velocityMetersPerSecond));
  const sitePosition = getLaunchSiteInertialState(site, date).positionMeters;
  const radial = normalize(sitePosition);
  const up = wgs84SurfaceNormal(sitePosition);
  const east = normalize(cross({ x: 0, y: 0, z: 1 }, up));
  const north = normalize(cross(up, east));
  const orbitalTangent = normalize(cross(normal, radial));
  const prograde = normalize(
    subtract(orbitalTangent, scale(up, dot(orbitalTangent, up)))
  );
  const azimuth = normalizeDegrees(
    Math.atan2(dot(prograde, east), dot(prograde, north)) * RADIANS_TO_DEGREES
  );
  const error = Math.asin(Math.min(1, Math.abs(dot(normal, radial)))) * RADIANS_TO_DEGREES;

  return {
    id: `iss-plane-crossing-${index + 1}-${date.toISOString()}`,
    departureTimeIso: date.toISOString(),
    launchAzimuthDegrees: azimuth,
    planeAlignmentErrorDegrees: error,
    opportunity: dot(prograde, { x: 0, y: 0, z: 1 }) >= 0
      ? "ascending-plane"
      : "descending-plane",
    profile: null
  };
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

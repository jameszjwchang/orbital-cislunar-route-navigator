import {
  degreesToRadians,
  ecfToEci,
  geodeticToEcf,
  gstime
} from "satellite.js";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { EARTH_RADIUS_METERS } from "./constants";
import type { LaunchSite, LaunchWindowSuggestion, Vector3Meters } from "./types";
import { cross, dot, normalize, scale } from "./vectors";

const SEARCH_DURATION_SECONDS = 38 * 60 * 60;
const SEARCH_STEP_SECONDS = 120;
const BISECTION_ITERATIONS = 24;
const RADIANS_TO_DEGREES = 180 / Math.PI;

export function findIssLaunchWindows(
  omm: IssOmmRecord,
  site: LaunchSite,
  searchStart: Date,
  maximumResults = 3
): LaunchWindowSuggestion[] {
  const results: LaunchWindowSuggestion[] = [];
  let previousDate = searchStart;
  let previousValue = getPlaneSide(omm, site, previousDate);

  for (
    let seconds = SEARCH_STEP_SECONDS;
    seconds <= SEARCH_DURATION_SECONDS && results.length < maximumResults;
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
  // The ascent propagator currently uses a spherical Earth. Preserve the
  // geodetic direction while placing the pad on that model's surface.
  const positionMeters = scale(normalize(eciKilometers), EARTH_RADIUS_METERS);
  const velocityMetersPerSecond = {
    x: -7.292_115_9e-5 * positionMeters.y,
    y: 7.292_115_9e-5 * positionMeters.x,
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
  const up = normalize(sitePosition);
  const east = normalize(cross({ x: 0, y: 0, z: 1 }, up));
  const north = normalize(cross(up, east));
  const prograde = normalize(cross(normal, up));
  const azimuth = normalizeDegrees(
    Math.atan2(dot(prograde, east), dot(prograde, north)) * RADIANS_TO_DEGREES
  );
  const error = Math.asin(Math.min(1, Math.abs(dot(normal, up)))) * RADIANS_TO_DEGREES;

  return {
    id: `iss-plane-crossing-${index + 1}-${date.toISOString()}`,
    departureTimeIso: date.toISOString(),
    launchAzimuthDegrees: azimuth,
    planeAlignmentErrorDegrees: error,
    opportunity: dot(prograde, { x: 0, y: 0, z: 1 }) >= 0
      ? "ascending-plane"
      : "descending-plane"
  };
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

import {
  AVERAGE_EARTH_MOON_DISTANCE_METERS,
  EARTH_RADIUS_METERS
} from "./constants";
import { getSpaceportById } from "./spaceports";
import type {
  LaunchSite,
  RouteRequest,
  RouteResult,
  RouteType,
  TargetId,
  TrajectoryPoint,
  Vector3Meters
} from "./types";

const LOW_EARTH_ORBIT_ALTITUDE_METERS = 400_000;
const MOON_TRANSFER_SECONDS = 3.5 * 24 * 60 * 60;
const ORBIT_INSERTION_SECONDS = 10 * 60;

export const DEFAULT_ROUTE_REQUEST: RouteRequest = {
  routeType: "earth-to-moon",
  launchSiteId: "kennedy-space-center",
  targetId: "moon"
};

export function isRouteType(value: string | null): value is RouteType {
  return value === "earth-to-orbit" || value === "earth-to-moon";
}

export function isTargetId(value: string | null): value is TargetId {
  return value === "low-earth-orbit" || value === "moon";
}

export function getDefaultTargetForRouteType(routeType: RouteType): TargetId {
  return routeType === "earth-to-orbit" ? "low-earth-orbit" : "moon";
}

export function getMockRoute(request: Partial<RouteRequest> = {}): RouteResult {
  const routeType = request.routeType ?? DEFAULT_ROUTE_REQUEST.routeType;
  const targetId = request.targetId ?? getDefaultTargetForRouteType(routeType);
  const launchSiteId = request.launchSiteId ?? DEFAULT_ROUTE_REQUEST.launchSiteId;
  const launchSite = getSpaceportById(launchSiteId);

  if (routeType === "earth-to-orbit") {
    return buildEarthToOrbitRoute(launchSite, targetId);
  }

  return buildEarthToMoonRoute(launchSite, targetId);
}

function buildEarthToOrbitRoute(
  launchSite: LaunchSite,
  requestedTargetId: TargetId
): RouteResult {
  const surface = geodeticToCartesian(launchSite.latitudeDeg, launchSite.longitudeDeg, 0);
  const radial = normalize(surface);
  const east = normalize({
    x: -Math.sin(degToRad(launchSite.longitudeDeg)),
    y: Math.cos(degToRad(launchSite.longitudeDeg)),
    z: 0
  });

  const trajectory = Array.from({ length: 7 }, (_, index): TrajectoryPoint => {
    const t = index / 6;
    const altitude = LOW_EARTH_ORBIT_ALTITUDE_METERS * smoothStep(t);
    const downrange = 1_600_000 * t;
    const position = add(scale(radial, EARTH_RADIUS_METERS + altitude), scale(east, downrange));

    return {
      label: index === 0 ? "Launch" : index === 6 ? "LEO placeholder" : "Ascent arc",
      elapsedSeconds: Math.round(ORBIT_INSERTION_SECONDS * t),
      positionMeters: position
    };
  });

  return {
    id: `mock-${launchSite.id}-orbit`,
    routeType: "earth-to-orbit",
    launchSiteId: launchSite.id,
    targetId: requestedTargetId === "moon" ? "low-earth-orbit" : requestedTargetId,
    targetName: "Low Earth Orbit",
    estimatedTravelTime: "8-12 minutes",
    deltaVCategory: "High",
    modelType: "Mock ascent arc, not a launch simulation",
    assumptionLevel: "Conceptual visualization only",
    trajectory,
    generatedAtIso: new Date().toISOString()
  };
}

function buildEarthToMoonRoute(
  launchSite: LaunchSite,
  requestedTargetId: TargetId
): RouteResult {
  const start = geodeticToCartesian(launchSite.latitudeDeg, launchSite.longitudeDeg, 0);
  const moon = { x: AVERAGE_EARTH_MOON_DISTANCE_METERS, y: 0, z: 0 };
  const control = {
    x: AVERAGE_EARTH_MOON_DISTANCE_METERS * 0.42,
    y: AVERAGE_EARTH_MOON_DISTANCE_METERS * 0.18,
    z: AVERAGE_EARTH_MOON_DISTANCE_METERS * 0.12
  };

  const trajectory = Array.from({ length: 9 }, (_, index): TrajectoryPoint => {
    const t = index / 8;

    return {
      label: index === 0 ? "Launch" : index === 8 ? "Moon intercept placeholder" : "Transfer arc",
      elapsedSeconds: Math.round(MOON_TRANSFER_SECONDS * t),
      positionMeters: quadraticBezier(start, control, moon, t)
    };
  });

  return {
    id: `mock-${launchSite.id}-moon`,
    routeType: "earth-to-moon",
    launchSiteId: launchSite.id,
    targetId: requestedTargetId === "low-earth-orbit" ? "moon" : requestedTargetId,
    targetName: "Moon",
    estimatedTravelTime: "3-5 days",
    deltaVCategory: "Very High",
    modelType: "Mock cislunar transfer arc",
    assumptionLevel: "Low-fidelity educational placeholder",
    trajectory,
    generatedAtIso: new Date().toISOString()
  };
}

function geodeticToCartesian(
  latitudeDeg: number,
  longitudeDeg: number,
  altitudeMeters: number
): Vector3Meters {
  const latitude = degToRad(latitudeDeg);
  const longitude = degToRad(longitudeDeg);
  const radius = EARTH_RADIUS_METERS + altitudeMeters;

  return {
    x: radius * Math.cos(latitude) * Math.cos(longitude),
    y: radius * Math.cos(latitude) * Math.sin(longitude),
    z: radius * Math.sin(latitude)
  };
}

function quadraticBezier(
  start: Vector3Meters,
  control: Vector3Meters,
  end: Vector3Meters,
  t: number
): Vector3Meters {
  const inverse = 1 - t;

  return add(
    add(scale(start, inverse * inverse), scale(control, 2 * inverse * t)),
    scale(end, t * t)
  );
}

function add(a: Vector3Meters, b: Vector3Meters): Vector3Meters {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale(vector: Vector3Meters, factor: number): Vector3Meters {
  return { x: vector.x * factor, y: vector.y * factor, z: vector.z * factor };
}

function normalize(vector: Vector3Meters): Vector3Meters {
  const magnitude = Math.hypot(vector.x, vector.y, vector.z);

  return scale(vector, 1 / magnitude);
}

function smoothStep(t: number): number {
  return t * t * (3 - 2 * t);
}

function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

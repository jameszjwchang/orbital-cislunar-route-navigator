import { AVERAGE_EARTH_MOON_DISTANCE_METERS } from "./constants";
import { wgs84GeodeticToCartesian } from "./earthGeometry";
import { getSpaceportById } from "./spaceports";
import type {
  LaunchSite,
  ModelAssumption,
  RouteRequest,
  RouteResult,
  RouteType,
  TargetId,
  TrajectoryPoint,
  Vector3Meters
} from "./types";
import { add, scale, sumPathLength } from "./vectors";

const MOON_TRANSFER_SECONDS = 3.5 * 24 * 60 * 60;
const MOON_SAMPLE_COUNT = 9;

export interface MissionTargetOption {
  id: TargetId;
  name: string;
}

const TARGET_OPTIONS_BY_ROUTE_TYPE = {
  "earth-to-orbit": [{ id: "iss", name: "International Space Station" }],
  "earth-to-moon": [{ id: "moon", name: "Moon" }]
} as const satisfies Record<RouteType, readonly MissionTargetOption[]>;

const moonAssumptions: ModelAssumption[] = [
  {
    id: "mock-moon-path",
    title: "Moon route remains conceptual",
    detail: "The Earth-to-Moon path is still a quadratic visualization curve.",
    consequence: "Do not interpret its shape, velocity, distance, or timing as a flight solution."
  },
  {
    id: "fixed-average-moon",
    title: "Average Moon distance",
    detail: "The mock endpoint uses the average Earth-Moon distance rather than a lunar ephemeris.",
    consequence: "The displayed Moon route is not tied to a real departure date or lunar position."
  }
];

export function isRouteType(value: string | null): value is RouteType {
  return value === "earth-to-orbit" || value === "earth-to-moon";
}

export function isTargetId(value: string | null): value is TargetId {
  return value === "iss" || value === "moon";
}

export function getTargetOptionsForRouteType(
  routeType: RouteType
): readonly MissionTargetOption[] {
  return TARGET_OPTIONS_BY_ROUTE_TYPE[routeType];
}

export function isTargetAvailableForRouteType(
  targetId: TargetId,
  routeType: RouteType
): boolean {
  return getTargetOptionsForRouteType(routeType).some((target) => target.id === targetId);
}

export function getDefaultTargetForRouteType(routeType: RouteType): TargetId {
  return getTargetOptionsForRouteType(routeType)[0].id;
}

export function getMockRoute(request: RouteRequest): RouteResult {
  return buildEarthToMoonRoute(
    getSpaceportById(request.launchSiteId),
    {
      ...request,
      routeType: "earth-to-moon",
      targetId: "moon"
    }
  );
}

function buildEarthToMoonRoute(
  launchSite: LaunchSite,
  request: RouteRequest
): RouteResult {
  const departure = new Date(request.departureTimeIso);
  const start = wgs84GeodeticToCartesian(
    degToRad(launchSite.latitudeDeg),
    degToRad(launchSite.longitudeDeg),
    0
  );
  const moon = { x: AVERAGE_EARTH_MOON_DISTANCE_METERS, y: 0, z: 0 };
  const control = {
    x: AVERAGE_EARTH_MOON_DISTANCE_METERS * 0.42,
    y: AVERAGE_EARTH_MOON_DISTANCE_METERS * 0.18,
    z: AVERAGE_EARTH_MOON_DISTANCE_METERS * 0.12
  };
  const trajectory = Array.from(
    { length: MOON_SAMPLE_COUNT },
    (_, index): TrajectoryPoint => {
      const t = index / (MOON_SAMPLE_COUNT - 1);
      const elapsedSeconds = MOON_TRANSFER_SECONDS * t;

      return {
        label:
          index === 0
            ? "Launch-site placeholder"
            : index === MOON_SAMPLE_COUNT - 1
              ? "Moon intercept placeholder"
              : "Conceptual transfer arc",
        elapsedSeconds,
        timestampIso: new Date(departure.getTime() + elapsedSeconds * 1_000).toISOString(),
        referenceFrame: "ITRF",
        positionMeters: quadraticBezier(start, control, moon, t),
        velocityMetersPerSecond: quadraticBezierVelocity(
          start,
          control,
          moon,
          t,
          MOON_TRANSFER_SECONDS
        ),
        massKilograms: null,
        properAccelerationMetersPerSecondSquared: null
      };
    }
  );
  const distanceMeters = sumPathLength(trajectory.map((point) => point.positionMeters));
  const metrics = {
    durationSeconds: MOON_TRANSFER_SECONDS,
    distanceMeters,
    ascentDeliveredMetersPerSecond: null,
    impulsiveManeuversMetersPerSecond: null,
    finiteBurnDeliveredMetersPerSecond: null,
    totalModeledMetersPerSecond: null,
    deltaVMetersPerSecond: null,
    ascentPropellantKilograms: null,
    spacecraftPropellantKilograms: null,
    propellantKilograms: null,
    peakProperAccelerationG: null
  };

  return {
    ...request,
    id: `mock-${launchSite.id}-moon`,
    targetName: "Moon",
    legs: [
      {
        id: "mock-lunar-transfer",
        name: "Conceptual Earth-to-Moon route",
        type: "lunar-transfer",
        model: {
          name: "Quadratic visualization curve",
          fidelity: "conceptual",
          referenceFrame: "ITRF",
          propagator: "None",
          forces: [],
          dataSource: null,
          dataEpochIso: null
        },
        trajectory,
        metrics,
        assumptions: moonAssumptions
      }
    ],
    metrics,
    assumptions: moonAssumptions,
    targetSnapshot: null,
    targetTrajectory: [],
    launchWindows: [],
    launchProfileRankings: {
      fastest: [],
      balanced: [],
      "minimum-fuel": []
    },
    launchProfileSearchSummary: null,
    launchSummary: null,
    transferSummary: null,
    planningFailure: null,
    alternativeLaunchTrajectories: [],
    generatedAtIso: new Date().toISOString()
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

function quadraticBezierVelocity(
  start: Vector3Meters,
  control: Vector3Meters,
  end: Vector3Meters,
  t: number,
  durationSeconds: number
): Vector3Meters {
  const derivative = add(
    scale({ x: control.x - start.x, y: control.y - start.y, z: control.z - start.z }, 2 * (1 - t)),
    scale({ x: end.x - control.x, y: end.y - control.y, z: end.z - control.z }, 2 * t)
  );

  return scale(derivative, 1 / durationSeconds);
}

function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

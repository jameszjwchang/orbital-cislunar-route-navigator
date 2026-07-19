import {
  EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  EARTH_RADIUS_METERS
} from "./constants";
import {
  createIssSnapshot,
  propagateIssState,
  sampleIssOrbit,
  type IssOmmRecord
} from "./issEphemeris";
import { propagateTwoBodyUniversal } from "./lambert";
import {
  EARTH_CENTRAL_BODY,
  calculateHohmannTransfer,
  circularOrbitSpeed,
  solveKeplerEquation
} from "./physicsKernel";
import type { ParkingRendezvousSolution } from "./rendezvous";
import type {
  MissionLeg,
  ModelAssumption,
  RouteMetrics,
  RouteRequest,
  RouteResult,
  StateVector,
  TrajectoryPoint,
  Vector3Meters
} from "./types";
import {
  cross,
  distance,
  dot,
  magnitude,
  normalize,
  scale,
  sumPathLength
} from "./vectors";

const TRANSFER_SAMPLE_COUNT = 97;
const SECONDS_PER_DAY = 86_400;

export function buildIssTransferRoute(
  omm: IssOmmRecord,
  request: RouteRequest,
  parkingRadiusOverrideMeters?: number,
  rendezvous?: ParkingRendezvousSolution
): RouteResult {
  const departure = parseDate(request.departureTimeIso);
  if (rendezvous) {
    assertSynchronizedRendezvous(rendezvous, departure);
  }
  const parkingRadius = parkingRadiusOverrideMeters ??
    EARTH_RADIUS_METERS + request.launchParameters.targetParkingAltitudeMeters;
  const timing = rendezvous ?? solveIdealIssTransferTiming(
    omm,
    departure,
    parkingRadius
  );
  const { transferDurationSeconds, targetArrivalState } = timing;
  const transferAssumptions = createTransferAssumptions(
    parkingRadius,
    rendezvous !== undefined
  );
  const transferTrajectory = rendezvous
    ? sampleLambertTransfer(rendezvous)
    : sampleCoplanarTransfer(
        departure,
        parkingRadius,
        targetArrivalState,
        transferDurationSeconds
      );
  const transferStart = transferTrajectory[0];
  const transferEnd = transferTrajectory[transferTrajectory.length - 1];
  const departureBurn = rendezvous
    ? rendezvous.departureDeltaVMetersPerSecond
    : Math.abs(
        magnitude(transferStart.velocityMetersPerSecond) -
          circularOrbitSpeed(EARTH_CENTRAL_BODY, parkingRadius)
      );
  const insertionBurn = rendezvous
    ? rendezvous.arrivalDeltaVMetersPerSecond
    : distance(
        transferEnd.velocityMetersPerSecond,
        targetArrivalState.velocityMetersPerSecond
      );
  const transferDistance = sumPathLength(
    transferTrajectory.map((point) => point.positionMeters)
  );
  const transferMetrics = createMetrics(
    transferDurationSeconds,
    transferDistance,
    departureBurn
  );
  const insertionMetrics = createMetrics(0, 0, insertionBurn);
  const transferLeg: MissionLeg = {
    id: "parking-orbit-to-iss-transfer",
    name: `${formatAltitudeKilometers(parkingRadius)} parking orbit to ISS intercept`,
    type: "transfer",
    model: {
      name: rendezvous
        ? "Three-dimensional Lambert intercept"
        : "Coplanar Hohmann-style transfer",
      fidelity: "analytical",
      referenceFrame: "TEME",
      propagator: rendezvous
        ? "Universal-variable Lambert solve and two-body propagation"
        : "Two-body Kepler propagation",
      forces: ["Central Earth gravity"],
      dataSource: "CelesTrak GP OMM and satellite.js SGP4 target state",
      dataEpochIso: normalizeOmmEpoch(omm.EPOCH)
    },
    trajectory: transferTrajectory,
    metrics: transferMetrics,
    assumptions: transferAssumptions.filter(
      (assumption) => assumption.id !== "no-docking"
    )
  };
  const insertionState: TrajectoryPoint = {
    ...targetArrivalState,
    massKilograms: transferEnd.massKilograms,
    label: "ISS orbit insertion",
    elapsedSeconds: 0
  };
  const insertionLeg: MissionLeg = {
    id: "iss-orbit-insertion",
    name: "ISS velocity matching burn",
    type: "orbit-insertion",
    model: {
      ...transferLeg.model,
      name: "Impulsive velocity match"
    },
    trajectory: [insertionState],
    metrics: insertionMetrics,
    assumptions: transferAssumptions.slice(2)
  };
  const issSnapshot = createIssSnapshot(omm, departure);
  const estimatedPeriodSeconds = SECONDS_PER_DAY / Number(omm.MEAN_MOTION);
  const totalMetrics = createMetrics(
    transferDurationSeconds,
    transferDistance,
    departureBurn + insertionBurn
  );

  return {
    ...request,
    id: `iss-transfer-${departure.toISOString()}`,
    targetName: issSnapshot.name,
    legs: [transferLeg, insertionLeg],
    metrics: totalMetrics,
    assumptions: transferAssumptions,
    targetSnapshot: issSnapshot,
    targetTrajectory: sampleIssOrbit(omm, departure, estimatedPeriodSeconds),
    launchWindows: [],
    launchProfileRankings: {
      fastest: [],
      balanced: [],
      "minimum-fuel": []
    },
    launchProfileSearchSummary: null,
    launchSummary: null,
    planningFailure: null,
    alternativeLaunchTrajectories: [],
    generatedAtIso: new Date().toISOString()
  };
}

export function solveIdealIssTransferTiming(
  omm: IssOmmRecord,
  departure: Date,
  parkingRadiusMeters: number
): { transferDurationSeconds: number; targetArrivalState: StateVector } {
  let arrivalRadius = magnitude(propagateIssState(omm, departure).positionMeters);
  let transferDurationSeconds = getHohmannHalfPeriod(
    parkingRadiusMeters,
    arrivalRadius
  );
  let arrival = new Date(departure.getTime() + transferDurationSeconds * 1_000);
  let targetArrivalState = propagateIssState(omm, arrival);

  // Two iterations are sufficient because the ISS radius changes only slightly over one transfer.
  for (let iteration = 0; iteration < 2; iteration += 1) {
    arrivalRadius = magnitude(targetArrivalState.positionMeters);
    transferDurationSeconds = getHohmannHalfPeriod(
      parkingRadiusMeters,
      arrivalRadius
    );
    arrival = new Date(departure.getTime() + transferDurationSeconds * 1_000);
    targetArrivalState = propagateIssState(omm, arrival);
  }

  return { transferDurationSeconds, targetArrivalState };
}

function createTransferAssumptions(
  parkingRadiusMeters: number,
  continuousDepartureState: boolean
): ModelAssumption[] {
  const parkingAltitude = formatAltitudeKilometers(parkingRadiusMeters);

  return [
    {
      id: "parking-orbit-start",
      title: `Starts from the ${parkingAltitude} parking orbit`,
      detail: continuousDepartureState
        ? "The transfer begins from the position and pre-burn velocity produced by the preceding J2-perturbed parking-orbit coast."
        : "The standalone transfer begins at an analytically selected circular-orbit departure point.",
      consequence:
        "The transfer burn remains impulsive; spacecraft propulsion, propellant, finite engine duration, and navigation dispersions are not modeled."
    },
    {
      id: "transfer-boundary-solution",
      title: continuousDepartureState
        ? "Continuous Lambert boundary solution"
        : "Analytical departure phase",
      detail: continuousDepartureState
        ? "A three-dimensional Lambert solve connects the propagated parking-orbit departure position to the SGP4 ISS arrival position without a position teleport."
        : "The departure point is constructed so the half-Hohmann arc reaches the SGP4-propagated ISS position at arrival.",
      consequence:
        "This is an educational intercept solution, not an operational rendezvous plan."
    },
    {
      id: "two-body-transfer",
      title: "Two-body impulsive transfer",
      detail:
        "The transfer arc uses central Earth gravity and instantaneous departure and insertion burns.",
      consequence:
        "Atmospheric drag, J2, finite thrust, navigation errors, collision avoidance, and perturbations are omitted."
    },
    {
      id: "no-docking",
      title: "Orbit insertion is not docking",
      detail:
        "The second burn matches the propagated ISS velocity at the modeled intercept point.",
      consequence:
        "Proximity operations, safety corridors, docking geometry, and crewed-flight rules are not modeled."
    },
    {
      id: "undefined-transfer-vehicle",
      title: "Transfer vehicle and propulsion are undefined",
      detail: continuousDepartureState
        ? "At Lambert departure, the model hands off from the known ascent-stack state to an unspecified transfer vehicle; payload deployment or stage separation is not simulated."
        : "The standalone transfer does not define a vehicle mass or propulsion system.",
      consequence:
        "Transfer mass and propellant remain unknown, and impulsive delta-v is a kinematic requirement rather than a demonstrated vehicle capability."
    }
  ];
}

function sampleLambertTransfer(
  rendezvous: ParkingRendezvousSolution
): TrajectoryPoint[] {
  return Array.from({ length: TRANSFER_SAMPLE_COUNT }, (_, index) => {
    const elapsedSeconds =
      rendezvous.transferDurationSeconds * index /
      (TRANSFER_SAMPLE_COUNT - 1);
    const propagated = index === TRANSFER_SAMPLE_COUNT - 1
      ? {
          positionMeters: rendezvous.targetArrivalState.positionMeters,
          velocityMetersPerSecond: rendezvous.lambert.arrivalVelocityMetersPerSecond
        }
      : propagateTwoBodyUniversal(
          rendezvous.departureState.positionMeters,
          rendezvous.lambert.departureVelocityMetersPerSecond,
          elapsedSeconds,
          EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2
        );

    return {
      label:
        index === 0
          ? "Lambert departure burn"
          : index === TRANSFER_SAMPLE_COUNT - 1
            ? "ISS intercept"
            : "Two-body Lambert transfer",
      elapsedSeconds,
      timestampIso: new Date(
        rendezvous.transferDeparture.getTime() + elapsedSeconds * 1_000
      ).toISOString(),
      referenceFrame: rendezvous.departureState.referenceFrame,
      positionMeters: propagated.positionMeters,
      velocityMetersPerSecond: propagated.velocityMetersPerSecond,
      // The payload spacecraft and its propulsion model are not yet defined.
      // Do not imply that the Falcon 9 upper-stage mass persists through rendezvous.
      massKilograms: null,
      properAccelerationMetersPerSecondSquared: null
    };
  });
}

function formatAltitudeKilometers(parkingRadiusMeters: number): string {
  return `${Math.round((parkingRadiusMeters - EARTH_RADIUS_METERS) / 1_000)} km`;
}

function sampleCoplanarTransfer(
  departure: Date,
  parkingRadius: number,
  targetArrivalState: StateVector,
  durationSeconds: number
): TrajectoryPoint[] {
  const arrivalRadial = normalize(targetArrivalState.positionMeters);
  let orbitNormal = normalize(
    cross(targetArrivalState.positionMeters, targetArrivalState.velocityMetersPerSecond)
  );
  let arrivalTangential = normalize(cross(orbitNormal, arrivalRadial));

  if (dot(arrivalTangential, targetArrivalState.velocityMetersPerSecond) < 0) {
    orbitNormal = scale(orbitNormal, -1);
    arrivalTangential = scale(arrivalTangential, -1);
  }

  const departureRadial = scale(arrivalRadial, -1);
  const departureTangential = scale(arrivalTangential, -1);
  const arrivalRadius = magnitude(targetArrivalState.positionMeters);
  const semiMajorAxis = (parkingRadius + arrivalRadius) / 2;
  const raisingTransfer = arrivalRadius >= parkingRadius;
  const eccentricity =
    Math.abs(arrivalRadius - parkingRadius) /
    (arrivalRadius + parkingRadius);
  const xAxis = raisingTransfer ? departureRadial : arrivalRadial;
  const yAxis = raisingTransfer ? departureTangential : arrivalTangential;
  const initialMeanAnomaly = raisingTransfer ? 0 : Math.PI;
  const meanMotion = Math.sqrt(
    EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / semiMajorAxis ** 3
  );
  const semiMinorAxisFactor = Math.sqrt(1 - eccentricity ** 2);

  return Array.from({ length: TRANSFER_SAMPLE_COUNT }, (_, index) => {
    const elapsedSeconds = (durationSeconds * index) / (TRANSFER_SAMPLE_COUNT - 1);
    const meanAnomaly = initialMeanAnomaly + meanMotion * elapsedSeconds;
    const eccentricAnomaly = solveKeplerEquation(meanAnomaly, eccentricity);
    const cosE = Math.cos(eccentricAnomaly);
    const sinE = Math.sin(eccentricAnomaly);
    const radiusFactor = 1 - eccentricity * cosE;
    const x = semiMajorAxis * (cosE - eccentricity);
    const y = semiMajorAxis * semiMinorAxisFactor * sinE;
    const eccentricAnomalyRate = meanMotion / radiusFactor;
    const velocityX = -semiMajorAxis * sinE * eccentricAnomalyRate;
    const velocityY =
      semiMajorAxis * semiMinorAxisFactor * cosE * eccentricAnomalyRate;

    return {
      label:
        index === 0
          ? "Parking-orbit departure burn"
          : index === TRANSFER_SAMPLE_COUNT - 1
            ? "ISS intercept"
            : "Two-body transfer",
      elapsedSeconds,
      timestampIso: new Date(departure.getTime() + elapsedSeconds * 1_000).toISOString(),
      referenceFrame: "TEME",
      positionMeters: combineBasis(xAxis, x, yAxis, y),
      velocityMetersPerSecond: combineBasis(
        xAxis,
        velocityX,
        yAxis,
        velocityY
      ),
      massKilograms: null,
      properAccelerationMetersPerSecondSquared: null
    };
  });
}

function combineBasis(
  xAxis: Vector3Meters,
  xValue: number,
  yAxis: Vector3Meters,
  yValue: number
): Vector3Meters {
  return {
    x: xAxis.x * xValue + yAxis.x * yValue,
    y: xAxis.y * xValue + yAxis.y * yValue,
    z: xAxis.z * xValue + yAxis.z * yValue
  };
}

function getHohmannHalfPeriod(startRadius: number, endRadius: number): number {
  return calculateHohmannTransfer(
    EARTH_CENTRAL_BODY,
    startRadius,
    endRadius
  ).durationSeconds;
}

function createMetrics(
  durationSeconds: number,
  distanceMeters: number,
  impulsiveManeuversMetersPerSecond: number
): RouteMetrics {
  return {
    durationSeconds,
    distanceMeters,
    ascentDeliveredMetersPerSecond: 0,
    impulsiveManeuversMetersPerSecond,
    totalModeledMetersPerSecond: impulsiveManeuversMetersPerSecond,
    deltaVMetersPerSecond: impulsiveManeuversMetersPerSecond,
    ascentPropellantKilograms: 0,
    propellantKilograms: null,
    peakProperAccelerationG: null
  };
}

function parseDate(value: string): Date {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid departure time: ${value}`);
  }

  return date;
}

function assertSynchronizedRendezvous(
  rendezvous: ParkingRendezvousSolution,
  requestDeparture: Date
): void {
  if (
    rendezvous.departureState.referenceFrame !== "TEME" ||
    rendezvous.targetArrivalState.referenceFrame !== "TEME"
  ) {
    throw new RangeError(
      "Rendezvous departure and arrival states must use the TEME reference frame."
    );
  }

  if (
    !(rendezvous.transferDeparture instanceof Date) ||
    !Number.isFinite(rendezvous.transferDeparture.getTime())
  ) {
    throw new RangeError("Rendezvous transfer departure must be a valid date.");
  }

  if (
    !Number.isFinite(rendezvous.transferDurationSeconds) ||
    rendezvous.transferDurationSeconds <= 0
  ) {
    throw new RangeError(
      "Rendezvous transfer duration must be positive and finite."
    );
  }

  const transferDepartureMilliseconds = rendezvous.transferDeparture.getTime();
  const departureStateMilliseconds = parseStateTimestamp(
    rendezvous.departureState.timestampIso,
    "Rendezvous departure state"
  );
  const targetArrivalMilliseconds = parseStateTimestamp(
    rendezvous.targetArrivalState.timestampIso,
    "Rendezvous target-arrival state"
  );
  const expectedArrivalMilliseconds = new Date(
    transferDepartureMilliseconds +
      rendezvous.transferDurationSeconds * 1_000
  ).getTime();

  if (
    requestDeparture.getTime() !== transferDepartureMilliseconds ||
    departureStateMilliseconds !== transferDepartureMilliseconds
  ) {
    throw new RangeError(
      "Request departure, rendezvous transfer departure, and departure-state timestamp must match."
    );
  }

  if (targetArrivalMilliseconds !== expectedArrivalMilliseconds) {
    throw new RangeError(
      "Rendezvous target-arrival timestamp must equal departure plus transfer duration."
    );
  }
}

function parseStateTimestamp(timestampIso: string, label: string): number {
  const milliseconds = new Date(timestampIso).getTime();

  if (!Number.isFinite(milliseconds)) {
    throw new RangeError(`${label} timestamp must be valid.`);
  }

  return milliseconds;
}

function normalizeOmmEpoch(value: string): string {
  return new Date(value.endsWith("Z") ? value : `${value}Z`).toISOString();
}

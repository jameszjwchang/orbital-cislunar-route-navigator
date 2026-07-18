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
  parkingRadiusOverrideMeters?: number
): RouteResult {
  const departure = parseDate(request.departureTimeIso);
  const parkingRadius = parkingRadiusOverrideMeters ??
    EARTH_RADIUS_METERS + request.launchParameters.targetParkingAltitudeMeters;
  const { transferDurationSeconds, targetArrivalState } = solveIdealIssTransferTiming(
    omm,
    departure,
    parkingRadius
  );
  const transferAssumptions = createTransferAssumptions(parkingRadius);

  const transferTrajectory = sampleCoplanarTransfer(
    departure,
    parkingRadius,
    targetArrivalState,
    transferDurationSeconds
  );
  const transferStart = transferTrajectory[0];
  const transferEnd = transferTrajectory[transferTrajectory.length - 1];
  const circularParkingSpeed = Math.sqrt(
    EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / parkingRadius
  );
  const departureBurn = Math.abs(
    magnitude(transferStart.velocityMetersPerSecond) - circularParkingSpeed
  );
  const insertionBurn = distance(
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
      name: "Coplanar Hohmann-style transfer",
      fidelity: "analytical",
      referenceFrame: "TEME",
      propagator: "Two-body Kepler propagation",
      forces: ["Central Earth gravity"],
      dataSource: "CelesTrak GP OMM and satellite.js SGP4 target state",
      dataEpochIso: normalizeOmmEpoch(omm.EPOCH)
    },
    trajectory: transferTrajectory,
    metrics: transferMetrics,
    assumptions: transferAssumptions.slice(0, 3)
  };
  const insertionState: TrajectoryPoint = {
    ...targetArrivalState,
    label: "ISS orbit insertion",
    elapsedSeconds: transferDurationSeconds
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
    launchSummary: null,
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

function createTransferAssumptions(parkingRadiusMeters: number): ModelAssumption[] {
  const parkingAltitude = formatAltitudeKilometers(parkingRadiusMeters);

  return [
    {
      id: "parking-orbit-start",
      title: `Starts from the ${parkingAltitude} parking orbit`,
      detail:
        "The transfer begins at an analytically selected departure point. Ground-launch routes calculate a preceding parking-orbit phasing coast.",
      consequence:
        "The transfer burn remains impulsive and does not model finite engine duration or navigation dispersions."
    },
    {
      id: "constructed-departure-phase",
      title: "Analytical departure phase",
      detail:
        "The transfer departure point is selected so the half-Hohmann arc reaches the SGP4-propagated ISS position at arrival.",
      consequence:
        "This is an educational intercept solution, not an operational rendezvous plan."
    },
    {
      id: "two-body-transfer",
      title: "Two-body impulsive transfer",
      detail:
        "The transfer uses central Earth gravity and instantaneous departure and insertion burns.",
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
    }
  ];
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
  const eccentricity = (arrivalRadius - parkingRadius) / (arrivalRadius + parkingRadius);
  const meanMotion = Math.sqrt(
    EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / semiMajorAxis ** 3
  );
  const semiMinorAxisFactor = Math.sqrt(1 - eccentricity ** 2);

  return Array.from({ length: TRANSFER_SAMPLE_COUNT }, (_, index) => {
    const elapsedSeconds = (durationSeconds * index) / (TRANSFER_SAMPLE_COUNT - 1);
    const meanAnomaly = meanMotion * elapsedSeconds;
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
      positionMeters: combineBasis(departureRadial, x, departureTangential, y),
      velocityMetersPerSecond: combineBasis(
        departureRadial,
        velocityX,
        departureTangential,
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

function solveKeplerEquation(meanAnomaly: number, eccentricity: number): number {
  let eccentricAnomaly = meanAnomaly;

  for (let iteration = 0; iteration < 12; iteration += 1) {
    const residual =
      eccentricAnomaly - eccentricity * Math.sin(eccentricAnomaly) - meanAnomaly;
    const derivative = 1 - eccentricity * Math.cos(eccentricAnomaly);
    const correction = residual / derivative;
    eccentricAnomaly -= correction;

    if (Math.abs(correction) < 1e-12) {
      break;
    }
  }

  return eccentricAnomaly;
}

function getHohmannHalfPeriod(startRadius: number, endRadius: number): number {
  const semiMajorAxis = (startRadius + endRadius) / 2;

  return (
    Math.PI *
    Math.sqrt(semiMajorAxis ** 3 / EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2)
  );
}

function createMetrics(
  durationSeconds: number,
  distanceMeters: number,
  deltaVMetersPerSecond: number
): RouteMetrics {
  return {
    durationSeconds,
    distanceMeters,
    deltaVMetersPerSecond,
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

function normalizeOmmEpoch(value: string): string {
  return new Date(value.endsWith("Z") ? value : `${value}Z`).toISOString();
}

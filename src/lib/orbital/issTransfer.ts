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
import {
  solveFiniteBurnTransfer,
  type FiniteBurnTransferSolution
} from "./finiteBurnTransfer";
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
  TransferSimulationSummary,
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
  const rendezvousSolution = rendezvous ?? createCoplanarRendezvous(
    omm,
    departure,
    parkingRadius
  );
  const { transferDurationSeconds } = rendezvousSolution;
  const transferAssumptions = createTransferAssumptions(
    parkingRadius,
    rendezvous !== undefined
  );
  const finiteTransfer = solveFiniteBurnTransfer(
    rendezvousSolution,
    request.transferVehicleParameters,
    request.launchParameters.payloadMassKilograms
  );
  const transferTrajectory = sampleFiniteTransfer(finiteTransfer);
  const insertionTrajectory = finiteTransfer.arrivalBurn.trajectory;
  const transferDistance = sumPathLength(
    transferTrajectory.map((point) => point.positionMeters)
  );
  const insertionDistance = sumPathLength(
    insertionTrajectory.map((point) => point.positionMeters)
  );
  const transferLegDurationSeconds =
    finiteTransfer.departureBurn.durationSeconds +
    finiteTransfer.coastDurationSeconds;
  const transferMetrics = createMetrics(
    transferLegDurationSeconds,
    transferDistance,
    finiteTransfer.departureBurn.deliveredDeltaVMetersPerSecond,
    finiteTransfer.departureBurn.propellantKilograms,
    finiteTransfer.departureBurn.peakProperAccelerationG
  );
  const insertionMetrics = createMetrics(
    finiteTransfer.arrivalBurn.durationSeconds,
    insertionDistance,
    finiteTransfer.arrivalBurn.deliveredDeltaVMetersPerSecond,
    finiteTransfer.arrivalBurn.propellantKilograms,
    finiteTransfer.arrivalBurn.peakProperAccelerationG
  );
  const transferLeg: MissionLeg = {
    id: "parking-orbit-to-iss-transfer",
    name: `${formatAltitudeKilometers(parkingRadius)} parking orbit to ISS intercept`,
    type: "transfer",
    model: {
      name: rendezvous
        ? "Finite-burn three-dimensional intercept"
        : "Finite-burn coplanar intercept",
      fidelity: "numerical",
      referenceFrame: "TEME",
      propagator: rendezvous
        ? "RK4 finite burns with a retargeted universal-variable Lambert coast"
        : "RK4 finite burns with a retargeted two-body coast",
      forces: ["Central Earth gravity", "Throttle-limited spacecraft thrust"],
      dataSource: "CelesTrak GP OMM and satellite.js SGP4 target state",
      dataEpochIso: normalizeOmmEpoch(omm.EPOCH)
    },
    trajectory: transferTrajectory,
    metrics: transferMetrics,
    assumptions: transferAssumptions.filter(
      (assumption) => assumption.id !== "no-docking"
    )
  };
  const insertionLeg: MissionLeg = {
    id: "iss-orbit-insertion",
    name: "ISS velocity matching burn",
    type: "orbit-insertion",
    model: {
      ...transferLeg.model,
      name: "Finite ISS velocity match"
    },
    trajectory: insertionTrajectory,
    metrics: insertionMetrics,
    assumptions: transferAssumptions.slice(2)
  };
  const issSnapshot = createIssSnapshot(omm, departure);
  const estimatedPeriodSeconds = SECONDS_PER_DAY / Number(omm.MEAN_MOTION);
  const totalMetrics = createMetrics(
    transferDurationSeconds,
    transferDistance + insertionDistance,
    finiteTransfer.departureBurn.deliveredDeltaVMetersPerSecond +
      finiteTransfer.arrivalBurn.deliveredDeltaVMetersPerSecond,
    finiteTransfer.totalPropellantKilograms,
    finiteTransfer.peakProperAccelerationG
  );
  const transferSummary = createTransferSummary(
    request,
    finiteTransfer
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
    transferSummary,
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
        "The launched payload mass becomes the transfer-vehicle wet mass; deployment dynamics and navigation dispersions are not modeled."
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
        "The impulsive solution seeds a finite-burn boundary refinement; this remains an educational intercept, not an operational rendezvous plan."
    },
    {
      id: "finite-burn-transfer",
      title: "Finite spacecraft burns and two-body coast",
      detail:
        "Constant-inertial-direction departure and velocity-matching burns are integrated with changing mass, thrust, specific impulse, and an acceleration cap. A new Lambert coast connects their propagated endpoints.",
      consequence:
        "Burn steering is simplified, while atmospheric drag, J2 during transfer, navigation errors, collision avoidance, and higher perturbations are omitted."
    },
    {
      id: "no-docking",
      title: "Orbit insertion is not docking",
      detail:
        "The second finite burn ends at the propagated ISS position and velocity at the modeled intercept time.",
      consequence:
        "Proximity operations, safety corridors, docking geometry, and crewed-flight rules are not modeled."
    },
    {
      id: "generic-transfer-vehicle",
      title: "Generic editable transfer vehicle",
      detail:
        "The payload/spacecraft wet mass, onboard propellant, thrust, specific impulse, acceleration cap, and integration step define a generic orbital stage.",
      consequence:
        "These parameters demonstrate feasibility and tradeoffs but do not represent a named certified spacecraft."
    }
  ];
}

function sampleFiniteTransfer(
  finiteTransfer: FiniteBurnTransferSolution
): TrajectoryPoint[] {
  const burnDurationSeconds =
    finiteTransfer.departureBurn.durationSeconds;
  const coast = Array.from({ length: TRANSFER_SAMPLE_COUNT }, (_, index) => {
    const elapsedSeconds =
      finiteTransfer.coastDurationSeconds * index /
      (TRANSFER_SAMPLE_COUNT - 1);
    const propagated = index === TRANSFER_SAMPLE_COUNT - 1
      ? {
          positionMeters: finiteTransfer.arrivalBurn.startState.positionMeters,
          velocityMetersPerSecond: finiteTransfer.lambert.arrivalVelocityMetersPerSecond
        }
      : propagateTwoBodyUniversal(
          finiteTransfer.departureBurn.endState.positionMeters,
          finiteTransfer.lambert.departureVelocityMetersPerSecond,
          elapsedSeconds,
          EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2
        );

    return {
      label:
        index === 0
          ? "Finite departure burn cutoff"
          : index === TRANSFER_SAMPLE_COUNT - 1
            ? "ISS velocity-matching burn start"
            : "Two-body Lambert transfer",
      elapsedSeconds: burnDurationSeconds + elapsedSeconds,
      timestampIso: index === TRANSFER_SAMPLE_COUNT - 1
        ? finiteTransfer.arrivalBurn.startState.timestampIso
        : new Date(
            new Date(finiteTransfer.departureBurn.endState.timestampIso).getTime() +
              elapsedSeconds * 1_000
          ).toISOString(),
      referenceFrame: finiteTransfer.departureBurn.endState.referenceFrame,
      positionMeters: propagated.positionMeters,
      velocityMetersPerSecond: propagated.velocityMetersPerSecond,
      massKilograms: finiteTransfer.departureBurn.finalMassKilograms,
      properAccelerationMetersPerSecondSquared: null
    };
  });

  return [
    ...finiteTransfer.departureBurn.trajectory,
    ...coast.slice(1)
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

function createCoplanarRendezvous(
  omm: IssOmmRecord,
  departure: Date,
  parkingRadiusMeters: number
): ParkingRendezvousSolution {
  const timing = solveIdealIssTransferTiming(
    omm,
    departure,
    parkingRadiusMeters
  );
  const trajectory = sampleCoplanarTransfer(
    departure,
    parkingRadiusMeters,
    timing.targetArrivalState,
    timing.transferDurationSeconds
  );
  const transferStart = trajectory[0];
  const transferEnd = trajectory[trajectory.length - 1];
  const departureState: StateVector = {
    timestampIso: transferStart.timestampIso,
    referenceFrame: transferStart.referenceFrame,
    positionMeters: transferStart.positionMeters,
    velocityMetersPerSecond: scale(
      normalize(transferStart.velocityMetersPerSecond),
      circularOrbitSpeed(EARTH_CENTRAL_BODY, parkingRadiusMeters)
    ),
    massKilograms: null,
    properAccelerationMetersPerSecondSquared: null
  };
  const departureDeltaVMetersPerSecond = distance(
    departureState.velocityMetersPerSecond,
    transferStart.velocityMetersPerSecond
  );
  const arrivalDeltaVMetersPerSecond = distance(
    transferEnd.velocityMetersPerSecond,
    timing.targetArrivalState.velocityMetersPerSecond
  );

  return {
    waitSeconds: 0,
    transferDurationSeconds: timing.transferDurationSeconds,
    transferDeparture: departure,
    departureState,
    targetArrivalState: timing.targetArrivalState,
    lambert: {
      departureVelocityMetersPerSecond: transferStart.velocityMetersPerSecond,
      arrivalVelocityMetersPerSecond: transferEnd.velocityMetersPerSecond,
      transferAngleRadians: Math.PI
    },
    departureDeltaVMetersPerSecond,
    arrivalDeltaVMetersPerSecond,
    totalDeltaVMetersPerSecond:
      departureDeltaVMetersPerSecond + arrivalDeltaVMetersPerSecond,
    transferPeriapsisAltitudeMeters:
      Math.min(
        parkingRadiusMeters,
        magnitude(timing.targetArrivalState.positionMeters)
      ) - EARTH_RADIUS_METERS,
    parkingSemiMajorAxisMeters: parkingRadiusMeters
  };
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
  finiteBurnDeliveredMetersPerSecond: number,
  spacecraftPropellantKilograms: number,
  peakProperAccelerationG: number
): RouteMetrics {
  return {
    durationSeconds,
    distanceMeters,
    ascentDeliveredMetersPerSecond: 0,
    impulsiveManeuversMetersPerSecond: 0,
    finiteBurnDeliveredMetersPerSecond,
    totalModeledMetersPerSecond: finiteBurnDeliveredMetersPerSecond,
    deltaVMetersPerSecond: finiteBurnDeliveredMetersPerSecond,
    ascentPropellantKilograms: 0,
    spacecraftPropellantKilograms,
    propellantKilograms: spacecraftPropellantKilograms,
    peakProperAccelerationG
  };
}

function createTransferSummary(
  request: RouteRequest,
  finiteTransfer: FiniteBurnTransferSolution
): TransferSimulationSummary {
  const initialMassKilograms =
    request.launchParameters.payloadMassKilograms;
  const propellantCapacityKilograms =
    request.transferVehicleParameters.propellantMassKilograms;
  const dryMassKilograms =
    initialMassKilograms - propellantCapacityKilograms;
  const propellantConsumedKilograms =
    finiteTransfer.totalPropellantKilograms;

  return {
    vehicleName: "Generic editable orbital transfer vehicle",
    initialMassKilograms,
    dryMassKilograms,
    finalMassKilograms:
      finiteTransfer.arrivalBurn.finalMassKilograms,
    propellantCapacityKilograms,
    propellantConsumedKilograms,
    propellantRemainingKilograms:
      propellantCapacityKilograms - propellantConsumedKilograms,
    departureBurnDurationSeconds:
      finiteTransfer.departureBurn.durationSeconds,
    arrivalBurnDurationSeconds:
      finiteTransfer.arrivalBurn.durationSeconds,
    peakProperAccelerationG:
      finiteTransfer.peakProperAccelerationG,
    accelerationLimitG:
      request.transferVehicleParameters.maximumProperAccelerationG,
    boundaryVelocityErrorMetersPerSecond:
      finiteTransfer.boundaryVelocityErrorMetersPerSecond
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

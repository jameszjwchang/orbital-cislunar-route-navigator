import { EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 } from "./constants";
import { solveIdealIssTransferTiming } from "./issTransfer";
import type { IssOmmRecord } from "./issEphemeris";
import type {
  MissionLeg,
  StateVector,
  TrajectoryPoint,
  Vector3Meters
} from "./types";
import {
  add,
  cross,
  dot,
  magnitude,
  normalize,
  scale,
  subtract
} from "./vectors";

const SECONDS_PER_DAY = 86_400;
const MAXIMUM_PHASING_SECONDS = 72 * 60 * 60;
const SEARCH_SAMPLE_COUNT = 256;
const REFINEMENT_ITERATIONS = 36;
const MAXIMUM_TRAJECTORY_SAMPLES = 1_500;
const TRAJECTORY_SAMPLE_INTERVAL_SECONDS = 120;

export interface ParkingOrbitPhasingResult {
  leg: MissionLeg;
  transferDeparture: Date;
  parkingRadiusMeters: number;
  alignmentErrorRadians: number;
}

interface ParkingOrbitBasis {
  radial: Vector3Meters;
  tangential: Vector3Meters;
  normal: Vector3Meters;
  radiusMeters: number;
  meanMotionRadiansPerSecond: number;
  circularSpeedMetersPerSecond: number;
}

export function buildParkingOrbitPhasingLeg(
  omm: IssOmmRecord,
  insertionState: StateVector
): ParkingOrbitPhasingResult {
  const insertion = new Date(insertionState.timestampIso);
  const basis = createParkingOrbitBasis(insertionState);
  const searchDurationSeconds = getSearchDurationSeconds(omm, basis);
  const alignment = findBestAlignment(
    omm,
    insertion,
    basis,
    searchDurationSeconds
  );
  const trajectory = sampleParkingOrbit(
    insertionState,
    basis,
    alignment.waitSeconds
  );
  const transferDeparture = new Date(
    insertion.getTime() + alignment.waitSeconds * 1_000
  );
  const alignmentErrorDegrees = alignment.errorRadians * 180 / Math.PI;

  return {
    transferDeparture,
    parkingRadiusMeters: basis.radiusMeters,
    alignmentErrorRadians: alignment.errorRadians,
    leg: {
      id: "parking-orbit-phasing-coast",
      name: "Parking-orbit phasing coast",
      type: "parking-orbit-coast",
      model: {
        name: "Circular two-body relative phasing",
        fidelity: "analytical",
        referenceFrame: "TEME",
        propagator: "Circular Kepler propagation with SGP4 target timing",
        forces: ["Central Earth gravity"],
        dataSource: "CelesTrak GP OMM and satellite.js SGP4 target state",
        dataEpochIso: normalizeOmmEpoch(omm.EPOCH)
      },
      trajectory,
      metrics: {
        durationSeconds: alignment.waitSeconds,
        distanceMeters:
          basis.circularSpeedMetersPerSecond * alignment.waitSeconds,
        deltaVMetersPerSecond: 0,
        propellantKilograms: 0,
        peakProperAccelerationG: null
      },
      assumptions: [
        {
          id: "analytical-parking-phasing",
          title: "Parking-orbit phasing time is included",
          detail:
            "The coast duration is solved from the achieved insertion phase, circular parking-orbit motion, and the moving SGP4 ISS target before the ideal transfer begins.",
          consequence:
            "The reported modeled segment time now includes this passive coast. It is not a launch-to-docking mission duration."
        },
        {
          id: "circular-parking-orbit",
          title: "Circular two-body parking orbit",
          detail:
            "The achieved insertion position defines a circular parking orbit in the achieved orbital plane, with central Earth gravity only.",
          consequence:
            "Small insertion eccentricity, J2, drag, correction burns, and operational trajectory constraints are omitted."
        },
        {
          id: "in-plane-phasing-only",
          title: "In-plane phasing estimate",
          detail:
            `The selected passive-coast opportunity aligns the in-plane departure phase to within ${alignmentErrorDegrees.toFixed(4)} degrees in the analytical model.`,
          consequence:
            "Residual plane error, collision avoidance, navigation uncertainty, and proximity-operations targeting remain outside this model."
        }
      ]
    }
  };
}

function createParkingOrbitBasis(state: StateVector): ParkingOrbitBasis {
  const radiusMeters = magnitude(state.positionMeters);
  const radial = normalize(state.positionMeters);
  let normal = normalize(
    cross(state.positionMeters, state.velocityMetersPerSecond)
  );
  let tangential = normalize(cross(normal, radial));

  if (dot(tangential, state.velocityMetersPerSecond) < 0) {
    normal = scale(normal, -1);
    tangential = scale(tangential, -1);
  }

  const meanMotionRadiansPerSecond = Math.sqrt(
    EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / radiusMeters ** 3
  );

  return {
    radial,
    tangential,
    normal,
    radiusMeters,
    meanMotionRadiansPerSecond,
    circularSpeedMetersPerSecond: Math.sqrt(
      EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / radiusMeters
    )
  };
}

function getSearchDurationSeconds(
  omm: IssOmmRecord,
  basis: ParkingOrbitBasis
): number {
  const targetMeanMotionRadiansPerSecond =
    Number(omm.MEAN_MOTION) * 2 * Math.PI / SECONDS_PER_DAY;
  const relativeMeanMotion = Math.abs(
    basis.meanMotionRadiansPerSecond - targetMeanMotionRadiansPerSecond
  );
  const parkingPeriodSeconds =
    2 * Math.PI / basis.meanMotionRadiansPerSecond;
  const relativePeriodSeconds = relativeMeanMotion > 1e-10
    ? 2 * Math.PI / relativeMeanMotion
    : MAXIMUM_PHASING_SECONDS;

  return Math.min(
    MAXIMUM_PHASING_SECONDS,
    Math.max(parkingPeriodSeconds, relativePeriodSeconds * 1.05)
  );
}

function findBestAlignment(
  omm: IssOmmRecord,
  insertion: Date,
  basis: ParkingOrbitBasis,
  searchDurationSeconds: number
): { waitSeconds: number; errorRadians: number } {
  const searchStepSeconds = searchDurationSeconds / SEARCH_SAMPLE_COUNT;
  let bestWaitSeconds = 0;
  let bestErrorRadians = getAlignmentError(omm, insertion, basis, 0);

  for (let index = 1; index <= SEARCH_SAMPLE_COUNT; index += 1) {
    const waitSeconds = searchStepSeconds * index;
    const errorRadians = getAlignmentError(
      omm,
      insertion,
      basis,
      waitSeconds
    );

    if (errorRadians < bestErrorRadians) {
      bestWaitSeconds = waitSeconds;
      bestErrorRadians = errorRadians;
    }
  }

  let left = Math.max(0, bestWaitSeconds - searchStepSeconds);
  let right = Math.min(
    searchDurationSeconds,
    bestWaitSeconds + searchStepSeconds
  );

  for (let iteration = 0; iteration < REFINEMENT_ITERATIONS; iteration += 1) {
    const first = left + (right - left) / 3;
    const second = right - (right - left) / 3;
    const firstError = getAlignmentError(omm, insertion, basis, first);
    const secondError = getAlignmentError(omm, insertion, basis, second);

    if (firstError <= secondError) {
      right = second;
    } else {
      left = first;
    }
  }

  const waitSeconds = (left + right) / 2;

  return {
    waitSeconds,
    errorRadians: getAlignmentError(omm, insertion, basis, waitSeconds)
  };
}

function getAlignmentError(
  omm: IssOmmRecord,
  insertion: Date,
  basis: ParkingOrbitBasis,
  waitSeconds: number
): number {
  const transferDeparture = new Date(
    insertion.getTime() + waitSeconds * 1_000
  );
  const { targetArrivalState } = solveIdealIssTransferTiming(
    omm,
    transferDeparture,
    basis.radiusMeters
  );
  const desiredDepartureRadial = scale(
    normalize(targetArrivalState.positionMeters),
    -1
  );
  const projectedDepartureRadial = subtract(
    desiredDepartureRadial,
    scale(basis.normal, dot(desiredDepartureRadial, basis.normal))
  );

  if (magnitude(projectedDepartureRadial) < 1e-9) {
    return Math.PI;
  }

  const chaserRadial = getCircularRadial(basis, waitSeconds);
  const targetRadial = normalize(projectedDepartureRadial);

  return Math.acos(clamp(dot(chaserRadial, targetRadial), -1, 1));
}

function sampleParkingOrbit(
  insertionState: StateVector,
  basis: ParkingOrbitBasis,
  durationSeconds: number
): TrajectoryPoint[] {
  const insertionTime = new Date(insertionState.timestampIso);
  const sampleCount = Math.min(
    MAXIMUM_TRAJECTORY_SAMPLES,
    Math.max(
      2,
      Math.ceil(durationSeconds / TRAJECTORY_SAMPLE_INTERVAL_SECONDS) + 1
    )
  );

  return Array.from({ length: sampleCount }, (_, index) => {
    const elapsedSeconds = durationSeconds * index / (sampleCount - 1);
    const radial = getCircularRadial(basis, elapsedSeconds);
    const tangential = getCircularTangential(basis, elapsedSeconds);

    return {
      label:
        index === 0
          ? "Parking-orbit insertion"
          : index === sampleCount - 1
            ? "Ideal transfer departure opportunity"
            : "Parking-orbit phasing coast",
      elapsedSeconds,
      timestampIso: new Date(
        insertionTime.getTime() + elapsedSeconds * 1_000
      ).toISOString(),
      referenceFrame: insertionState.referenceFrame,
      positionMeters: scale(radial, basis.radiusMeters),
      velocityMetersPerSecond: scale(
        tangential,
        basis.circularSpeedMetersPerSecond
      ),
      massKilograms: insertionState.massKilograms,
      properAccelerationMetersPerSecondSquared: null
    };
  });
}

function getCircularRadial(
  basis: ParkingOrbitBasis,
  elapsedSeconds: number
): Vector3Meters {
  const angle = basis.meanMotionRadiansPerSecond * elapsedSeconds;

  return add(
    scale(basis.radial, Math.cos(angle)),
    scale(basis.tangential, Math.sin(angle))
  );
}

function getCircularTangential(
  basis: ParkingOrbitBasis,
  elapsedSeconds: number
): Vector3Meters {
  const angle = basis.meanMotionRadiansPerSecond * elapsedSeconds;

  return add(
    scale(basis.radial, -Math.sin(angle)),
    scale(basis.tangential, Math.cos(angle))
  );
}

function normalizeOmmEpoch(value: string): string {
  return new Date(value.endsWith("Z") ? value : `${value}Z`).toISOString();
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

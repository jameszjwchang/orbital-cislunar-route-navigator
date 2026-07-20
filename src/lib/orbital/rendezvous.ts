import {
  EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  EARTH_RADIUS_METERS
} from "./constants";
import {
  EARTH_OBLATE_GRAVITY_MODEL,
  propagateOblateGravityRk4,
} from "./gravity";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import {
  LambertNoSolutionError,
  solveLambertUniversal,
  type LambertSolution
} from "./lambert";
import {
  EARTH_CENTRAL_BODY,
  cartesianStateToClassicalElements,
  circularOrbitPeriod
} from "./physicsKernel";
import type { RendezvousProfileMode, StateVector } from "./types";
import { cross, distance, normalize } from "./vectors";

const SECONDS_PER_DAY = 86_400;
const MAXIMUM_WAIT_SECONDS = 72 * 60 * 60;
const WAIT_GRID_INTERVALS = 128;
const MINIMUM_TRANSFER_SECONDS = 30 * 60;
const MAXIMUM_TRANSFER_SECONDS = 90 * 60;
const TRANSFER_GRID_INTERVALS = 10;
const LOCAL_REFINEMENT_ITERATIONS = 16;
const MINIMUM_TRANSFER_PERIAPSIS_ALTITUDE_METERS = 180_000;
const COAST_INTEGRATION_STEP_SECONDS = 30;
const FASTEST_DELTA_V_MARGIN_METERS_PER_SECOND = 300;
const BALANCED_DELTA_V_MARGIN_METERS_PER_SECOND = 150;
const BALANCED_TIME_EQUIVALENT_METERS_PER_SECOND_PER_HOUR = 12;

export const RENDEZVOUS_PROFILE_MODES = [
  "fastest",
  "balanced",
  "minimum-fuel"
] as const satisfies readonly RendezvousProfileMode[];

export interface ParkingRendezvousSolution {
  waitSeconds: number;
  transferDurationSeconds: number;
  transferDeparture: Date;
  departureState: StateVector;
  targetArrivalState: StateVector;
  lambert: LambertSolution;
  departureDeltaVMetersPerSecond: number;
  arrivalDeltaVMetersPerSecond: number;
  totalDeltaVMetersPerSecond: number;
  transferPeriapsisAltitudeMeters: number;
  parkingSemiMajorAxisMeters: number;
}

interface RendezvousCandidate extends ParkingRendezvousSolution {
  score: number;
}

export interface ParkingRendezvousProfileSearch {
  /** All admissible samples shared by the three objective rankings. */
  candidates: ParkingRendezvousSolution[];
  solutions: Record<RendezvousProfileMode, ParkingRendezvousSolution>;
  /** Number of admissible trajectories retained in the shared candidate catalog. */
  candidateCount: number;
  /** Number of unique coast/transfer grid points evaluated, including rejections. */
  evaluatedPointCount: number;
}

export interface RendezvousSearchConstraints {
  maximumTotalDeltaVMetersPerSecond?: number;
}

export class RendezvousCandidateNotFoundError extends Error {
  constructor(message =
    "No parking-orbit rendezvous candidate satisfied the transfer-periapsis constraint.") {
    super(message);
    this.name = "RendezvousCandidateNotFoundError";
  }
}

/**
 * Jointly searches parking-orbit coast time and Lambert time of flight. The
 * chaser is propagated with central gravity and J2 while the ISS remains on its
 * SGP4 ephemeris. This avoids the position teleport produced by projecting an
 * ISS departure phase into a different, fixed parking-orbit plane.
 */
export function solveParkingOrbitRendezvous(
  omm: IssOmmRecord,
  insertionState: StateVector,
  mode: RendezvousProfileMode = "minimum-fuel",
  constraints: RendezvousSearchConstraints = {}
): ParkingRendezvousSolution {
  return solveParkingOrbitRendezvousProfiles(
    omm,
    insertionState,
    constraints
  ).solutions[mode];
}

/**
 * Builds one shared catalog of sampled coast-and-transfer candidates, then
 * scores that same population for every supported rendezvous objective.
 * Mode-specific local refinements add their samples back to the shared catalog
 * before the final winners are selected.
 */
export function solveParkingOrbitRendezvousProfiles(
  omm: IssOmmRecord,
  insertionState: StateVector,
  constraints: RendezvousSearchConstraints = {}
): ParkingRendezvousProfileSearch {
  assertTemeState(insertionState, "Insertion state");
  const insertionTime = parseTimestamp(insertionState.timestampIso);
  const parkingElements = cartesianStateToClassicalElements(EARTH_CENTRAL_BODY, {
    positionMeters: insertionState.positionMeters,
    velocityMetersPerSecond: insertionState.velocityMetersPerSecond
  });

  if (
    !Number.isFinite(parkingElements.semiMajorAxisMeters) ||
    parkingElements.eccentricity >= 1 ||
    parkingElements.semiMajorAxisMeters <= EARTH_RADIUS_METERS
  ) {
    throw new RangeError("Insertion state does not describe a bound parking orbit.");
  }

  if (parkingElements.periapsisRadiusMeters <= EARTH_RADIUS_METERS) {
    throw new RangeError(
      "Insertion state's osculating periapsis intersects the Earth."
    );
  }

  const searchDurationSeconds = getSearchDurationSeconds(
    omm,
    parkingElements.semiMajorAxisMeters
  );
  const waitStep = searchDurationSeconds / WAIT_GRID_INTERVALS;
  const transferStep =
    (MAXIMUM_TRANSFER_SECONDS - MINIMUM_TRANSFER_SECONDS) /
    TRANSFER_GRID_INTERVALS;
  const sampledCandidates = new Map<string, RendezvousCandidate | null>();

  const sampleCandidate = (
    waitSeconds: number,
    transferDurationSeconds: number,
    departureState?: StateVector
  ): RendezvousCandidate | null => {
    const key = getCandidateKey(waitSeconds, transferDurationSeconds);
    if (sampledCandidates.has(key)) {
      return sampledCandidates.get(key) ?? null;
    }

    const candidate = evaluateCandidate(
      omm,
      insertionTime,
      departureState ?? propagateParkingState(
        insertionState,
        insertionTime,
        waitSeconds
      ),
      waitSeconds,
      transferDurationSeconds,
      parkingElements.semiMajorAxisMeters
    );
    sampledCandidates.set(key, candidate);
    return candidate;
  };

  for (let waitIndex = 0; waitIndex <= WAIT_GRID_INTERVALS; waitIndex += 1) {
    const waitSeconds = waitIndex * waitStep;
    const departureState = propagateParkingState(
      insertionState,
      insertionTime,
      waitSeconds
    );

    for (
      let transferIndex = 0;
      transferIndex <= TRANSFER_GRID_INTERVALS;
      transferIndex += 1
    ) {
      const transferDurationSeconds =
        MINIMUM_TRANSFER_SECONDS + transferIndex * transferStep;
      sampleCandidate(
        waitSeconds,
        transferDurationSeconds,
        departureState
      );
    }
  }

  const coarseCandidates = getAdmissibleCandidates(
    sampledCandidates,
    constraints
  );

  if (coarseCandidates.length === 0) {
    throw new RendezvousCandidateNotFoundError();
  }

  const minimumFuelCandidate = coarseCandidates.reduce<RendezvousCandidate | null>(
    (best, candidate) => chooseBetter(
      best,
      rankCandidate(candidate, "minimum-fuel", candidate.totalDeltaVMetersPerSecond)
    ),
    null
  );
  if (!minimumFuelCandidate) {
    throw new RendezvousCandidateNotFoundError();
  }
  const minimumFuelDeltaVMetersPerSecond =
    minimumFuelCandidate.totalDeltaVMetersPerSecond;

  // Refine each objective from the same coarse population. The order lets the
  // fuel-focused basin enrich the catalog before the constrained objectives.
  for (const profileMode of [
    "minimum-fuel",
    "fastest",
    "balanced"
  ] as const satisfies readonly RendezvousProfileMode[]) {
    const seed = selectBestCandidate(
      getAdmissibleCandidates(sampledCandidates, constraints),
      profileMode,
      minimumFuelDeltaVMetersPerSecond
    ) ?? minimumFuelCandidate;
    refineCandidate(
      seed,
      profileMode,
      minimumFuelDeltaVMetersPerSecond,
      searchDurationSeconds,
      waitStep,
      transferStep,
      insertionState,
      insertionTime,
      sampleCandidate
    );
  }

  const finalCandidates = getAdmissibleCandidates(
    sampledCandidates,
    constraints
  );
  const solutions = {} as Record<
    RendezvousProfileMode,
    ParkingRendezvousSolution
  >;

  for (const profileMode of RENDEZVOUS_PROFILE_MODES) {
    const winner = selectBestCandidate(
      finalCandidates,
      profileMode,
      minimumFuelDeltaVMetersPerSecond
    ) ?? minimumFuelCandidate;
    solutions[profileMode] = toParkingRendezvousSolution(winner);
  }

  return {
    candidates: finalCandidates.map(toParkingRendezvousSolution),
    solutions,
    candidateCount: finalCandidates.length,
    evaluatedPointCount: sampledCandidates.size
  };
}

function toParkingRendezvousSolution(
  candidate: RendezvousCandidate
): ParkingRendezvousSolution {
  const { score: _score, ...solution } = candidate;
  return solution;
}

export function propagateParkingState(
  insertionState: StateVector,
  insertionTime: Date,
  elapsedSeconds: number
): StateVector {
  assertTemeState(insertionState, "Parking state");
  const stateEpoch = parseTimestamp(insertionState.timestampIso);

  if (
    !Number.isFinite(insertionTime.getTime()) ||
    insertionTime.getTime() !== stateEpoch.getTime()
  ) {
    throw new RangeError(
      "Parking-state timestamp must match the supplied propagation epoch."
    );
  }

  const propagated = propagateOblateGravityRk4(
    {
      positionMeters: insertionState.positionMeters,
      velocityMetersPerSecond: insertionState.velocityMetersPerSecond
    },
    elapsedSeconds,
    EARTH_OBLATE_GRAVITY_MODEL,
    COAST_INTEGRATION_STEP_SECONDS
  );

  return {
    timestampIso: new Date(
      insertionTime.getTime() + elapsedSeconds * 1_000
    ).toISOString(),
    referenceFrame: insertionState.referenceFrame,
    positionMeters: propagated.positionMeters,
    velocityMetersPerSecond: propagated.velocityMetersPerSecond,
    massKilograms: insertionState.massKilograms,
    properAccelerationMetersPerSecondSquared: null
  };
}

function evaluateCandidate(
  omm: IssOmmRecord,
  insertionTime: Date,
  departureState: StateVector,
  waitSeconds: number,
  transferDurationSeconds: number,
  parkingSemiMajorAxisMeters: number
): RendezvousCandidate | null {
  try {
    const transferDeparture = new Date(
      insertionTime.getTime() + waitSeconds * 1_000
    );
    const arrivalTime = new Date(
      transferDeparture.getTime() + transferDurationSeconds * 1_000
    );
    const targetArrivalState = propagateIssState(omm, arrivalTime);
    const departureNormal = normalize(
      cross(
        departureState.positionMeters,
        departureState.velocityMetersPerSecond
      )
    );
    const lambert = solveLambertUniversal(
      departureState.positionMeters,
      targetArrivalState.positionMeters,
      transferDurationSeconds,
      EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
      departureNormal
    );
    const transferElements = cartesianStateToClassicalElements(
      EARTH_CENTRAL_BODY,
      {
        positionMeters: departureState.positionMeters,
        velocityMetersPerSecond: lambert.departureVelocityMetersPerSecond
      }
    );
    const transferPeriapsisAltitudeMeters =
      transferElements.periapsisRadiusMeters - EARTH_RADIUS_METERS;

    if (
      !Number.isFinite(transferPeriapsisAltitudeMeters) ||
      transferPeriapsisAltitudeMeters <
        MINIMUM_TRANSFER_PERIAPSIS_ALTITUDE_METERS
    ) {
      return null;
    }

    const departureDeltaVMetersPerSecond = distance(
      departureState.velocityMetersPerSecond,
      lambert.departureVelocityMetersPerSecond
    );
    const arrivalDeltaVMetersPerSecond = distance(
      lambert.arrivalVelocityMetersPerSecond,
      targetArrivalState.velocityMetersPerSecond
    );
    const totalDeltaVMetersPerSecond =
      departureDeltaVMetersPerSecond + arrivalDeltaVMetersPerSecond;

    if (!Number.isFinite(totalDeltaVMetersPerSecond)) {
      return null;
    }

    return {
      score: totalDeltaVMetersPerSecond,
      waitSeconds,
      transferDurationSeconds,
      transferDeparture,
      departureState,
      targetArrivalState,
      lambert,
      departureDeltaVMetersPerSecond,
      arrivalDeltaVMetersPerSecond,
      totalDeltaVMetersPerSecond,
      transferPeriapsisAltitudeMeters,
      parkingSemiMajorAxisMeters
    };
  } catch (error) {
    if (error instanceof LambertNoSolutionError) {
      return null;
    }

    throw error;
  }
}

function getCandidateKey(
  waitSeconds: number,
  transferDurationSeconds: number
): string {
  return `${waitSeconds.toFixed(9)}:${transferDurationSeconds.toFixed(9)}`;
}

function getAdmissibleCandidates(
  sampledCandidates: Map<string, RendezvousCandidate | null>,
  constraints: RendezvousSearchConstraints
): RendezvousCandidate[] {
  return [...sampledCandidates.values()].filter(
    (candidate): candidate is RendezvousCandidate =>
      candidate !== null &&
      (
        constraints.maximumTotalDeltaVMetersPerSecond === undefined ||
        candidate.totalDeltaVMetersPerSecond <=
          constraints.maximumTotalDeltaVMetersPerSecond
      )
  );
}

function selectBestCandidate(
  candidates: RendezvousCandidate[],
  mode: RendezvousProfileMode,
  minimumFuelDeltaVMetersPerSecond: number
): RendezvousCandidate | null {
  return candidates.reduce<RendezvousCandidate | null>(
    (current, candidate) => chooseBetter(
      current,
      rankCandidate(candidate, mode, minimumFuelDeltaVMetersPerSecond)
    ),
    null
  );
}

function refineCandidate(
  seed: RendezvousCandidate,
  mode: RendezvousProfileMode,
  minimumFuelDeltaVMetersPerSecond: number,
  searchDurationSeconds: number,
  initialWaitRadius: number,
  initialTransferRadius: number,
  insertionState: StateVector,
  insertionTime: Date,
  sampleCandidate: (
    waitSeconds: number,
    transferDurationSeconds: number,
    departureState?: StateVector
  ) => RendezvousCandidate | null
): RendezvousCandidate {
  let currentBest = seed;
  let waitRadius = initialWaitRadius;
  let transferRadius = initialTransferRadius;

  for (
    let iteration = 0;
    iteration < LOCAL_REFINEMENT_ITERATIONS;
    iteration += 1
  ) {
    let refinedBest = currentBest;

    for (const waitOffset of [-1, 0, 1]) {
      const waitSeconds = clamp(
        currentBest.waitSeconds + waitOffset * waitRadius,
        0,
        searchDurationSeconds
      );
      const departureState = propagateParkingState(
        insertionState,
        insertionTime,
        waitSeconds
      );

      for (const transferOffset of [-1, 0, 1]) {
        const transferDurationSeconds = clamp(
          currentBest.transferDurationSeconds + transferOffset * transferRadius,
          MINIMUM_TRANSFER_SECONDS,
          MAXIMUM_TRANSFER_SECONDS
        );
        const candidate = sampleCandidate(
          waitSeconds,
          transferDurationSeconds,
          departureState
        );
        refinedBest = chooseBetter(
          refinedBest,
          candidate
            ? rankCandidate(
                candidate,
                mode,
                minimumFuelDeltaVMetersPerSecond
              )
            : null
        ) ?? refinedBest;
      }
    }

    currentBest = refinedBest;
    waitRadius *= 0.55;
    transferRadius *= 0.55;
  }

  return currentBest;
}

function chooseBetter(
  current: RendezvousCandidate | null,
  candidate: RendezvousCandidate | null
): RendezvousCandidate | null {
  if (!candidate) return current;
  if (!current) return candidate;

  if (candidate.score < current.score - 1e-6) {
    return candidate;
  }

  if (
    Math.abs(candidate.score - current.score) <= 1e-6 &&
    candidate.totalDeltaVMetersPerSecond <
      current.totalDeltaVMetersPerSecond - 1e-6
  ) {
    return candidate;
  }

  if (
    Math.abs(candidate.score - current.score) <= 1e-6 &&
    Math.abs(
      candidate.totalDeltaVMetersPerSecond -
        current.totalDeltaVMetersPerSecond
    ) <= 1e-6 &&
    candidate.waitSeconds + candidate.transferDurationSeconds <
      current.waitSeconds + current.transferDurationSeconds
  ) {
    return candidate;
  }

  return current;
}

function rankCandidate(
  candidate: RendezvousCandidate,
  mode: RendezvousProfileMode,
  minimumFuelDeltaVMetersPerSecond: number
): RendezvousCandidate | null {
  const elapsedSeconds =
    candidate.waitSeconds + candidate.transferDurationSeconds;

  if (mode === "fastest") {
    if (
      candidate.totalDeltaVMetersPerSecond >
      minimumFuelDeltaVMetersPerSecond +
        FASTEST_DELTA_V_MARGIN_METERS_PER_SECOND
    ) {
      return null;
    }

    return { ...candidate, score: elapsedSeconds };
  }

  if (mode === "balanced") {
    if (
      candidate.totalDeltaVMetersPerSecond >
      minimumFuelDeltaVMetersPerSecond +
        BALANCED_DELTA_V_MARGIN_METERS_PER_SECOND
    ) {
      return null;
    }

    return {
      ...candidate,
      score:
        candidate.totalDeltaVMetersPerSecond +
        BALANCED_TIME_EQUIVALENT_METERS_PER_SECOND_PER_HOUR *
          (elapsedSeconds / 3_600)
    };
  }

  return {
    ...candidate,
    score: candidate.totalDeltaVMetersPerSecond
  };
}

function getSearchDurationSeconds(
  omm: IssOmmRecord,
  parkingSemiMajorAxisMeters: number
): number {
  const parkingPeriod = circularOrbitPeriod(
    EARTH_CENTRAL_BODY,
    parkingSemiMajorAxisMeters
  );
  const parkingMeanMotion = 2 * Math.PI / parkingPeriod;
  const targetMeanMotionRevolutionsPerDay = Number(omm.MEAN_MOTION);

  if (
    !Number.isFinite(targetMeanMotionRevolutionsPerDay) ||
    targetMeanMotionRevolutionsPerDay <= 0
  ) {
    throw new RangeError("ISS OMM mean motion must be positive and finite.");
  }

  const targetMeanMotion =
    targetMeanMotionRevolutionsPerDay * 2 * Math.PI / SECONDS_PER_DAY;
  const relativeMeanMotion = Math.abs(parkingMeanMotion - targetMeanMotion);
  const relativePeriod = relativeMeanMotion > 1e-10
    ? 2 * Math.PI / relativeMeanMotion
    : MAXIMUM_WAIT_SECONDS;
  return Math.min(
    MAXIMUM_WAIT_SECONDS,
    Math.max(parkingPeriod, relativePeriod * 1.05)
  );
}

function parseTimestamp(timestampIso: string): Date {
  const date = new Date(timestampIso);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid insertion timestamp: ${timestampIso}`);
  }
  return date;
}

function assertTemeState(state: StateVector, label: string): void {
  if (state.referenceFrame !== "TEME") {
    throw new RangeError(`${label} must use the TEME reference frame.`);
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

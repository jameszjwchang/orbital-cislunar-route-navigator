import { EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 } from "./constants";
import { centralGravityAcceleration } from "./gravity";
import { solveLambertUniversal, type LambertSolution } from "./lambert";
import { STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED as STANDARD_GRAVITY } from "./physicsKernel";
import type { ParkingRendezvousSolution } from "./rendezvous";
import type {
  StateVector,
  TrajectoryPoint,
  TransferVehicleParameters,
  Vector3Meters
} from "./types";
import {
  add,
  cross,
  magnitude,
  normalize,
  scale,
  subtract
} from "./vectors";

const MAXIMUM_TARGETING_ITERATIONS = 24;
const TARGETING_DAMPING = 0.8;
const TARGETING_TOLERANCE_METERS_PER_SECOND = 0.02;
const MAXIMUM_ACCEPTED_ERROR_METERS_PER_SECOND = 0.25;
const BURN_TRAJECTORY_SAMPLE_SECONDS = 1;

interface NumericBurnState {
  positionMeters: Vector3Meters;
  velocityMetersPerSecond: Vector3Meters;
  massKilograms: number;
}

interface BurnPlan {
  deltaVVectorMetersPerSecond: Vector3Meters;
  deliveredDeltaVMetersPerSecond: number;
  initialMassKilograms: number;
  finalMassKilograms: number;
  propellantKilograms: number;
  durationSeconds: number;
  peakProperAccelerationG: number;
}

export interface FiniteBurnSegment extends BurnPlan {
  trajectory: TrajectoryPoint[];
  startState: StateVector;
  endState: StateVector;
}

export interface FiniteBurnTransferSolution {
  departureBurn: FiniteBurnSegment;
  arrivalBurn: FiniteBurnSegment;
  lambert: LambertSolution;
  coastDurationSeconds: number;
  boundaryVelocityErrorMetersPerSecond: number;
  totalPropellantKilograms: number;
  peakProperAccelerationG: number;
}

export class TransferPropellantInsufficientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransferPropellantInsufficientError";
  }
}

/**
 * Refines an impulsive Lambert candidate into two constant-inertial-direction
 * finite burns with a shorter Lambert coast between their propagated endpoints.
 * The departure burn starts at the original transfer epoch and the arrival burn
 * ends at the original SGP4 target state, preserving the selected rendezvous time.
 */
export function solveFiniteBurnTransfer(
  rendezvous: ParkingRendezvousSolution,
  parameters: TransferVehicleParameters,
  wetMassKilograms: number
): FiniteBurnTransferSolution {
  const dryMassKilograms =
    wetMassKilograms - parameters.propellantMassKilograms;
  let departureDeltaV = subtract(
    rendezvous.lambert.departureVelocityMetersPerSecond,
    rendezvous.departureState.velocityMetersPerSecond
  );
  let arrivalDeltaV = subtract(
    rendezvous.targetArrivalState.velocityMetersPerSecond,
    rendezvous.lambert.arrivalVelocityMetersPerSecond
  );
  const orbitNormal = normalize(cross(
    rendezvous.departureState.positionMeters,
    rendezvous.departureState.velocityMetersPerSecond
  ));
  let refinement: {
    departurePlan: BurnPlan;
    arrivalPlan: BurnPlan;
    departureEnd: StateVector;
    arrivalStart: StateVector;
    lambert: LambertSolution;
    coastDurationSeconds: number;
    boundaryVelocityErrorMetersPerSecond: number;
  } | null = null;

  for (let iteration = 0; iteration < MAXIMUM_TARGETING_ITERATIONS; iteration += 1) {
    const departurePlan = createBurnPlan(
      departureDeltaV,
      wetMassKilograms,
      dryMassKilograms,
      parameters
    );
    const arrivalPlan = createBurnPlan(
      arrivalDeltaV,
      departurePlan.finalMassKilograms,
      dryMassKilograms,
      parameters
    );
    const coastDurationSeconds =
      rendezvous.transferDurationSeconds -
      departurePlan.durationSeconds -
      arrivalPlan.durationSeconds;

    if (coastDurationSeconds <= 60) {
      throw new TransferPropellantInsufficientError(
        "Finite burns leave less than 60 seconds for the Lambert coast. Increase thrust or select a longer transfer."
      );
    }

    const departureEnd = integrateBurnBoundary(
      withMass(rendezvous.departureState, wetMassKilograms),
      departurePlan,
      parameters,
      1
    );
    const targetFinalState = withMass(
      rendezvous.targetArrivalState,
      arrivalPlan.finalMassKilograms
    );
    const arrivalStart = integrateBurnBoundary(
      targetFinalState,
      arrivalPlan,
      parameters,
      -1
    );
    const lambert = solveLambertUniversal(
      departureEnd.positionMeters,
      arrivalStart.positionMeters,
      coastDurationSeconds,
      EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
      orbitNormal
    );
    const departureResidual = subtract(
      lambert.departureVelocityMetersPerSecond,
      departureEnd.velocityMetersPerSecond
    );
    const arrivalResidual = subtract(
      arrivalStart.velocityMetersPerSecond,
      lambert.arrivalVelocityMetersPerSecond
    );
    const boundaryVelocityErrorMetersPerSecond = Math.max(
      magnitude(departureResidual),
      magnitude(arrivalResidual)
    );

    refinement = {
      departurePlan,
      arrivalPlan,
      departureEnd,
      arrivalStart,
      lambert,
      coastDurationSeconds,
      boundaryVelocityErrorMetersPerSecond
    };

    if (
      boundaryVelocityErrorMetersPerSecond <=
      TARGETING_TOLERANCE_METERS_PER_SECOND
    ) {
      break;
    }

    departureDeltaV = add(
      departureDeltaV,
      scale(departureResidual, TARGETING_DAMPING)
    );
    arrivalDeltaV = add(
      arrivalDeltaV,
      scale(arrivalResidual, TARGETING_DAMPING)
    );
  }

  if (
    !refinement ||
    refinement.boundaryVelocityErrorMetersPerSecond >
      MAXIMUM_ACCEPTED_ERROR_METERS_PER_SECOND
  ) {
    throw new Error(
      "Finite-burn Lambert targeting did not converge within the accepted velocity tolerance."
    );
  }

  const departureBurn = materializeBurn(
    withMass(rendezvous.departureState, wetMassKilograms),
    refinement.departurePlan,
    parameters,
    1,
    "Finite parking-orbit departure burn"
  );
  const targetFinalState = withMass(
    rendezvous.targetArrivalState,
    refinement.arrivalPlan.finalMassKilograms
  );
  const arrivalBurn = materializeBurn(
    targetFinalState,
    refinement.arrivalPlan,
    parameters,
    -1,
    "Finite ISS velocity-matching burn"
  );

  return {
    departureBurn,
    arrivalBurn,
    lambert: refinement.lambert,
    coastDurationSeconds: refinement.coastDurationSeconds,
    boundaryVelocityErrorMetersPerSecond:
      refinement.boundaryVelocityErrorMetersPerSecond,
    totalPropellantKilograms:
      departureBurn.propellantKilograms + arrivalBurn.propellantKilograms,
    peakProperAccelerationG: Math.max(
      departureBurn.peakProperAccelerationG,
      arrivalBurn.peakProperAccelerationG
    )
  };
}

function createBurnPlan(
  deltaVVectorMetersPerSecond: Vector3Meters,
  initialMassKilograms: number,
  dryMassKilograms: number,
  parameters: TransferVehicleParameters
): BurnPlan {
  const deliveredDeltaVMetersPerSecond = magnitude(
    deltaVVectorMetersPerSecond
  );
  const exhaustVelocityMetersPerSecond =
    parameters.specificImpulseSeconds * STANDARD_GRAVITY;
  const finalMassKilograms = initialMassKilograms * Math.exp(
    -deliveredDeltaVMetersPerSecond / exhaustVelocityMetersPerSecond
  );

  if (finalMassKilograms < dryMassKilograms - 1e-9) {
    const availableDeltaVMetersPerSecond =
      exhaustVelocityMetersPerSecond *
      Math.log(initialMassKilograms / dryMassKilograms);
    throw new TransferPropellantInsufficientError(
      `The transfer burn requires ${deliveredDeltaVMetersPerSecond.toFixed(1)} m/s, but only ${availableDeltaVMetersPerSecond.toFixed(1)} m/s remains in the modeled spacecraft.`
    );
  }

  const accelerationLimitMetersPerSecondSquared =
    parameters.maximumProperAccelerationG * STANDARD_GRAVITY;
  const accelerationLimitMassKilograms =
    parameters.thrustNewtons / accelerationLimitMetersPerSecondSquared;
  const constantThrustMassFlowKilogramsPerSecond =
    parameters.thrustNewtons / exhaustVelocityMetersPerSecond;
  let durationSeconds = 0;
  let currentMassKilograms = initialMassKilograms;

  if (currentMassKilograms > accelerationLimitMassKilograms) {
    const constantThrustFinalMassKilograms = Math.max(
      finalMassKilograms,
      accelerationLimitMassKilograms
    );
    durationSeconds +=
      (currentMassKilograms - constantThrustFinalMassKilograms) /
      constantThrustMassFlowKilogramsPerSecond;
    currentMassKilograms = constantThrustFinalMassKilograms;
  }

  if (currentMassKilograms > finalMassKilograms) {
    durationSeconds +=
      exhaustVelocityMetersPerSecond /
      accelerationLimitMetersPerSecondSquared *
      Math.log(currentMassKilograms / finalMassKilograms);
  }

  return {
    deltaVVectorMetersPerSecond,
    deliveredDeltaVMetersPerSecond,
    initialMassKilograms,
    finalMassKilograms,
    propellantKilograms: initialMassKilograms - finalMassKilograms,
    durationSeconds,
    peakProperAccelerationG:
      deliveredDeltaVMetersPerSecond === 0
        ? 0
        : Math.min(
            parameters.thrustNewtons / finalMassKilograms,
            accelerationLimitMetersPerSecondSquared
          ) / STANDARD_GRAVITY
  };
}

function integrateBurnBoundary(
  boundaryState: StateVector,
  plan: BurnPlan,
  parameters: TransferVehicleParameters,
  direction: 1 | -1
): StateVector {
  if (plan.durationSeconds === 0) return boundaryState;
  const thrustDirection = normalize(plan.deltaVVectorMetersPerSecond);
  let numeric = toNumericState(boundaryState);
  let remainingSeconds = plan.durationSeconds;

  while (remainingSeconds > 1e-12) {
    const stepMagnitude = Math.min(
      remainingSeconds,
      parameters.integrationTimeStepSeconds
    );
    numeric = burnRk4Step(
      numeric,
      direction * stepMagnitude,
      thrustDirection,
      parameters
    );
    remainingSeconds -= stepMagnitude;
  }

  numeric.massKilograms = direction === 1
    ? plan.finalMassKilograms
    : plan.initialMassKilograms;
  const elapsedMilliseconds =
    direction * plan.durationSeconds * 1_000;

  return {
    timestampIso: new Date(
      new Date(boundaryState.timestampIso).getTime() + elapsedMilliseconds
    ).toISOString(),
    referenceFrame: boundaryState.referenceFrame,
    positionMeters: numeric.positionMeters,
    velocityMetersPerSecond: numeric.velocityMetersPerSecond,
    massKilograms: numeric.massKilograms,
    properAccelerationMetersPerSecondSquared: null
  };
}

function materializeBurn(
  boundaryState: StateVector,
  plan: BurnPlan,
  parameters: TransferVehicleParameters,
  direction: 1 | -1,
  label: string
): FiniteBurnSegment {
  if (plan.durationSeconds === 0) {
    const point = toTrajectoryPoint(boundaryState, 0, label, null);
    return {
      ...plan,
      trajectory: [point],
      startState: boundaryState,
      endState: boundaryState
    };
  }

  const thrustDirection = normalize(plan.deltaVVectorMetersPerSecond);
  let numeric = toNumericState(boundaryState);
  let elapsedFromBoundarySeconds = 0;
  let sinceLastSampleSeconds = Number.POSITIVE_INFINITY;
  const samples: StateVector[] = [
    withProperAcceleration(
      boundaryState,
      thrustDirection,
      parameters
    )
  ];

  while (elapsedFromBoundarySeconds < plan.durationSeconds - 1e-12) {
    const stepMagnitude = Math.min(
      plan.durationSeconds - elapsedFromBoundarySeconds,
      parameters.integrationTimeStepSeconds
    );
    numeric = burnRk4Step(
      numeric,
      direction * stepMagnitude,
      thrustDirection,
      parameters
    );
    elapsedFromBoundarySeconds += stepMagnitude;
    sinceLastSampleSeconds += stepMagnitude;

    if (
      sinceLastSampleSeconds >= BURN_TRAJECTORY_SAMPLE_SECONDS - 1e-12 ||
      elapsedFromBoundarySeconds >= plan.durationSeconds - 1e-12
    ) {
      const timestampIso = new Date(
        new Date(boundaryState.timestampIso).getTime() +
          direction * elapsedFromBoundarySeconds * 1_000
      ).toISOString();
      samples.push(withProperAcceleration({
        timestampIso,
        referenceFrame: boundaryState.referenceFrame,
        positionMeters: numeric.positionMeters,
        velocityMetersPerSecond: numeric.velocityMetersPerSecond,
        massKilograms: numeric.massKilograms,
        properAccelerationMetersPerSecondSquared: null
      }, thrustDirection, parameters));
      sinceLastSampleSeconds = 0;
    }
  }

  const chronological = direction === 1 ? samples : samples.reverse();
  const startMilliseconds = new Date(chronological[0].timestampIso).getTime();
  const trajectory = chronological.map((state, index) =>
    toTrajectoryPoint(
      state,
      (new Date(state.timestampIso).getTime() - startMilliseconds) / 1_000,
      index === 0
        ? `${label} start`
        : index === chronological.length - 1
          ? `${label} cutoff`
          : label,
      state.properAccelerationMetersPerSecondSquared
    )
  );
  trajectory[0].elapsedSeconds = 0;
  trajectory[trajectory.length - 1].elapsedSeconds = plan.durationSeconds;
  const startState = toStateVector(trajectory[0]);
  const endState = toStateVector(trajectory[trajectory.length - 1]);
  startState.massKilograms = plan.initialMassKilograms;
  endState.massKilograms = plan.finalMassKilograms;
  trajectory[0].massKilograms = plan.initialMassKilograms;
  trajectory[trajectory.length - 1].massKilograms = plan.finalMassKilograms;

  return {
    ...plan,
    trajectory,
    startState,
    endState
  };
}

function burnRk4Step(
  state: NumericBurnState,
  stepSeconds: number,
  thrustDirection: Vector3Meters,
  parameters: TransferVehicleParameters
): NumericBurnState {
  const derivative = (candidate: NumericBurnState) => {
    const thrustNewtons = getCommandedThrustNewtons(
      candidate.massKilograms,
      parameters
    );
    const thrustAcceleration = scale(
      thrustDirection,
      thrustNewtons / candidate.massKilograms
    );
    return {
      positionRate: candidate.velocityMetersPerSecond,
      velocityRate: add(
        centralGravityAcceleration(
          candidate.positionMeters,
          EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2
        ),
        thrustAcceleration
      ),
      massRate:
        -thrustNewtons /
        (parameters.specificImpulseSeconds * STANDARD_GRAVITY)
    };
  };
  const k1 = derivative(state);
  const k2 = derivative(offsetBurnState(state, k1, stepSeconds / 2));
  const k3 = derivative(offsetBurnState(state, k2, stepSeconds / 2));
  const k4 = derivative(offsetBurnState(state, k3, stepSeconds));

  return {
    positionMeters: weightedVector(
      state.positionMeters,
      k1.positionRate,
      k2.positionRate,
      k3.positionRate,
      k4.positionRate,
      stepSeconds
    ),
    velocityMetersPerSecond: weightedVector(
      state.velocityMetersPerSecond,
      k1.velocityRate,
      k2.velocityRate,
      k3.velocityRate,
      k4.velocityRate,
      stepSeconds
    ),
    massKilograms:
      state.massKilograms +
      stepSeconds / 6 *
        (k1.massRate + 2 * k2.massRate + 2 * k3.massRate + k4.massRate)
  };
}

function getCommandedThrustNewtons(
  massKilograms: number,
  parameters: TransferVehicleParameters
): number {
  return Math.min(
    parameters.thrustNewtons,
    parameters.maximumProperAccelerationG * STANDARD_GRAVITY * massKilograms
  );
}

function withProperAcceleration(
  state: StateVector,
  thrustDirection: Vector3Meters,
  parameters: TransferVehicleParameters
): StateVector {
  const massKilograms = state.massKilograms;
  return {
    ...state,
    properAccelerationMetersPerSecondSquared:
      massKilograms === null
        ? null
        : scale(
            thrustDirection,
            getCommandedThrustNewtons(massKilograms, parameters) /
              massKilograms
          )
  };
}

function withMass(state: StateVector, massKilograms: number): StateVector {
  return {
    ...state,
    massKilograms,
    properAccelerationMetersPerSecondSquared: null
  };
}

function toNumericState(state: StateVector): NumericBurnState {
  if (state.massKilograms === null) {
    throw new RangeError("Finite-burn state must include spacecraft mass.");
  }
  return {
    positionMeters: state.positionMeters,
    velocityMetersPerSecond: state.velocityMetersPerSecond,
    massKilograms: state.massKilograms
  };
}

function toTrajectoryPoint(
  state: StateVector,
  elapsedSeconds: number,
  label: string,
  properAccelerationMetersPerSecondSquared: Vector3Meters | null
): TrajectoryPoint {
  return {
    ...state,
    label,
    elapsedSeconds,
    properAccelerationMetersPerSecondSquared
  };
}

function toStateVector(point: TrajectoryPoint): StateVector {
  const { label: _label, elapsedSeconds: _elapsedSeconds, ...state } = point;
  return state;
}

function offsetBurnState(
  state: NumericBurnState,
  derivative: {
    positionRate: Vector3Meters;
    velocityRate: Vector3Meters;
    massRate: number;
  },
  stepSeconds: number
): NumericBurnState {
  return {
    positionMeters: add(
      state.positionMeters,
      scale(derivative.positionRate, stepSeconds)
    ),
    velocityMetersPerSecond: add(
      state.velocityMetersPerSecond,
      scale(derivative.velocityRate, stepSeconds)
    ),
    massKilograms: state.massKilograms + derivative.massRate * stepSeconds
  };
}

function weightedVector(
  initial: Vector3Meters,
  k1: Vector3Meters,
  k2: Vector3Meters,
  k3: Vector3Meters,
  k4: Vector3Meters,
  stepSeconds: number
): Vector3Meters {
  return add(
    initial,
    scale(
      add(add(k1, scale(k2, 2)), add(scale(k3, 2), k4)),
      stepSeconds / 6
    )
  );
}

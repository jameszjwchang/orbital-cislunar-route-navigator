import {
  EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  EARTH_J2_DIMENSIONLESS,
  EARTH_RADIUS_METERS
} from "./constants";
import type { Vector3Meters } from "./types";
import { add, magnitude, scale } from "./vectors";

export interface CartesianGravityState {
  positionMeters: Vector3Meters;
  velocityMetersPerSecond: Vector3Meters;
}

export interface OblateBodyGravity {
  gravitationalParameterM3PerS2: number;
  equatorialRadiusMeters: number;
  j2: number;
}

export const EARTH_OBLATE_GRAVITY_MODEL: Readonly<OblateBodyGravity> =
  Object.freeze({
    gravitationalParameterM3PerS2: EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
    equatorialRadiusMeters: EARTH_RADIUS_METERS,
    j2: EARTH_J2_DIMENSIONLESS
  });

/** Central inverse-square acceleration. */
export function centralGravityAcceleration(
  positionMeters: Vector3Meters,
  gravitationalParameterM3PerS2: number
): Vector3Meters {
  const radius = magnitude(positionMeters);
  assertGravityInputs(radius, gravitationalParameterM3PerS2);

  return scale(
    positionMeters,
    -gravitationalParameterM3PerS2 / radius ** 3
  );
}

/** First-order acceleration caused by an oblate body's J2 harmonic. */
export function j2PerturbationAcceleration(
  positionMeters: Vector3Meters,
  body: OblateBodyGravity
): Vector3Meters {
  const radius = magnitude(positionMeters);
  assertGravityInputs(radius, body.gravitationalParameterM3PerS2);
  assertOblateBody(body);

  const zRatioSquared = positionMeters.z ** 2 / radius ** 2;
  const factor =
    1.5 * body.j2 * body.gravitationalParameterM3PerS2 *
    body.equatorialRadiusMeters ** 2 / radius ** 5;

  return {
    x: factor * positionMeters.x * (5 * zRatioSquared - 1),
    y: factor * positionMeters.y * (5 * zRatioSquared - 1),
    z: factor * positionMeters.z * (5 * zRatioSquared - 3)
  };
}

export function oblateEarthGravityAcceleration(
  positionMeters: Vector3Meters,
  body: OblateBodyGravity
): Vector3Meters {
  return add(
    centralGravityAcceleration(
      positionMeters,
      body.gravitationalParameterM3PerS2
    ),
    j2PerturbationAcceleration(positionMeters, body)
  );
}

/**
 * Fixed-step RK4 propagation under central gravity plus J2. This is intended
 * for bounded educational coasts; SGP4 remains the target ephemeris model.
 */
export function propagateOblateGravityRk4(
  initialState: CartesianGravityState,
  elapsedSeconds: number,
  body: OblateBodyGravity,
  maximumStepSeconds = 30
): CartesianGravityState {
  assertFiniteVector(initialState.positionMeters, "Initial position");
  assertFiniteVector(initialState.velocityMetersPerSecond, "Initial velocity");
  assertGravityInputs(
    magnitude(initialState.positionMeters),
    body.gravitationalParameterM3PerS2
  );
  assertOblateBody(body);

  if (!Number.isFinite(elapsedSeconds)) {
    throw new RangeError("Propagation duration must be finite.");
  }
  if (!Number.isFinite(maximumStepSeconds) || maximumStepSeconds <= 0) {
    throw new RangeError("Maximum propagation step must be positive and finite.");
  }

  let state: CartesianGravityState = {
    positionMeters: { ...initialState.positionMeters },
    velocityMetersPerSecond: { ...initialState.velocityMetersPerSecond }
  };
  let remaining = elapsedSeconds;

  while (Math.abs(remaining) > 1e-12) {
    const step = Math.sign(remaining) * Math.min(Math.abs(remaining), maximumStepSeconds);
    state = gravityRk4Step(state, step, body);
    remaining -= step;
  }

  return state;
}

function gravityRk4Step(
  state: CartesianGravityState,
  stepSeconds: number,
  body: OblateBodyGravity
): CartesianGravityState {
  const derivative = (candidate: CartesianGravityState) => ({
    positionRate: candidate.velocityMetersPerSecond,
    velocityRate: oblateEarthGravityAcceleration(candidate.positionMeters, body)
  });
  const k1 = derivative(state);
  const k2 = derivative(offsetState(state, k1, stepSeconds / 2));
  const k3 = derivative(offsetState(state, k2, stepSeconds / 2));
  const k4 = derivative(offsetState(state, k3, stepSeconds));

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
    )
  };
}

function offsetState(
  state: CartesianGravityState,
  derivative: { positionRate: Vector3Meters; velocityRate: Vector3Meters },
  stepSeconds: number
): CartesianGravityState {
  return {
    positionMeters: add(
      state.positionMeters,
      scale(derivative.positionRate, stepSeconds)
    ),
    velocityMetersPerSecond: add(
      state.velocityMetersPerSecond,
      scale(derivative.velocityRate, stepSeconds)
    )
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

function assertGravityInputs(radius: number, gravitationalParameter: number): void {
  if (!Number.isFinite(radius) || radius <= 0) {
    throw new RangeError("Position must have a positive finite radius.");
  }
  if (!Number.isFinite(gravitationalParameter) || gravitationalParameter <= 0) {
    throw new RangeError("Gravitational parameter must be positive and finite.");
  }
}

function assertOblateBody(body: OblateBodyGravity): void {
  if (
    !Number.isFinite(body.equatorialRadiusMeters) ||
    body.equatorialRadiusMeters <= 0 ||
    !Number.isFinite(body.j2) ||
    body.j2 < 0
  ) {
    throw new RangeError("Oblate-body radius and J2 must be finite and non-negative.");
  }
}

function assertFiniteVector(vector: Vector3Meters, label: string): void {
  if (
    typeof vector !== "object" ||
    vector === null ||
    ![vector.x, vector.y, vector.z].every(Number.isFinite)
  ) {
    throw new RangeError(`${label} must contain only finite components.`);
  }
}

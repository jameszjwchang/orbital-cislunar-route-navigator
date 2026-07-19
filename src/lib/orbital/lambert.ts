import type { Vector3Meters } from "./types";
import {
  add,
  cross,
  dot,
  magnitude,
  normalize,
  scale,
  subtract
} from "./vectors";

const ROOT_TOLERANCE_SECONDS = 1e-8;
const UNIVERSAL_ANOMALY_TOLERANCE = 1e-10;
const MAXIMUM_ROOT_ITERATIONS = 120;
const BRACKET_SAMPLES = 512;

/**
 * A requested Lambert boundary condition has no solution supported by this
 * zero-revolution solver. Callers may reject that candidate and continue a
 * search; validation and unexpected numerical errors use other error types.
 */
export class LambertNoSolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LambertNoSolutionError";
  }
}

export interface LambertSolution {
  departureVelocityMetersPerSecond: Vector3Meters;
  arrivalVelocityMetersPerSecond: Vector3Meters;
  transferAngleRadians: number;
}

export interface TwoBodyPropagationResult {
  positionMeters: Vector3Meters;
  velocityMetersPerSecond: Vector3Meters;
}

/**
 * Solves the zero-revolution Lambert boundary-value problem with universal
 * variables. The reference normal selects the prograde direction; a long-way
 * solution is used when the target lies behind that direction.
 */
export function solveLambertUniversal(
  departurePositionMeters: Vector3Meters,
  arrivalPositionMeters: Vector3Meters,
  durationSeconds: number,
  gravitationalParameterM3PerS2: number,
  referenceNormal: Vector3Meters
): LambertSolution {
  assertFiniteVector(departurePositionMeters, "departure position");
  assertFiniteVector(arrivalPositionMeters, "arrival position");
  assertPositiveFinite(durationSeconds, "duration");
  assertPositiveFinite(gravitationalParameterM3PerS2, "gravitational parameter");

  const radius1 = magnitude(departurePositionMeters);
  const radius2 = magnitude(arrivalPositionMeters);
  assertPositiveFinite(radius1, "departure radius");
  assertPositiveFinite(radius2, "arrival radius");

  const normal = normalize(referenceNormal);
  const cosine = clamp(
    dot(departurePositionMeters, arrivalPositionMeters) / (radius1 * radius2),
    -1,
    1
  );
  const crossProduct = cross(departurePositionMeters, arrivalPositionMeters);
  const sineMagnitude = Math.sqrt(Math.max(0, 1 - cosine ** 2));
  const signedSine = dot(crossProduct, normal) >= 0
    ? sineMagnitude
    : -sineMagnitude;
  const transferAngleRadians = signedSine >= 0
    ? Math.acos(cosine)
    : 2 * Math.PI - Math.acos(cosine);
  const denominator = 1 - cosine;

  if (denominator < 1e-12 || sineMagnitude < 1e-8) {
    throw new LambertNoSolutionError(
      "Lambert geometry is singular for coincident or exactly antipodal positions."
    );
  }

  const geometry = signedSine * Math.sqrt((radius1 * radius2) / denominator);
  const root = solveUniversalVariableRoot(
    radius1,
    radius2,
    geometry,
    durationSeconds,
    gravitationalParameterM3PerS2
  );
  const { c, y } = evaluateUniversalGeometry(root, radius1, radius2, geometry);

  if (!(c > 0) || !(y > 0)) {
    throw new LambertNoSolutionError(
      "Lambert solver converged to a non-physical geometry."
    );
  }

  const f = 1 - y / radius1;
  const g = geometry * Math.sqrt(y / gravitationalParameterM3PerS2);
  const gDot = 1 - y / radius2;

  if (!Number.isFinite(g) || Math.abs(g) < 1e-9) {
    throw new LambertNoSolutionError(
      "Lambert solver produced a singular velocity coefficient."
    );
  }

  return {
    departureVelocityMetersPerSecond: scale(
      subtract(arrivalPositionMeters, scale(departurePositionMeters, f)),
      1 / g
    ),
    arrivalVelocityMetersPerSecond: scale(
      subtract(scale(arrivalPositionMeters, gDot), departurePositionMeters),
      1 / g
    ),
    transferAngleRadians
  };
}

/** Propagates a Cartesian state under central-body gravity. */
export function propagateTwoBodyUniversal(
  initialPositionMeters: Vector3Meters,
  initialVelocityMetersPerSecond: Vector3Meters,
  elapsedSeconds: number,
  gravitationalParameterM3PerS2: number
): TwoBodyPropagationResult {
  assertFiniteVector(initialPositionMeters, "initial position");
  assertFiniteVector(initialVelocityMetersPerSecond, "initial velocity");
  assertPositiveFinite(gravitationalParameterM3PerS2, "gravitational parameter");

  if (!Number.isFinite(elapsedSeconds)) {
    throw new RangeError("elapsed time must be finite.");
  }

  const radius0 = magnitude(initialPositionMeters);
  assertPositiveFinite(radius0, "initial radius");

  if (elapsedSeconds === 0) {
    return {
      positionMeters: { ...initialPositionMeters },
      velocityMetersPerSecond: { ...initialVelocityMetersPerSecond }
    };
  }

  const velocitySquared = dot(
    initialVelocityMetersPerSecond,
    initialVelocityMetersPerSecond
  );
  const radialVelocityDot = dot(
    initialPositionMeters,
    initialVelocityMetersPerSecond
  );
  const sqrtMu = Math.sqrt(gravitationalParameterM3PerS2);
  const reciprocalSemiMajorAxis =
    2 / radius0 - velocitySquared / gravitationalParameterM3PerS2;
  let universalAnomaly = initialUniversalAnomaly(
    elapsedSeconds,
    reciprocalSemiMajorAxis,
    radius0,
    sqrtMu
  );

  for (let iteration = 0; iteration < MAXIMUM_ROOT_ITERATIONS; iteration += 1) {
    const z = reciprocalSemiMajorAxis * universalAnomaly ** 2;
    const c = stumpffC(z);
    const s = stumpffS(z);
    const residual =
      (radialVelocityDot / sqrtMu) * universalAnomaly ** 2 * c +
      (1 - reciprocalSemiMajorAxis * radius0) * universalAnomaly ** 3 * s +
      radius0 * universalAnomaly -
      sqrtMu * elapsedSeconds;
    const derivative =
      (radialVelocityDot / sqrtMu) * universalAnomaly * (1 - z * s) +
      (1 - reciprocalSemiMajorAxis * radius0) * universalAnomaly ** 2 * c +
      radius0;

    if (!Number.isFinite(residual) || !Number.isFinite(derivative) || derivative === 0) {
      throw new Error("Two-body propagation failed to converge.");
    }

    const correction = residual / derivative;
    universalAnomaly -= correction;

    if (Math.abs(correction) < UNIVERSAL_ANOMALY_TOLERANCE) {
      break;
    }

    if (iteration === MAXIMUM_ROOT_ITERATIONS - 1) {
      throw new Error("Two-body propagation exceeded its iteration limit.");
    }
  }

  const z = reciprocalSemiMajorAxis * universalAnomaly ** 2;
  const c = stumpffC(z);
  const s = stumpffS(z);
  const f = 1 - (universalAnomaly ** 2 / radius0) * c;
  const g =
    elapsedSeconds - universalAnomaly ** 3 * s / sqrtMu;
  const positionMeters = add(
    scale(initialPositionMeters, f),
    scale(initialVelocityMetersPerSecond, g)
  );
  const radius = magnitude(positionMeters);
  const fDot =
    (sqrtMu / (radius * radius0)) *
    (reciprocalSemiMajorAxis * universalAnomaly ** 3 * s - universalAnomaly);
  const gDot = 1 - (universalAnomaly ** 2 / radius) * c;
  const velocityMetersPerSecond = add(
    scale(initialPositionMeters, fDot),
    scale(initialVelocityMetersPerSecond, gDot)
  );

  return { positionMeters, velocityMetersPerSecond };
}

function solveUniversalVariableRoot(
  radius1: number,
  radius2: number,
  geometry: number,
  durationSeconds: number,
  gravitationalParameterM3PerS2: number
): number {
  const lowerLimit = -4 * Math.PI ** 2 + 1e-7;
  const upperLimit = 4 * Math.PI ** 2 - 1e-7;
  let previousZ: number | null = null;
  let previousResidual: number | null = null;
  let bracket: [number, number] | null = null;

  for (let index = 0; index <= BRACKET_SAMPLES; index += 1) {
    const z = lowerLimit + (upperLimit - lowerLimit) * index / BRACKET_SAMPLES;
    const residual = lambertTimeResidual(
      z,
      radius1,
      radius2,
      geometry,
      durationSeconds,
      gravitationalParameterM3PerS2
    );

    if (!Number.isFinite(residual)) {
      continue;
    }

    if (residual === 0) {
      return z;
    }

    if (
      previousZ !== null &&
      previousResidual !== null &&
      Math.sign(previousResidual) !== Math.sign(residual)
    ) {
      bracket = [previousZ, z];
      break;
    }

    previousZ = z;
    previousResidual = residual;
  }

  if (!bracket) {
    throw new LambertNoSolutionError(
      "No zero-revolution Lambert solution was found for the requested geometry and duration."
    );
  }

  let [left, right] = bracket;
  let leftResidual = lambertTimeResidual(
    left,
    radius1,
    radius2,
    geometry,
    durationSeconds,
    gravitationalParameterM3PerS2
  );

  for (let iteration = 0; iteration < MAXIMUM_ROOT_ITERATIONS; iteration += 1) {
    const middle = (left + right) / 2;
    const middleResidual = lambertTimeResidual(
      middle,
      radius1,
      radius2,
      geometry,
      durationSeconds,
      gravitationalParameterM3PerS2
    );

    if (
      Math.abs(middleResidual) < ROOT_TOLERANCE_SECONDS *
        Math.sqrt(gravitationalParameterM3PerS2)
    ) {
      return middle;
    }

    if (Math.sign(leftResidual) === Math.sign(middleResidual)) {
      left = middle;
      leftResidual = middleResidual;
    } else {
      right = middle;
    }
  }

  return (left + right) / 2;
}

function lambertTimeResidual(
  z: number,
  radius1: number,
  radius2: number,
  geometry: number,
  durationSeconds: number,
  gravitationalParameterM3PerS2: number
): number {
  const { c, s, y } = evaluateUniversalGeometry(
    z,
    radius1,
    radius2,
    geometry
  );

  if (!(c > 0) || !(y >= 0)) {
    return Number.NaN;
  }

  return (
    (y / c) ** 1.5 * s + geometry * Math.sqrt(y) -
    Math.sqrt(gravitationalParameterM3PerS2) * durationSeconds
  );
}

function evaluateUniversalGeometry(
  z: number,
  radius1: number,
  radius2: number,
  geometry: number
): { c: number; s: number; y: number } {
  const c = stumpffC(z);
  const s = stumpffS(z);
  const y = c > 0
    ? radius1 + radius2 + geometry * (z * s - 1) / Math.sqrt(c)
    : Number.NaN;

  return { c, s, y };
}

function stumpffC(z: number): number {
  if (z > 1e-8) {
    const root = Math.sqrt(z);
    return (1 - Math.cos(root)) / z;
  }

  if (z < -1e-8) {
    const root = Math.sqrt(-z);
    return (Math.cosh(root) - 1) / -z;
  }

  return 1 / 2 - z / 24 + z ** 2 / 720 - z ** 3 / 40_320;
}

function stumpffS(z: number): number {
  if (z > 1e-8) {
    const root = Math.sqrt(z);
    return (root - Math.sin(root)) / root ** 3;
  }

  if (z < -1e-8) {
    const root = Math.sqrt(-z);
    return (Math.sinh(root) - root) / root ** 3;
  }

  return 1 / 6 - z / 120 + z ** 2 / 5_040 - z ** 3 / 362_880;
}

function initialUniversalAnomaly(
  elapsedSeconds: number,
  reciprocalSemiMajorAxis: number,
  radius: number,
  sqrtMu: number
): number {
  if (Math.abs(reciprocalSemiMajorAxis) > 1e-10) {
    return sqrtMu * Math.abs(reciprocalSemiMajorAxis) * elapsedSeconds;
  }

  return sqrtMu * elapsedSeconds / radius;
}

function assertFiniteVector(vector: Vector3Meters, label: string): void {
  if (![vector.x, vector.y, vector.z].every(Number.isFinite)) {
    throw new RangeError(`${label} must contain only finite components.`);
  }
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite value.`);
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

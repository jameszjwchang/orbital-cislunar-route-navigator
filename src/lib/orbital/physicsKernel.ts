import {
  EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  EARTH_RADIUS_METERS,
  EARTH_ROTATION_RATE_RAD_PER_S,
  MOON_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  MOON_RADIUS_METERS,
  MOON_ROTATION_RATE_RAD_PER_S
} from "./constants";
import type { Vector3Meters } from "./types";
import { cross, dot, magnitude, scale, subtract } from "./vectors";

export const STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED = 9.806_65;

const TWO_PI = 2 * Math.PI;
const ELEMENT_SINGULARITY_TOLERANCE = 1e-10;
const DEFAULT_KEPLER_TOLERANCE_RADIANS = 1e-13;
const DEFAULT_KEPLER_MAXIMUM_ITERATIONS = 50;

/**
 * A spherical central body suitable for point-mass, two-body calculations.
 * All values use SI units.
 */
export interface CentralBody {
  readonly name: string;
  readonly gravitationalParameterM3PerS2: number;
  readonly referenceRadiusMeters: number;
  readonly rotationRateRadiansPerSecond: number;
}

export interface CentralBodyDefinition {
  name: string;
  gravitationalParameterM3PerS2: number;
  referenceRadiusMeters: number;
  rotationRateRadiansPerSecond?: number;
}

export interface HohmannTransferResult {
  semiMajorAxisMeters: number;
  durationSeconds: number;
  departureDeltaVMetersPerSecond: number;
  arrivalDeltaVMetersPerSecond: number;
  totalDeltaVMetersPerSecond: number;
}

export interface IdealRocketEquationInput {
  initialMassKilograms: number;
  finalMassKilograms: number;
  specificImpulseSeconds: number;
  standardGravityMetersPerSecondSquared?: number;
}

export interface RequiredRocketMassInput {
  initialMassKilograms: number;
  deltaVMetersPerSecond: number;
  specificImpulseSeconds: number;
  standardGravityMetersPerSecondSquared?: number;
}

export interface KeplerSolverOptions {
  toleranceRadians?: number;
  maximumIterations?: number;
}

export interface CartesianOrbitalState {
  positionMeters: Vector3Meters;
  velocityMetersPerSecond: Vector3Meters;
}

/**
 * Classical orbital elements with angles normalized into [0, 2π).
 *
 * For circular orbits, argumentOfPeriapsisRadians is defined as zero and
 * trueAnomalyRadians carries the argument of latitude. For circular,
 * equatorial orbits, both RAAN and argument of periapsis are zero and true
 * anomaly carries the true longitude. For non-circular equatorial orbits,
 * RAAN is zero and argument of periapsis carries the longitude of periapsis.
 */
export interface ClassicalOrbitalElements {
  semiMajorAxisMeters: number;
  semiLatusRectumMeters: number;
  eccentricity: number;
  inclinationRadians: number;
  rightAscensionOfAscendingNodeRadians: number;
  argumentOfPeriapsisRadians: number;
  trueAnomalyRadians: number;
  specificAngularMomentumSquareMetersPerSecond: number;
  specificOrbitalEnergyJoulesPerKilogram: number;
  periapsisRadiusMeters: number;
  apoapsisRadiusMeters: number | null;
}

/** Creates and validates an immutable SI-unit central-body definition. */
export function createCentralBody(
  definition: CentralBodyDefinition
): Readonly<CentralBody> {
  if (typeof definition.name !== "string" || definition.name.trim().length === 0) {
    throw new RangeError("Central-body name must be a non-empty string.");
  }

  assertPositiveFinite(
    definition.gravitationalParameterM3PerS2,
    "gravitationalParameterM3PerS2"
  );
  assertPositiveFinite(definition.referenceRadiusMeters, "referenceRadiusMeters");

  const rotationRateRadiansPerSecond =
    definition.rotationRateRadiansPerSecond ?? 0;
  assertFinite(rotationRateRadiansPerSecond, "rotationRateRadiansPerSecond");

  return Object.freeze({
    name: definition.name.trim(),
    gravitationalParameterM3PerS2: definition.gravitationalParameterM3PerS2,
    referenceRadiusMeters: definition.referenceRadiusMeters,
    rotationRateRadiansPerSecond
  });
}

export const EARTH_CENTRAL_BODY = createCentralBody({
  name: "Earth",
  gravitationalParameterM3PerS2: EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  referenceRadiusMeters: EARTH_RADIUS_METERS,
  rotationRateRadiansPerSecond: EARTH_ROTATION_RATE_RAD_PER_S
});

export const MOON_CENTRAL_BODY = createCentralBody({
  name: "Moon",
  gravitationalParameterM3PerS2: MOON_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  referenceRadiusMeters: MOON_RADIUS_METERS,
  rotationRateRadiansPerSecond: MOON_ROTATION_RATE_RAD_PER_S
});

/** Circular-orbit speed at a geocentric radius, in metres per second. */
export function circularOrbitSpeed(
  centralBody: CentralBody,
  radiusMeters: number
): number {
  assertCentralBody(centralBody);
  assertOrbitRadius(centralBody, radiusMeters, "radiusMeters");

  return Math.sqrt(centralBody.gravitationalParameterM3PerS2 / radiusMeters);
}

/** Circular-orbit period at a geocentric radius, in seconds. */
export function circularOrbitPeriod(
  centralBody: CentralBody,
  radiusMeters: number
): number {
  assertCentralBody(centralBody);
  assertOrbitRadius(centralBody, radiusMeters, "radiusMeters");

  return TWO_PI * Math.sqrt(
    radiusMeters ** 3 / centralBody.gravitationalParameterM3PerS2
  );
}

/** Speed from the vis-viva equation, in metres per second. */
export function visVivaSpeed(
  centralBody: CentralBody,
  radiusMeters: number,
  semiMajorAxisMeters: number
): number {
  assertCentralBody(centralBody);
  assertPositiveFinite(radiusMeters, "radiusMeters");
  assertFiniteNonZero(semiMajorAxisMeters, "semiMajorAxisMeters");

  const speedSquared = centralBody.gravitationalParameterM3PerS2 *
    (2 / radiusMeters - 1 / semiMajorAxisMeters);

  if (speedSquared < 0 || !Number.isFinite(speedSquared)) {
    throw new RangeError(
      "radiusMeters and semiMajorAxisMeters do not describe a real vis-viva speed."
    );
  }

  return Math.sqrt(speedSquared);
}

/** Specific mechanical orbital energy, in joules per kilogram. */
export function specificOrbitalEnergy(
  centralBody: CentralBody,
  radiusMeters: number,
  speedMetersPerSecond: number
): number {
  assertCentralBody(centralBody);
  assertPositiveFinite(radiusMeters, "radiusMeters");
  assertNonNegativeFinite(speedMetersPerSecond, "speedMetersPerSecond");

  return speedMetersPerSecond ** 2 / 2 -
    centralBody.gravitationalParameterM3PerS2 / radiusMeters;
}

/**
 * Calculates a two-impulse, coplanar Hohmann transfer between circular orbits.
 * Burn values are non-negative magnitudes and support both raising and lowering.
 */
export function calculateHohmannTransfer(
  centralBody: CentralBody,
  initialOrbitRadiusMeters: number,
  finalOrbitRadiusMeters: number
): HohmannTransferResult {
  assertCentralBody(centralBody);
  assertOrbitRadius(
    centralBody,
    initialOrbitRadiusMeters,
    "initialOrbitRadiusMeters"
  );
  assertOrbitRadius(centralBody, finalOrbitRadiusMeters, "finalOrbitRadiusMeters");

  const semiMajorAxisMeters =
    (initialOrbitRadiusMeters + finalOrbitRadiusMeters) / 2;
  const initialCircularSpeed = circularOrbitSpeed(
    centralBody,
    initialOrbitRadiusMeters
  );
  const finalCircularSpeed = circularOrbitSpeed(centralBody, finalOrbitRadiusMeters);
  const transferDepartureSpeed = visVivaSpeed(
    centralBody,
    initialOrbitRadiusMeters,
    semiMajorAxisMeters
  );
  const transferArrivalSpeed = visVivaSpeed(
    centralBody,
    finalOrbitRadiusMeters,
    semiMajorAxisMeters
  );
  const departureDeltaVMetersPerSecond = Math.abs(
    transferDepartureSpeed - initialCircularSpeed
  );
  const arrivalDeltaVMetersPerSecond = Math.abs(
    finalCircularSpeed - transferArrivalSpeed
  );

  return {
    semiMajorAxisMeters,
    durationSeconds: Math.PI * Math.sqrt(
      semiMajorAxisMeters ** 3 /
        centralBody.gravitationalParameterM3PerS2
    ),
    departureDeltaVMetersPerSecond,
    arrivalDeltaVMetersPerSecond,
    totalDeltaVMetersPerSecond:
      departureDeltaVMetersPerSecond + arrivalDeltaVMetersPerSecond
  };
}

/** Instantaneous plane-change delta-v for a fixed speed and angle. */
export function planeChangeDeltaV(
  speedMetersPerSecond: number,
  planeChangeRadians: number
): number {
  assertNonNegativeFinite(speedMetersPerSecond, "speedMetersPerSecond");
  assertFinite(planeChangeRadians, "planeChangeRadians");

  if (planeChangeRadians < 0 || planeChangeRadians > Math.PI) {
    throw new RangeError("planeChangeRadians must be within [0, π].");
  }

  return 2 * speedMetersPerSecond * Math.sin(planeChangeRadians / 2);
}

/** Ideal Tsiolkovsky rocket-equation delta-v, in metres per second. */
export function idealRocketEquation(input: IdealRocketEquationInput): number {
  const {
    initialMassKilograms,
    finalMassKilograms,
    specificImpulseSeconds
  } = input;
  const standardGravityMetersPerSecondSquared = getStandardGravity(input);

  assertPositiveFinite(initialMassKilograms, "initialMassKilograms");
  assertPositiveFinite(finalMassKilograms, "finalMassKilograms");
  assertPositiveFinite(specificImpulseSeconds, "specificImpulseSeconds");

  if (finalMassKilograms > initialMassKilograms) {
    throw new RangeError(
      "finalMassKilograms must not exceed initialMassKilograms."
    );
  }

  return specificImpulseSeconds * standardGravityMetersPerSecondSquared *
    Math.log(initialMassKilograms / finalMassKilograms);
}

/** Final mass remaining after an ideal burn with the requested delta-v. */
export function requiredFinalMass(input: RequiredRocketMassInput): number {
  const {
    initialMassKilograms,
    deltaVMetersPerSecond,
    specificImpulseSeconds
  } = input;
  const standardGravityMetersPerSecondSquared = getStandardGravity(input);

  assertPositiveFinite(initialMassKilograms, "initialMassKilograms");
  assertNonNegativeFinite(deltaVMetersPerSecond, "deltaVMetersPerSecond");
  assertPositiveFinite(specificImpulseSeconds, "specificImpulseSeconds");

  const finalMassKilograms = initialMassKilograms * Math.exp(
    -deltaVMetersPerSecond /
      (specificImpulseSeconds * standardGravityMetersPerSecondSquared)
  );

  if (!Number.isFinite(finalMassKilograms) || finalMassKilograms <= 0) {
    throw new RangeError(
      "The requested delta-v produces a final mass outside the finite numeric range."
    );
  }

  return finalMassKilograms;
}

/** Propellant mass consumed by an ideal burn with the requested delta-v. */
export function requiredPropellantMass(input: RequiredRocketMassInput): number {
  return input.initialMassKilograms - requiredFinalMass(input);
}

/**
 * Solves E - e·sin(E) = M for elliptic orbits (0 ≤ e < 1).
 * Mean anomaly may include any number of positive or negative revolutions.
 */
export function solveKeplerEquation(
  meanAnomalyRadians: number,
  eccentricity: number,
  options: KeplerSolverOptions = {}
): number {
  assertFinite(meanAnomalyRadians, "meanAnomalyRadians");
  assertFinite(eccentricity, "eccentricity");

  if (eccentricity < 0 || eccentricity >= 1) {
    throw new RangeError("eccentricity must be within [0, 1) for elliptic orbits.");
  }

  const toleranceRadians =
    options.toleranceRadians ?? DEFAULT_KEPLER_TOLERANCE_RADIANS;
  const maximumIterations =
    options.maximumIterations ?? DEFAULT_KEPLER_MAXIMUM_ITERATIONS;
  assertPositiveFinite(toleranceRadians, "toleranceRadians");

  if (!Number.isInteger(maximumIterations) || maximumIterations <= 0) {
    throw new RangeError("maximumIterations must be a positive integer.");
  }

  if (eccentricity === 0) {
    return meanAnomalyRadians;
  }

  const revolutionCount = Math.floor((meanAnomalyRadians + Math.PI) / TWO_PI);
  const reducedMeanAnomaly = meanAnomalyRadians - revolutionCount * TWO_PI;
  let lowerBound = -Math.PI;
  let upperBound = Math.PI;
  let eccentricAnomaly = eccentricity < 0.8
    ? reducedMeanAnomaly
    : Math.sign(reducedMeanAnomaly || 1) * Math.PI;

  for (let iteration = 0; iteration < maximumIterations; iteration += 1) {
    const residual = eccentricAnomaly -
      eccentricity * Math.sin(eccentricAnomaly) -
      reducedMeanAnomaly;

    if (Math.abs(residual) <= toleranceRadians) {
      return eccentricAnomaly + revolutionCount * TWO_PI;
    }

    if (residual > 0) {
      upperBound = eccentricAnomaly;
    } else {
      lowerBound = eccentricAnomaly;
    }

    const derivative = 1 - eccentricity * Math.cos(eccentricAnomaly);
    const newtonCandidate = eccentricAnomaly - residual / derivative;
    eccentricAnomaly =
      newtonCandidate > lowerBound && newtonCandidate < upperBound
        ? newtonCandidate
        : (lowerBound + upperBound) / 2;
  }

  throw new Error(
    `Kepler equation did not converge within ${maximumIterations} iterations.`
  );
}

/** Converts an inertial Cartesian state to osculating classical elements. */
export function cartesianStateToClassicalElements(
  centralBody: CentralBody,
  state: CartesianOrbitalState
): ClassicalOrbitalElements {
  assertCentralBody(centralBody);
  assertFiniteVector(state.positionMeters, "positionMeters");
  assertFiniteVector(state.velocityMetersPerSecond, "velocityMetersPerSecond");

  const position = state.positionMeters;
  const velocity = state.velocityMetersPerSecond;
  const radiusMeters = magnitude(position);
  const speedMetersPerSecond = magnitude(velocity);
  assertPositiveFinite(radiusMeters, "position magnitude");

  const angularMomentum = cross(position, velocity);
  const angularMomentumMagnitude = magnitude(angularMomentum);
  assertPositiveFinite(
    angularMomentumMagnitude,
    "specific angular-momentum magnitude"
  );

  const mu = centralBody.gravitationalParameterM3PerS2;
  const radialVelocityProduct = dot(position, velocity);
  const eccentricityVector = scale(
    subtract(
      scale(position, speedMetersPerSecond ** 2 - mu / radiusMeters),
      scale(velocity, radialVelocityProduct)
    ),
    1 / mu
  );
  const eccentricity = magnitude(eccentricityVector);
  const ascendingNode = {
    x: -angularMomentum.y,
    y: angularMomentum.x,
    z: 0
  };
  const ascendingNodeMagnitude = magnitude(ascendingNode);
  const specificOrbitalEnergyJoulesPerKilogram = specificOrbitalEnergy(
    centralBody,
    radiusMeters,
    speedMetersPerSecond
  );
  const energyScale = mu / radiusMeters;
  const isParabolic = Math.abs(specificOrbitalEnergyJoulesPerKilogram) <=
    Number.EPSILON * energyScale * 32;
  const semiMajorAxisMeters = isParabolic
    ? Number.POSITIVE_INFINITY
    : -mu / (2 * specificOrbitalEnergyJoulesPerKilogram);
  const semiLatusRectumMeters = angularMomentumMagnitude ** 2 / mu;
  const isCircular = eccentricity <= ELEMENT_SINGULARITY_TOLERANCE;
  const isEquatorial =
    ascendingNodeMagnitude <=
    ELEMENT_SINGULARITY_TOLERANCE * angularMomentumMagnitude;

  const inclinationRadians = Math.acos(clamp(
    angularMomentum.z / angularMomentumMagnitude,
    -1,
    1
  ));
  const rightAscensionOfAscendingNodeRadians = isEquatorial
    ? 0
    : normalizeAngle(Math.atan2(ascendingNode.y, ascendingNode.x));

  let argumentOfPeriapsisRadians: number;
  let trueAnomalyRadians: number;

  if (isCircular) {
    argumentOfPeriapsisRadians = 0;
    trueAnomalyRadians = isEquatorial
      ? normalizeAngle(Math.atan2(position.y, position.x))
      : orientedAngle(
          ascendingNode,
          position,
          angularMomentum,
          ascendingNodeMagnitude,
          radiusMeters,
          angularMomentumMagnitude
        );
  } else {
    argumentOfPeriapsisRadians = isEquatorial
      ? normalizeAngle(Math.atan2(eccentricityVector.y, eccentricityVector.x))
      : orientedAngle(
          ascendingNode,
          eccentricityVector,
          angularMomentum,
          ascendingNodeMagnitude,
          eccentricity,
          angularMomentumMagnitude
        );
    trueAnomalyRadians = orientedAngle(
      eccentricityVector,
      position,
      angularMomentum,
      eccentricity,
      radiusMeters,
      angularMomentumMagnitude
    );
  }

  return {
    semiMajorAxisMeters,
    semiLatusRectumMeters,
    eccentricity,
    inclinationRadians,
    rightAscensionOfAscendingNodeRadians,
    argumentOfPeriapsisRadians,
    trueAnomalyRadians,
    specificAngularMomentumSquareMetersPerSecond: angularMomentumMagnitude,
    specificOrbitalEnergyJoulesPerKilogram,
    periapsisRadiusMeters: semiLatusRectumMeters / (1 + eccentricity),
    apoapsisRadiusMeters: eccentricity < 1
      ? semiLatusRectumMeters / (1 - eccentricity)
      : null
  };
}

function orientedAngle(
  from: Vector3Meters,
  to: Vector3Meters,
  normal: Vector3Meters,
  fromMagnitude: number,
  toMagnitude: number,
  normalMagnitude: number
): number {
  const cosine = clamp(
    dot(from, to) / (fromMagnitude * toMagnitude),
    -1,
    1
  );
  const sine = clamp(
    dot(cross(from, to), normal) /
      (fromMagnitude * toMagnitude * normalMagnitude),
    -1,
    1
  );

  return normalizeAngle(Math.atan2(sine, cosine));
}

function normalizeAngle(angleRadians: number): number {
  const normalized = angleRadians % TWO_PI;
  return normalized < 0 ? normalized + TWO_PI : normalized;
}

function getStandardGravity(
  input: IdealRocketEquationInput | RequiredRocketMassInput
): number {
  const standardGravityMetersPerSecondSquared =
    input.standardGravityMetersPerSecondSquared ??
    STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED;
  assertPositiveFinite(
    standardGravityMetersPerSecondSquared,
    "standardGravityMetersPerSecondSquared"
  );

  return standardGravityMetersPerSecondSquared;
}

function assertCentralBody(centralBody: CentralBody): void {
  if (typeof centralBody !== "object" || centralBody === null) {
    throw new TypeError("centralBody must be a central-body definition.");
  }

  if (typeof centralBody.name !== "string" || centralBody.name.trim().length === 0) {
    throw new RangeError("Central-body name must be a non-empty string.");
  }

  assertPositiveFinite(
    centralBody.gravitationalParameterM3PerS2,
    "centralBody.gravitationalParameterM3PerS2"
  );
  assertPositiveFinite(
    centralBody.referenceRadiusMeters,
    "centralBody.referenceRadiusMeters"
  );
  assertFinite(
    centralBody.rotationRateRadiansPerSecond,
    "centralBody.rotationRateRadiansPerSecond"
  );
}

function assertOrbitRadius(
  centralBody: CentralBody,
  radiusMeters: number,
  label: string
): void {
  assertPositiveFinite(radiusMeters, label);

  if (radiusMeters <= centralBody.referenceRadiusMeters) {
    throw new RangeError(
      `${label} must be greater than the ${centralBody.name} reference radius.`
    );
  }
}

function assertFiniteVector(vector: Vector3Meters, label: string): void {
  if (typeof vector !== "object" || vector === null) {
    throw new TypeError(`${label} must be a three-component vector.`);
  }

  assertFinite(vector.x, `${label}.x`);
  assertFinite(vector.y, `${label}.y`);
  assertFinite(vector.z, `${label}.z`);
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be finite.`);
  }
}

function assertPositiveFinite(value: number, label: string): void {
  assertFinite(value, label);

  if (value <= 0) {
    throw new RangeError(`${label} must be greater than zero.`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  assertFinite(value, label);

  if (value < 0) {
    throw new RangeError(`${label} must not be negative.`);
  }
}

function assertFiniteNonZero(value: number, label: string): void {
  assertFinite(value, label);

  if (value === 0) {
    throw new RangeError(`${label} must not be zero.`);
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

import {
  EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  EARTH_RADIUS_METERS
} from "./constants";
import { getStandardAtmosphere, getPressureRatio } from "./standardAtmosphere";
import type {
  LaunchSimulationParameters,
  LaunchSimulationSummary,
  MissionLeg,
  RocketStageParameters,
  StateVector,
  TrajectoryPoint,
  Vector3Meters
} from "./types";
import { add, cross, dot, magnitude, normalize, scale, subtract, sumPathLength } from "./vectors";

const STANDARD_GRAVITY = 9.80665;
const EARTH_ROTATION_RATE = 7.292_115_9e-5;
const MAXIMUM_SIMULATION_SECONDS = 1_800;
const TRAJECTORY_SAMPLE_INTERVAL_SECONDS = 2;
const RADIANS_TO_DEGREES = 180 / Math.PI;

interface NumericState {
  position: Vector3Meters;
  velocity: Vector3Meters;
  mass: number;
}

type UpperStagePhase = "insertion-burn" | "coast" | "circularization-burn";

interface Derivative {
  positionRate: Vector3Meters;
  velocityRate: Vector3Meters;
  massRate: number;
  properAcceleration: Vector3Meters;
  dynamicPressure: number;
  mach: number;
  gravityLossRate: number;
  dragLossRate: number;
  throttle: number;
}

export interface LaunchAscentResult {
  leg: MissionLeg;
  summary: LaunchSimulationSummary;
  insertionState: StateVector;
}

export function simulateLaunchAscent(
  departure: Date,
  initialPositionMeters: Vector3Meters,
  initialVelocityMetersPerSecond: Vector3Meters,
  targetOrbitNormal: Vector3Meters,
  parameters: LaunchSimulationParameters
): LaunchAscentResult {
  const initialMass = getInitialMass(parameters);
  let numeric: NumericState = {
    position: initialPositionMeters,
    velocity: initialVelocityMetersPerSecond,
    mass: initialMass
  };
  let elapsed = 0;
  let stageIndex: 1 | 2 = 1;
  let upperStagePhase: UpperStagePhase = "insertion-burn";
  let stagePropellant = parameters.stage1.propellantMassKilograms;
  let fairingAttached = true;
  let stagingTime = 0;
  let stage1BurnTime = 0;
  let stage2BurnTime = 0;
  let peakDynamicPressure = 0;
  let peakMach = 0;
  let peakProperAccelerationG = 0;
  let gravityLoss = 0;
  let dragLoss = 0;
  let consumed = 0;
  let lastSampleTime = -Infinity;
  const trajectory: TrajectoryPoint[] = [];
  const dt = parameters.integrationTimeStepSeconds;
  const normal = normalize(targetOrbitNormal);
  const initialGravityMetersPerSecondSquared =
    EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / magnitude(initialPositionMeters) ** 2;
  const initialThrustToWeightRatio =
    parameters.stage1.thrustSeaLevelNewtons /
    (initialMass * initialGravityMetersPerSecondSquared);
  const liftoffCapable = initialThrustToWeightRatio > 1;

  pushTrajectoryPoint(
    trajectory,
    numeric,
    departure,
    elapsed,
    liftoffCapable ? "Liftoff" : "Launch pad — insufficient thrust for liftoff",
    null
  );

  while (liftoffCapable && elapsed < MAXIMUM_SIMULATION_SECONDS) {
    const stage = stageIndex === 1 ? parameters.stage1 : parameters.stage2;
    const engineOn = stageIndex === 1 || upperStagePhase !== "coast";
    const guidanceMode = upperStagePhase === "circularization-burn"
      ? "circularization"
      : "ascent";
    const derivative = evaluateDerivative(
      numeric,
      elapsed,
      stageIndex,
      stagingTime,
      normal,
      stage,
      parameters,
      engineOn ? undefined : 0,
      guidanceMode
    );
    const phaseStep = upperStagePhase === "circularization-burn"
      ? Math.min(dt, 0.05)
      : upperStagePhase === "coast"
        ? Math.min(dt, 0.1)
        : dt;
    const step = engineOn
      ? Math.min(phaseStep, stagePropellant / Math.max(-derivative.massRate, 1e-9))
      : phaseStep;
    const massBeforeStep = numeric.mass;
    const integratedState = rk4Step(
      numeric,
      elapsed,
      step,
      stageIndex,
      stagingTime,
      normal,
      stage,
      parameters,
      engineOn ? undefined : 0,
      guidanceMode
    );
    const burned = engineOn
      ? Math.min(stagePropellant, Math.max(0, massBeforeStep - integratedState.mass))
      : 0;
    numeric = {
      ...integratedState,
      mass: massBeforeStep - burned
    };
    stagePropellant -= burned;
    consumed += burned;
    elapsed += step;

    if (stageIndex === 1) {
      stage1BurnTime += step;
    } else if (engineOn) {
      stage2BurnTime += step;
    }

    peakDynamicPressure = Math.max(peakDynamicPressure, derivative.dynamicPressure);
    peakMach = Math.max(peakMach, derivative.mach);
    peakProperAccelerationG = Math.max(
      peakProperAccelerationG,
      magnitude(derivative.properAcceleration) / STANDARD_GRAVITY
    );
    gravityLoss += derivative.gravityLossRate * step;
    dragLoss += derivative.dragLossRate * step;

    const altitude = magnitude(numeric.position) - EARTH_RADIUS_METERS;
    if (stageIndex === 2 && fairingAttached && altitude >= 110_000) {
      numeric.mass -= parameters.fairingMassKilograms;
      fairingAttached = false;
      pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "Fairing separation", derivative.properAcceleration);
      lastSampleTime = elapsed;
    }

    if (elapsed - lastSampleTime >= TRAJECTORY_SAMPLE_INTERVAL_SECONDS) {
      pushTrajectoryPoint(
        trajectory,
        numeric,
        departure,
        elapsed,
        stageIndex === 1
          ? "First-stage ascent"
          : upperStagePhase === "coast"
            ? "Parking-orbit coast"
            : upperStagePhase === "circularization-burn"
              ? "Circularization burn"
              : "Second-stage insertion burn",
        derivative.properAcceleration
      );
      lastSampleTime = elapsed;
    }

    if (stagePropellant <= 0.01 && stageIndex === 1) {
      numeric.mass -= parameters.stage1.dryMassKilograms;
      stageIndex = 2;
      stagePropellant = parameters.stage2.propellantMassKilograms;
      stagingTime = elapsed;
      pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "Stage separation", null);
      lastSampleTime = elapsed;
      continue;
    }

    const orbit = getOsculatingOrbit(numeric.position, numeric.velocity);
    const targetAltitude = parameters.targetParkingAltitudeMeters;
    const up = normalize(numeric.position);
    const radialVelocity = dot(numeric.velocity, up);

    if (stageIndex === 2 && upperStagePhase === "insertion-burn") {
      if (altitude >= 90_000 && orbit.apogeeAltitudeMeters >= targetAltitude) {
        upperStagePhase = "coast";
        pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "First second-stage cutoff", null);
        lastSampleTime = elapsed;
        continue;
      }
    } else if (stageIndex === 2 && upperStagePhase === "coast") {
      if (radialVelocity <= 0 && altitude >= targetAltitude - 30_000) {
        upperStagePhase = "circularization-burn";
        pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "Second-stage restart", null);
        lastSampleTime = elapsed;
        continue;
      }
    } else if (
      stageIndex === 2 &&
      upperStagePhase === "circularization-burn" &&
      orbit.perigeeAltitudeMeters >= targetAltitude - 5_000
    ) {
      break;
    }

    if (engineOn && stagePropellant <= 0.01) {
      break;
    }

    if (altitude < -1_000) {
      break;
    }
  }

  if (liftoffCapable) {
    pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "Engine cutoff", null);
  }
  const orbit = getOsculatingOrbit(numeric.position, numeric.velocity);
  const insertionAltitude = magnitude(numeric.position) - EARTH_RADIUS_METERS;
  const insertionSpeed = magnitude(numeric.velocity);
  const targetTolerance = 25_000;
  const success =
    orbit.perigeeAltitudeMeters >= parameters.targetParkingAltitudeMeters - targetTolerance &&
    orbit.apogeeAltitudeMeters >= parameters.targetParkingAltitudeMeters - targetTolerance;
  const totalPropellantCapacity =
    parameters.stage1.propellantMassKilograms + parameters.stage2.propellantMassKilograms;
  const propellantRemaining = Math.max(totalPropellantCapacity - consumed, 0);
  const failureReason = success
    ? null
    : liftoffCapable
      ? "parking-orbit-not-achieved"
      : "insufficient-liftoff-thrust";
  const summary: LaunchSimulationSummary = {
    vehicleName: "Falcon 9 Block 5 (public-data educational model)",
    liftoffCapable,
    initialThrustToWeightRatio,
    failureReason,
    initialMassKilograms: initialMass,
    finalMassKilograms: numeric.mass,
    totalPropellantCapacityKilograms: totalPropellantCapacity,
    propellantConsumedKilograms: consumed,
    propellantRemainingKilograms: propellantRemaining,
    stage1BurnTimeSeconds: stage1BurnTime,
    stage2BurnTimeSeconds: stage2BurnTime,
    stagingTimeSeconds: stagingTime,
    insertionAltitudeMeters: insertionAltitude,
    insertionSpeedMetersPerSecond: insertionSpeed,
    achievedPerigeeAltitudeMeters: orbit.perigeeAltitudeMeters,
    achievedApogeeAltitudeMeters: orbit.apogeeAltitudeMeters,
    achievedInclinationDegrees: orbit.inclinationDegrees,
    peakDynamicPressurePascals: peakDynamicPressure,
    peakMach,
    peakProperAccelerationG,
    gravityLossMetersPerSecond: gravityLoss,
    dragLossMetersPerSecond: dragLoss,
    success,
    warning: success
      ? null
      : liftoffCapable
        ? "The selected vehicle and guidance inputs did not achieve the requested stable parking orbit."
        : `No liftoff: initial thrust-to-weight ratio is ${initialThrustToWeightRatio.toFixed(3)}; it must exceed 1.000.`
  };
  const distanceMeters = sumPathLength(trajectory.map((point) => point.positionMeters));
  const insertionState: StateVector = {
    timestampIso: new Date(departure.getTime() + elapsed * 1_000).toISOString(),
    referenceFrame: "TEME",
    positionMeters: numeric.position,
    velocityMetersPerSecond: numeric.velocity,
    massKilograms: numeric.mass,
    properAccelerationMetersPerSecondSquared: null
  };

  return {
    insertionState,
    summary,
    leg: {
      id: "ground-to-parking-orbit-ascent",
      name: "Launch site to parking orbit",
      type: "launch-ascent",
      model: {
        name: "3-DOF staged point-mass ascent",
        fidelity: "numerical",
        referenceFrame: "TEME",
        propagator: `Fixed-step RK4 (${dt.toFixed(2)} s)`,
        forces: [
          "Inverse-square central Earth gravity",
          "Thrust with altitude-interpolated performance",
          "1976 U.S. Standard Atmosphere drag",
          "Rotating atmosphere"
        ],
        dataSource: "SpaceX Falcon User's Guide; NASA SMA mass/performance estimates",
        dataEpochIso: null
      },
      trajectory,
      metrics: {
        durationSeconds: elapsed,
        distanceMeters,
        deltaVMetersPerSecond: null,
        propellantKilograms: consumed,
        peakProperAccelerationG
      },
      assumptions: [
        {
          id: "point-mass-ascent",
          title: "Three-degree-of-freedom point mass",
          detail: "Translation is integrated in an Earth-centered inertial frame; vehicle attitude dynamics are not modeled.",
          consequence: "The path responds to mass, thrust, gravity, drag, and guidance, but cannot predict control-system behavior."
        },
        {
          id: "standard-atmosphere",
          title: "1976 standard, still atmosphere",
          detail: "Density, pressure, temperature, and sound speed use standard-atmosphere layer equations; the air co-rotates with Earth.",
          consequence: "Weather, winds aloft, humidity, and day-specific atmospheric variation are excluded."
        },
        {
          id: "open-guidance",
          title: "Educational pitch guidance",
          detail: "A transparent pitch program and altitude feedback replace SpaceX's proprietary guidance, navigation, and control.",
          consequence: "This is not an operational Falcon 9 trajectory or a launch-safety tool."
        },
        {
          id: "estimated-stage-masses",
          title: "Editable estimated stage masses",
          detail: "SpaceX does not publish a complete current mass model; defaults use explicitly approximate public NASA SMA values.",
          consequence: "Fuel use and performance are sensitivity estimates, not certified vehicle predictions."
        }
      ]
    }
  };
}

function evaluateDerivative(
  state: NumericState,
  elapsed: number,
  stageIndex: 1 | 2,
  stagingTime: number,
  orbitNormal: Vector3Meters,
  stage: RocketStageParameters,
  parameters: LaunchSimulationParameters,
  forcedThrottle?: number,
  guidanceMode: "ascent" | "circularization" = "ascent"
): Derivative {
  const radius = magnitude(state.position);
  const altitude = radius - EARTH_RADIUS_METERS;
  const atmosphere = getStandardAtmosphere(altitude);
  const pressureRatio = getPressureRatio(atmosphere.pressurePascals);
  const atmosphericVelocity = {
    x: -EARTH_ROTATION_RATE * state.position.y,
    y: EARTH_ROTATION_RATE * state.position.x,
    z: 0
  };
  const relativeVelocity = subtract(state.velocity, atmosphericVelocity);
  const relativeSpeed = magnitude(relativeVelocity);
  const dynamicPressure = 0.5 * atmosphere.densityKilogramsPerCubicMeter * relativeSpeed ** 2;
  const thrust = interpolate(stage.thrustVacuumNewtons, stage.thrustSeaLevelNewtons, pressureRatio);
  const specificImpulse = interpolate(
    stage.specificImpulseVacuumSeconds,
    stage.specificImpulseSeaLevelSeconds,
    pressureRatio
  );
  const throttle = forcedThrottle ?? getThrottle(state.mass, thrust, dynamicPressure, stage, parameters);
  const direction = getGuidanceDirection(
    state,
    elapsed,
    stageIndex,
    stagingTime,
    orbitNormal,
    parameters.targetParkingAltitudeMeters + 35_000,
    (thrust * throttle) / state.mass,
    guidanceMode
  );
  const thrustForce = scale(direction, thrust * throttle);
  const dragForce = relativeSpeed > 0 && atmosphere.densityKilogramsPerCubicMeter > 0
    ? scale(
        relativeVelocity,
        (-0.5 * atmosphere.densityKilogramsPerCubicMeter * parameters.dragCoefficient *
          parameters.referenceAreaSquareMeters * relativeSpeed) 
      )
    : { x: 0, y: 0, z: 0 };
  const gravityAcceleration = scale(
    state.position,
    -EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / radius ** 3
  );
  const properAcceleration = scale(add(thrustForce, dragForce), 1 / state.mass);
  const velocityRate = add(gravityAcceleration, properAcceleration);
  const velocityDirection = magnitude(state.velocity) > 0 ? normalize(state.velocity) : direction;

  return {
    positionRate: state.velocity,
    velocityRate,
    massRate: forcedThrottle === 0 ? 0 : -(thrust * throttle) / (specificImpulse * STANDARD_GRAVITY),
    properAcceleration,
    dynamicPressure,
    mach: atmosphere.speedOfSoundMetersPerSecond > 0
      ? relativeSpeed / atmosphere.speedOfSoundMetersPerSecond
      : 0,
    gravityLossRate: Math.max(0, -dot(gravityAcceleration, velocityDirection)),
    dragLossRate: magnitude(dragForce) / state.mass,
    throttle
  };
}

function rk4Step(
  state: NumericState,
  elapsed: number,
  dt: number,
  stageIndex: 1 | 2,
  stagingTime: number,
  normal: Vector3Meters,
  stage: RocketStageParameters,
  parameters: LaunchSimulationParameters,
  forcedThrottle?: number,
  guidanceMode: "ascent" | "circularization" = "ascent"
): NumericState {
  const derivative = (candidate: NumericState, time: number) =>
    evaluateDerivative(
      candidate,
      time,
      stageIndex,
      stagingTime,
      normal,
      stage,
      parameters,
      forcedThrottle,
      guidanceMode
    );
  const k1 = derivative(state, elapsed);
  const k2 = derivative(offsetState(state, k1, dt / 2), elapsed + dt / 2);
  const k3 = derivative(offsetState(state, k2, dt / 2), elapsed + dt / 2);
  const k4 = derivative(offsetState(state, k3, dt), elapsed + dt);

  return {
    position: weightedVector(state.position, k1.positionRate, k2.positionRate, k3.positionRate, k4.positionRate, dt),
    velocity: weightedVector(state.velocity, k1.velocityRate, k2.velocityRate, k3.velocityRate, k4.velocityRate, dt),
    mass: Math.max(
      1,
      state.mass + (dt / 6) * (k1.massRate + 2 * k2.massRate + 2 * k3.massRate + k4.massRate)
    )
  };
}

function offsetState(state: NumericState, derivative: Derivative, dt: number): NumericState {
  return {
    position: add(state.position, scale(derivative.positionRate, dt)),
    velocity: add(state.velocity, scale(derivative.velocityRate, dt)),
    mass: state.mass + derivative.massRate * dt
  };
}

function weightedVector(
  initial: Vector3Meters,
  k1: Vector3Meters,
  k2: Vector3Meters,
  k3: Vector3Meters,
  k4: Vector3Meters,
  dt: number
): Vector3Meters {
  return add(initial, scale(add(add(k1, scale(k2, 2)), add(scale(k3, 2), k4)), dt / 6));
}

function getGuidanceDirection(
  state: NumericState,
  elapsed: number,
  stageIndex: 1 | 2,
  stagingTime: number,
  orbitNormal: Vector3Meters,
  targetAltitude: number,
  thrustAcceleration: number,
  guidanceMode: "ascent" | "circularization"
): Vector3Meters {
  const up = normalize(state.position);
  let prograde = normalize(cross(orbitNormal, up));
  if (dot(prograde, state.velocity) < -1_000) {
    prograde = scale(prograde, -1);
  }
  const altitude = magnitude(state.position) - EARTH_RADIUS_METERS;
  const radialVelocity = dot(state.velocity, up);
  let pitchDegrees: number;
  const crossTrackCorrection = clamp(
    -dot(state.velocity, orbitNormal) / Math.max(thrustAcceleration * 30, 1),
    -0.22,
    0.22
  );

  if (guidanceMode === "circularization") {
    return normalize(add(prograde, scale(orbitNormal, crossTrackCorrection)));
  }

  if (stageIndex === 1) {
    pitchDegrees = interpolatePitchProgram(elapsed);
  } else {
    const stage2Elapsed = elapsed - stagingTime;
    const desiredRadialVelocity = clamp((targetAltitude - altitude) / 200, -100, 850);
    const horizontalVelocity = subtract(state.velocity, scale(up, radialVelocity));
    const curvatureAcceleration = magnitude(horizontalVelocity) ** 2 / magnitude(state.position);
    const gravityAcceleration =
      EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / magnitude(state.position) ** 2;
    const commandedRadialAcceleration = (desiredRadialVelocity - radialVelocity) / 20;
    const requiredThrustRadialAcceleration =
      commandedRadialAcceleration + gravityAcceleration - curvatureAcceleration;
    const rawPitchDegrees =
      Math.asin(clamp(requiredThrustRadialAcceleration / thrustAcceleration, -0.12, 0.55)) *
      RADIANS_TO_DEGREES;
    const initialLimit = Math.max(12, 32 - stage2Elapsed * 0.045);
    pitchDegrees = clamp(rawPitchDegrees, -7, initialLimit);
  }

  const pitch = pitchDegrees / RADIANS_TO_DEGREES;

  return normalize(
    add(
      add(scale(prograde, Math.cos(pitch)), scale(up, Math.sin(pitch))),
      scale(orbitNormal, crossTrackCorrection)
    )
  );
}

function interpolatePitchProgram(elapsed: number): number {
  if (elapsed <= 8) return 90;
  if (elapsed <= 35) return lerp(90, 72, (elapsed - 8) / 27);
  if (elapsed <= 80) return lerp(72, 42, (elapsed - 35) / 45);
  if (elapsed <= 130) return lerp(42, 18, (elapsed - 80) / 50);
  return lerp(18, 12, Math.min(1, (elapsed - 130) / 30));
}

function getThrottle(
  mass: number,
  thrust: number,
  dynamicPressure: number,
  stage: RocketStageParameters,
  parameters: LaunchSimulationParameters
): number {
  const accelerationLimit =
    (parameters.maximumProperAccelerationG * STANDARD_GRAVITY * mass) / thrust;
  const qLimit = dynamicPressure > parameters.maximumDynamicPressurePascals * 0.9
    ? parameters.maximumDynamicPressurePascals / dynamicPressure
    : 1;

  return clamp(Math.min(1, accelerationLimit, qLimit), stage.minimumThrottle, 1);
}

function getOsculatingOrbit(position: Vector3Meters, velocity: Vector3Meters): {
  perigeeAltitudeMeters: number;
  apogeeAltitudeMeters: number;
  inclinationDegrees: number;
} {
  const radius = magnitude(position);
  const speedSquared = dot(velocity, velocity);
  const angularMomentum = cross(position, velocity);
  const hMagnitude = magnitude(angularMomentum);
  const eccentricityVector = subtract(
    scale(cross(velocity, angularMomentum), 1 / EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2),
    scale(position, 1 / radius)
  );
  const eccentricity = magnitude(eccentricityVector);
  const specificEnergy = speedSquared / 2 - EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / radius;
  const semiMajorAxis = -EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / (2 * specificEnergy);
  const validEllipse = specificEnergy < 0 && eccentricity < 1;

  return {
    perigeeAltitudeMeters: validEllipse
      ? semiMajorAxis * (1 - eccentricity) - EARTH_RADIUS_METERS
      : -EARTH_RADIUS_METERS,
    apogeeAltitudeMeters: validEllipse
      ? semiMajorAxis * (1 + eccentricity) - EARTH_RADIUS_METERS
      : Number.POSITIVE_INFINITY,
    inclinationDegrees: Math.acos(clamp(angularMomentum.z / hMagnitude, -1, 1)) * RADIANS_TO_DEGREES
  };
}

function pushTrajectoryPoint(
  trajectory: TrajectoryPoint[],
  state: NumericState,
  departure: Date,
  elapsed: number,
  label: string,
  properAcceleration: Vector3Meters | null
): void {
  trajectory.push({
    label,
    elapsedSeconds: elapsed,
    timestampIso: new Date(departure.getTime() + elapsed * 1_000).toISOString(),
    referenceFrame: "TEME",
    positionMeters: state.position,
    velocityMetersPerSecond: state.velocity,
    massKilograms: state.mass,
    properAccelerationMetersPerSecondSquared: properAcceleration
  });
}

function getInitialMass(parameters: LaunchSimulationParameters): number {
  return (
    parameters.payloadMassKilograms +
    parameters.fairingMassKilograms +
    parameters.stage1.dryMassKilograms +
    parameters.stage1.propellantMassKilograms +
    parameters.stage2.dryMassKilograms +
    parameters.stage2.propellantMassKilograms
  );
}

function interpolate(vacuum: number, seaLevel: number, pressureRatio: number): number {
  return vacuum + (seaLevel - vacuum) * pressureRatio;
}

function lerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

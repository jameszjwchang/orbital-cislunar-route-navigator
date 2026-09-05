import {
  EARTH_RADIUS_METERS,
  EARTH_ROTATION_RATE_RAD_PER_S
} from "./constants";
import {
  EARTH_OBLATE_GRAVITY_MODEL,
  oblateEarthGravityAcceleration
} from "./gravity";
import {
  wgs84GeodeticHeightMeters,
  wgs84SurfaceNormal
} from "./earthGeometry";
import {
  EARTH_CENTRAL_BODY,
  STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED as STANDARD_GRAVITY,
  cartesianStateToClassicalElements
} from "./physicsKernel";
import { getStandardAtmosphere, getPressureRatio } from "./standardAtmosphere";
import type {
  LaunchAccelerationPhase,
  LaunchSimulationParameters,
  LaunchSimulationSummary,
  MissionLeg,
  RocketStageParameters,
  StateVector,
  TrajectoryPoint,
  Vector3Meters
} from "./types";
import { add, cross, dot, magnitude, normalize, scale, subtract, sumPathLength } from "./vectors";

const MAXIMUM_SIMULATION_SECONDS = 1_800;
const TRAJECTORY_SAMPLE_INTERVAL_SECONDS = 2;
const RADIANS_TO_DEGREES = 180 / Math.PI;
const MINIMUM_SUPPORTED_PERIGEE_ALTITUDE_METERS = 180_000;
// Continuing a high-acceleration upper-stage burn merely to cross an arbitrary
// 90 km threshold can add hundreds of kilometres after the target apogee has
// already been reached. This retains a conservative atmospheric floor while
// allowing the actual energy/apogee event to command cutoff.
const MINIMUM_UPPER_STAGE_CUTOFF_ALTITUDE_METERS = 70_000;
const MAXIMUM_PLANE_ALIGNMENT_ERROR_DEGREES = 1;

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
  thrustAccelerationMetersPerSecondSquared: number;
  properAcceleration: Vector3Meters;
  dynamicPressure: number;
  mach: number;
  gravityLossRate: number;
  dragLossRate: number;
  throttle: number;
  accelerationLimitActive: boolean;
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
  let parkingOrbitTargetReached = false;
  let stagePropellant = parameters.stage1.propellantMassKilograms;
  let fairingAttached = true;
  let stagingTime = 0;
  let stage1BurnTime = 0;
  let stage2BurnTime = 0;
  let peakDynamicPressure = 0;
  let peakMach = 0;
  let peakProperAccelerationG = 0;
  let peakProperAccelerationElapsedSeconds: number | null = null;
  let peakProperAccelerationPhase: LaunchAccelerationPhase | null = null;
  let accelerationLimitActiveSeconds = 0;
  let gravityLoss = 0;
  let dragLoss = 0;
  let ascentDelivered = 0;
  let consumed = 0;
  let lastSampleTime = -Infinity;
  const trajectory: TrajectoryPoint[] = [];
  const dt = parameters.integrationTimeStepSeconds;
  const normal = normalize(targetOrbitNormal);
  const initialGravityMetersPerSecondSquared =
    magnitude(
      oblateEarthGravityAcceleration(
        initialPositionMeters,
        EARTH_OBLATE_GRAVITY_MODEL
      )
    );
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
    let step = engineOn
      ? Math.min(phaseStep, stagePropellant / Math.max(-derivative.massRate, 1e-9))
      : phaseStep;
    const massBeforeStep = numeric.mass;
    let integratedStep = rk4Step(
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
    if (
      stageIndex === 2 &&
      !hasReachedUpperStageTransition(numeric, upperStagePhase, parameters) &&
      hasReachedUpperStageTransition(
        integratedStep.state,
        upperStagePhase,
        parameters
      )
    ) {
      const initialState = numeric;
      step = localizeTransitionStep(
        step,
        (candidateStep) => rk4Step(
          initialState,
          elapsed,
          candidateStep,
          stageIndex,
          stagingTime,
          normal,
          stage,
          parameters,
          engineOn ? undefined : 0,
          guidanceMode
        ).state,
        (candidate) => hasReachedUpperStageTransition(
          candidate,
          upperStagePhase,
          parameters
        )
      );
      integratedStep = rk4Step(
        initialState,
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
    }
    const integratedState = integratedStep.state;
    const burned = engineOn
      ? Math.min(stagePropellant, Math.max(0, massBeforeStep - integratedState.mass))
      : 0;
    numeric = {
      ...integratedState,
      mass: massBeforeStep - burned
    };
    stagePropellant -= burned;
    consumed += burned;
    ascentDelivered += integratedStep.deliveredThrustDeltaVMetersPerSecond;
    elapsed += step;

    if (stageIndex === 1) {
      stage1BurnTime += step;
    } else if (engineOn) {
      stage2BurnTime += step;
    }

    peakDynamicPressure = Math.max(
      peakDynamicPressure,
      integratedStep.peakDynamicPressurePascals
    );
    peakMach = Math.max(peakMach, integratedStep.peakMach);
    const stepPeakProperAccelerationG =
      integratedStep.peakProperAccelerationMetersPerSecondSquared /
      STANDARD_GRAVITY;
    if (stepPeakProperAccelerationG > peakProperAccelerationG) {
      peakProperAccelerationG = stepPeakProperAccelerationG;
      peakProperAccelerationElapsedSeconds =
        elapsed - step + integratedStep.peakProperAccelerationOffsetSeconds;
      peakProperAccelerationPhase = getAccelerationPhase(
        stageIndex,
        upperStagePhase
      );
    }
    if (engineOn) {
      accelerationLimitActiveSeconds +=
        integratedStep.accelerationLimitActiveSeconds;
    }
    if (engineOn) {
      gravityLoss += integratedStep.gravityLossMetersPerSecond;
    }
    dragLoss += integratedStep.dragLossMetersPerSecond;

    const altitude = wgs84GeodeticHeightMeters(numeric.position);
    if (stageIndex === 2 && fairingAttached && altitude >= 110_000) {
      numeric.mass -= parameters.fairingMassKilograms;
      fairingAttached = false;
      pushTrajectoryPoint(
        trajectory,
        numeric,
        departure,
        elapsed,
        "Fairing separation",
        integratedStep.endingProperAcceleration
      );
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
        integratedStep.endingProperAcceleration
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

    if (stageIndex === 2 && upperStagePhase === "insertion-burn") {
      if (hasReachedUpperStageTransition(numeric, upperStagePhase, parameters)) {
        upperStagePhase = "coast";
        pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "First second-stage cutoff", null);
        lastSampleTime = elapsed;
        continue;
      }
    } else if (stageIndex === 2 && upperStagePhase === "coast") {
      if (hasReachedUpperStageTransition(numeric, upperStagePhase, parameters)) {
        upperStagePhase = "circularization-burn";
        pushTrajectoryPoint(trajectory, numeric, departure, elapsed, "Second-stage restart", null);
        lastSampleTime = elapsed;
        continue;
      }
    } else if (
      stageIndex === 2 &&
      upperStagePhase === "circularization-burn" &&
      hasReachedUpperStageTransition(numeric, upperStagePhase, parameters)
    ) {
      parkingOrbitTargetReached = true;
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
    pushTrajectoryPoint(
      trajectory,
      numeric,
      departure,
      elapsed,
      parkingOrbitTargetReached
        ? "Parking-orbit insertion cutoff"
        : stagePropellant <= 0.01
          ? "Propellant depletion"
          : "Simulation termination",
      null
    );
  }
  const orbit = getOsculatingOrbit(numeric.position, numeric.velocity);
  const achievedOrbitNormal = normalize(cross(numeric.position, numeric.velocity));
  const achievedPlaneAlignmentErrorDegrees = Math.acos(clamp(
    dot(achievedOrbitNormal, normal),
    -1,
    1
  )) * RADIANS_TO_DEGREES;
  const insertionAltitude = wgs84GeodeticHeightMeters(numeric.position);
  const insertionSpeed = magnitude(numeric.velocity);
  const targetTolerance = 30_000;
  const success =
    parkingOrbitTargetReached &&
    orbit.perigeeAltitudeMeters >= Math.max(
      parameters.targetParkingAltitudeMeters - targetTolerance,
      MINIMUM_SUPPORTED_PERIGEE_ALTITUDE_METERS
    ) &&
    orbit.apogeeAltitudeMeters >= parameters.targetParkingAltitudeMeters - targetTolerance &&
    orbit.apogeeAltitudeMeters <= parameters.targetParkingAltitudeMeters + targetTolerance &&
    achievedPlaneAlignmentErrorDegrees <= MAXIMUM_PLANE_ALIGNMENT_ERROR_DEGREES;
  const totalPropellantCapacity =
    parameters.stage1.propellantMassKilograms + parameters.stage2.propellantMassKilograms;
  const propellantRemaining = Math.max(totalPropellantCapacity - consumed, 0);
  const failureReason = success
    ? null
    : liftoffCapable
      ? "parking-orbit-not-achieved"
      : "insufficient-liftoff-thrust";
  const dynamicPressureTargetExceeded =
    peakDynamicPressure > parameters.maximumDynamicPressurePascals;
  const accelerationLimitExceeded =
    peakProperAccelerationG > parameters.maximumProperAccelerationG + 0.02;
  const controlWarnings = [
    accelerationLimitExceeded
      ? `The ${parameters.maximumProperAccelerationG.toFixed(2)} g acceleration cap was exceeded because the modeled engine minimum throttle could not hold it; peak proper acceleration reached ${peakProperAccelerationG.toFixed(2)} g.`
      : null,
    dynamicPressureTargetExceeded
      ? `Max-Q target exceeded: ${(peakDynamicPressure / 1000).toFixed(1)} kPa peak versus a ${(parameters.maximumDynamicPressurePascals / 1000).toFixed(1)} kPa target. The simplified reactive throttle controller does not guarantee this pressure target; this result does not identify minimum throttle as the cause.`
      : null
  ].filter((warning): warning is string => warning !== null);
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
    achievedPlaneAlignmentErrorDegrees,
    peakDynamicPressurePascals: peakDynamicPressure,
    dynamicPressureTargetPascals: parameters.maximumDynamicPressurePascals,
    dynamicPressureTargetExceeded,
    peakMach,
    peakProperAccelerationG,
    peakProperAccelerationElapsedSeconds,
    peakProperAccelerationPhase,
    accelerationLimitG: parameters.maximumProperAccelerationG,
    accelerationLimitActiveSeconds,
    accelerationLimitExceeded,
    gravityLossMetersPerSecond: gravityLoss,
    dragLossMetersPerSecond: dragLoss,
    success,
    warning: success
      ? controlWarnings.length > 0
        ? controlWarnings.join(" ")
        : null
      : liftoffCapable
        ? "The selected vehicle and guidance inputs did not achieve the requested parking-orbit bounds."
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
          "Central Earth gravity with J2 oblateness",
          "Thrust with altitude-interpolated performance",
          "1976 U.S. Standard Atmosphere drag",
          "Rotating atmosphere",
          "Idealized acceleration-cap and Max-Q throttle commands"
        ],
        dataSource: "SpaceX Falcon User's Guide; NASA SMA mass/performance estimates",
        dataEpochIso: null
      },
      trajectory,
      metrics: {
        durationSeconds: elapsed,
        distanceMeters,
        ascentDeliveredMetersPerSecond: ascentDelivered,
        impulsiveManeuversMetersPerSecond: 0,
        finiteBurnDeliveredMetersPerSecond: 0,
        totalModeledMetersPerSecond: ascentDelivered,
        deltaVMetersPerSecond: ascentDelivered,
        ascentPropellantKilograms: consumed,
        spacecraftPropellantKilograms: 0,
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
          detail: "A transparent pitch program and altitude feedback replace SpaceX's proprietary guidance, navigation, and control. An ideal throttle command enforces the selected acceleration cap whenever engine minimum throttle permits it; route success also requires the final orbit plane to be within 1 degree of the commanded ISS plane.",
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
  const altitude = wgs84GeodeticHeightMeters(state.position);
  const atmosphere = getStandardAtmosphere(altitude);
  const pressureRatio = getPressureRatio(atmosphere.pressurePascals);
  const atmosphericVelocity = {
    x: -EARTH_ROTATION_RATE_RAD_PER_S * state.position.y,
    y: EARTH_ROTATION_RATE_RAD_PER_S * state.position.x,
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
  const throttleCommand = forcedThrottle === undefined
    ? getThrottleCommand(state.mass, thrust, dynamicPressure, stage, parameters)
    : {
        throttle: forcedThrottle,
        accelerationLimitActive: false
      };
  const throttle = throttleCommand.throttle;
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
  const gravityAcceleration = oblateEarthGravityAcceleration(
    state.position,
    EARTH_OBLATE_GRAVITY_MODEL
  );
  const properAcceleration = scale(add(thrustForce, dragForce), 1 / state.mass);
  const velocityRate = add(gravityAcceleration, properAcceleration);
  const velocityDirection = magnitude(state.velocity) > 0 ? normalize(state.velocity) : direction;

  return {
    positionRate: state.velocity,
    velocityRate,
    massRate: forcedThrottle === 0 ? 0 : -(thrust * throttle) / (specificImpulse * STANDARD_GRAVITY),
    thrustAccelerationMetersPerSecondSquared: magnitude(thrustForce) / state.mass,
    properAcceleration,
    dynamicPressure,
    mach: atmosphere.speedOfSoundMetersPerSecond > 0
      ? relativeSpeed / atmosphere.speedOfSoundMetersPerSecond
      : 0,
    gravityLossRate: Math.max(0, -dot(gravityAcceleration, velocityDirection)),
    dragLossRate: magnitude(dragForce) / state.mass,
    throttle,
    accelerationLimitActive: throttleCommand.accelerationLimitActive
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
): {
  state: NumericState;
  deliveredThrustDeltaVMetersPerSecond: number;
  gravityLossMetersPerSecond: number;
  dragLossMetersPerSecond: number;
  peakDynamicPressurePascals: number;
  peakMach: number;
  peakProperAccelerationMetersPerSecondSquared: number;
  peakProperAccelerationOffsetSeconds: number;
  accelerationLimitActiveSeconds: number;
  endingProperAcceleration: Vector3Meters;
} {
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
  const properAccelerationSamples = [
    { magnitude: magnitude(k1.properAcceleration), offsetSeconds: 0 },
    { magnitude: magnitude(k2.properAcceleration), offsetSeconds: dt / 2 },
    { magnitude: magnitude(k3.properAcceleration), offsetSeconds: dt / 2 },
    { magnitude: magnitude(k4.properAcceleration), offsetSeconds: dt }
  ];
  const peakProperAccelerationSample = properAccelerationSamples.reduce(
    (peak, sample) => sample.magnitude > peak.magnitude ? sample : peak
  );

  return {
    state: {
      position: weightedVector(state.position, k1.positionRate, k2.positionRate, k3.positionRate, k4.positionRate, dt),
      velocity: weightedVector(state.velocity, k1.velocityRate, k2.velocityRate, k3.velocityRate, k4.velocityRate, dt),
      mass: Math.max(
        1,
        state.mass + (dt / 6) * (k1.massRate + 2 * k2.massRate + 2 * k3.massRate + k4.massRate)
      )
    },
    deliveredThrustDeltaVMetersPerSecond:
      (dt / 6) *
      (k1.thrustAccelerationMetersPerSecondSquared +
        2 * k2.thrustAccelerationMetersPerSecondSquared +
        2 * k3.thrustAccelerationMetersPerSecondSquared +
        k4.thrustAccelerationMetersPerSecondSquared),
    gravityLossMetersPerSecond:
      (dt / 6) *
      (k1.gravityLossRate +
        2 * k2.gravityLossRate +
        2 * k3.gravityLossRate +
        k4.gravityLossRate),
    dragLossMetersPerSecond:
      (dt / 6) *
      (k1.dragLossRate +
        2 * k2.dragLossRate +
        2 * k3.dragLossRate +
        k4.dragLossRate),
    peakDynamicPressurePascals: Math.max(
      k1.dynamicPressure,
      k2.dynamicPressure,
      k3.dynamicPressure,
      k4.dynamicPressure
    ),
    peakMach: Math.max(k1.mach, k2.mach, k3.mach, k4.mach),
    peakProperAccelerationMetersPerSecondSquared:
      peakProperAccelerationSample.magnitude,
    peakProperAccelerationOffsetSeconds:
      peakProperAccelerationSample.offsetSeconds,
    accelerationLimitActiveSeconds:
      (dt / 6) *
      (Number(k1.accelerationLimitActive) +
        2 * Number(k2.accelerationLimitActive) +
        2 * Number(k3.accelerationLimitActive) +
        Number(k4.accelerationLimitActive)),
    endingProperAcceleration: k4.properAcceleration
  };
}

function hasReachedUpperStageTransition(
  state: NumericState,
  phase: UpperStagePhase,
  parameters: LaunchSimulationParameters
): boolean {
  const altitude = wgs84GeodeticHeightMeters(state.position);
  const orbit = getOsculatingOrbit(state.position, state.velocity);

  if (phase === "insertion-burn") {
    return altitude >= MINIMUM_UPPER_STAGE_CUTOFF_ALTITUDE_METERS &&
      orbit.apogeeAltitudeMeters >= parameters.targetParkingAltitudeMeters;
  }

  if (phase === "coast") {
    const radialVelocity = dot(
      state.velocity,
      normalize(state.position)
    );
    return radialVelocity <= 0 &&
      altitude >= parameters.targetParkingAltitudeMeters - 30_000;
  }

  return orbit.perigeeAltitudeMeters >= Math.max(
    parameters.targetParkingAltitudeMeters - 5_000,
    MINIMUM_SUPPORTED_PERIGEE_ALTITUDE_METERS
  );
}

function localizeTransitionStep(
  fullStepSeconds: number,
  stateAtStep: (stepSeconds: number) => NumericState,
  predicate: (state: NumericState) => boolean
): number {
  let lower = 0;
  let upper = fullStepSeconds;

  for (let iteration = 0; iteration < 32; iteration += 1) {
    const middle = (lower + upper) / 2;
    if (predicate(stateAtStep(middle))) {
      upper = middle;
    } else {
      lower = middle;
    }
  }

  return upper;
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
  const up = guidanceMode === "circularization"
    ? normalize(state.position)
    : wgs84SurfaceNormal(state.position);
  let prograde = normalize(cross(orbitNormal, up));
  if (dot(prograde, state.velocity) < -1_000) {
    prograde = scale(prograde, -1);
  }
  const altitude = wgs84GeodeticHeightMeters(state.position);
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
    const gravityAcceleration = magnitude(
      oblateEarthGravityAcceleration(
        state.position,
        EARTH_OBLATE_GRAVITY_MODEL
      )
    );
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

function getThrottleCommand(
  mass: number,
  thrust: number,
  dynamicPressure: number,
  stage: RocketStageParameters,
  parameters: LaunchSimulationParameters
): { throttle: number; accelerationLimitActive: boolean } {
  const accelerationLimit =
    (parameters.maximumProperAccelerationG * STANDARD_GRAVITY * mass) / thrust;
  // This reactive ratio reduces thrust only above the target. It is not a
  // predictive pressure limiter, and overshoot alone cannot establish its cause.
  const qLimit = dynamicPressure > parameters.maximumDynamicPressurePascals * 0.9
    ? parameters.maximumDynamicPressurePascals / dynamicPressure
    : 1;

  return {
    throttle: clamp(
      Math.min(1, accelerationLimit, qLimit),
      stage.minimumThrottle,
      1
    ),
    accelerationLimitActive:
      accelerationLimit < Math.min(1, qLimit) - 1e-12
  };
}

function getAccelerationPhase(
  stageIndex: 1 | 2,
  upperStagePhase: UpperStagePhase
): LaunchAccelerationPhase {
  if (stageIndex === 1) return "first-stage ascent";
  return upperStagePhase === "circularization-burn"
    ? "second-stage circularization burn"
    : "second-stage insertion burn";
}

function getOsculatingOrbit(position: Vector3Meters, velocity: Vector3Meters): {
  perigeeAltitudeMeters: number;
  apogeeAltitudeMeters: number;
  inclinationDegrees: number;
} {
  const elements = cartesianStateToClassicalElements(EARTH_CENTRAL_BODY, {
    positionMeters: position,
    velocityMetersPerSecond: velocity
  });

  return {
    perigeeAltitudeMeters:
      elements.periapsisRadiusMeters - EARTH_RADIUS_METERS,
    apogeeAltitudeMeters: elements.apoapsisRadiusMeters === null
      ? Number.POSITIVE_INFINITY
      : elements.apoapsisRadiusMeters - EARTH_RADIUS_METERS,
    inclinationDegrees: elements.inclinationRadians * RADIANS_TO_DEGREES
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

export type RouteType = "earth-to-orbit" | "earth-to-moon";
export type TargetId = "iss" | "moon";
export type RendezvousProfileMode = "fastest" | "minimum-fuel" | "balanced";
export type LaunchAccelerationPhase =
  | "first-stage ascent"
  | "second-stage insertion burn"
  | "second-stage circularization burn";

export type ReferenceFrame = "TEME" | "ITRF" | "MOON_FIXED";
export type MissionLegType =
  | "launch-ascent"
  | "parking-orbit-coast"
  | "parking-orbit"
  | "transfer"
  | "orbit-insertion"
  | "lunar-transfer";
export type ModelFidelity = "conceptual" | "analytical" | "numerical";

export interface LaunchSite {
  id: string;
  name: string;
  country: string;
  latitudeDeg: number;
  longitudeDeg: number;
  notes: string;
}

export interface Vector3Meters {
  x: number;
  y: number;
  z: number;
}

export interface StateVector {
  timestampIso: string;
  referenceFrame: ReferenceFrame;
  positionMeters: Vector3Meters;
  velocityMetersPerSecond: Vector3Meters;
  massKilograms: number | null;
  properAccelerationMetersPerSecondSquared: Vector3Meters | null;
}

export interface TrajectoryPoint extends StateVector {
  label: string;
  elapsedSeconds: number;
}

export interface RouteMetrics {
  durationSeconds: number;
  distanceMeters: number;
  /** Integrated thrust acceleration delivered during modeled ascent burns. */
  ascentDeliveredMetersPerSecond: number | null;
  /** Sum of modeled instantaneous maneuver magnitudes. */
  impulsiveManeuversMetersPerSecond: number | null;
  /** Integrated thrust acceleration delivered after parking-orbit insertion. */
  finiteBurnDeliveredMetersPerSecond: number | null;
  /** Sum of all modeled ascent-delivered, finite-burn, and impulsive contributions. */
  totalModeledMetersPerSecond: number | null;
  /** Backward-compatible alias for totalModeledMetersPerSecond when available. */
  deltaVMetersPerSecond: number | null;
  /** Propellant consumed by the modeled launch-ascent leg, when present. */
  ascentPropellantKilograms: number | null;
  /** Propellant consumed by the payload spacecraft after launch-vehicle separation. */
  spacecraftPropellantKilograms: number | null;
  /**
   * Total propellant across every modeled propulsive leg. Null when any required
   * propulsion or vehicle-mass model is missing.
   */
  propellantKilograms: number | null;
  peakProperAccelerationG: number | null;
}

export interface RocketStageParameters {
  name: string;
  dryMassKilograms: number;
  propellantMassKilograms: number;
  thrustSeaLevelNewtons: number;
  thrustVacuumNewtons: number;
  specificImpulseSeaLevelSeconds: number;
  specificImpulseVacuumSeconds: number;
  minimumThrottle: number;
}

export interface LaunchSimulationParameters {
  vehicleId: "falcon-9-block-5";
  payloadMassKilograms: number;
  fairingMassKilograms: number;
  referenceAreaSquareMeters: number;
  dragCoefficient: number;
  targetParkingAltitudeMeters: number;
  maximumProperAccelerationG: number;
  maximumDynamicPressurePascals: number;
  integrationTimeStepSeconds: number;
  stage1: RocketStageParameters;
  stage2: RocketStageParameters;
}

export interface TransferVehicleParameters {
  propellantMassKilograms: number;
  thrustNewtons: number;
  specificImpulseSeconds: number;
  maximumProperAccelerationG: number;
  integrationTimeStepSeconds: number;
}

export interface LaunchWindowSuggestion {
  id: string;
  departureTimeIso: string;
  launchAzimuthDegrees: number;
  planeAlignmentErrorDegrees: number;
  opportunity: "ascending-plane" | "descending-plane";
  profile: {
    mode: RendezvousProfileMode;
    modeledRouteDurationSeconds: number;
    parkingOrbitWaitSeconds: number;
    transferDurationSeconds: number;
    rendezvousDeltaVMetersPerSecond: number;
    rankingScore: number;
  } | null;
}

export type LaunchProfileRankings = Record<
  RendezvousProfileMode,
  LaunchWindowSuggestion[]
>;

export interface LaunchProfileSearchSummary {
  launchOpportunityCount: number;
  evaluatedPointCount: number;
  admissibleCandidateCount: number;
}

export interface LaunchSimulationSummary {
  vehicleName: string;
  liftoffCapable: boolean;
  initialThrustToWeightRatio: number;
  failureReason: "insufficient-liftoff-thrust" | "parking-orbit-not-achieved" | null;
  initialMassKilograms: number;
  finalMassKilograms: number;
  totalPropellantCapacityKilograms: number;
  propellantConsumedKilograms: number;
  propellantRemainingKilograms: number;
  stage1BurnTimeSeconds: number;
  stage2BurnTimeSeconds: number;
  stagingTimeSeconds: number;
  insertionAltitudeMeters: number;
  insertionSpeedMetersPerSecond: number;
  achievedPerigeeAltitudeMeters: number;
  achievedApogeeAltitudeMeters: number;
  achievedInclinationDegrees: number;
  achievedPlaneAlignmentErrorDegrees: number;
  peakDynamicPressurePascals: number;
  dynamicPressureTargetPascals: number;
  dynamicPressureTargetExceeded: boolean;
  peakMach: number;
  peakProperAccelerationG: number;
  peakProperAccelerationElapsedSeconds: number | null;
  peakProperAccelerationPhase: LaunchAccelerationPhase | null;
  accelerationLimitG: number;
  /** Powered-flight time during which the ideal controller requested acceleration throttling. */
  accelerationLimitActiveSeconds: number;
  /** True when minimum throttle or another modeled force prevented the requested cap. */
  accelerationLimitExceeded: boolean;
  gravityLossMetersPerSecond: number;
  dragLossMetersPerSecond: number;
  success: boolean;
  warning: string | null;
}

export interface TransferSimulationSummary {
  vehicleName: string;
  initialMassKilograms: number;
  dryMassKilograms: number;
  finalMassKilograms: number;
  propellantCapacityKilograms: number;
  propellantConsumedKilograms: number;
  propellantRemainingKilograms: number;
  departureBurnDurationSeconds: number;
  arrivalBurnDurationSeconds: number;
  peakProperAccelerationG: number;
  accelerationLimitG: number;
  boundaryVelocityErrorMetersPerSecond: number;
}

export interface AlternativeLaunchTrajectory {
  window: LaunchWindowSuggestion;
  trajectory: TrajectoryPoint[];
  success: boolean;
}

export interface ModelAssumption {
  id: string;
  title: string;
  detail: string;
  consequence: string;
}

export interface DynamicsModel {
  name: string;
  fidelity: ModelFidelity;
  referenceFrame: ReferenceFrame;
  propagator: string;
  forces: string[];
  dataSource: string | null;
  dataEpochIso: string | null;
}

export interface MissionLeg {
  id: string;
  name: string;
  type: MissionLegType;
  model: DynamicsModel;
  trajectory: TrajectoryPoint[];
  metrics: RouteMetrics;
  assumptions: ModelAssumption[];
}

export interface RouteRequest {
  routeType: RouteType;
  launchSiteId: string;
  targetId: TargetId;
  departureTimeIso: string;
  autoSelectLaunchWindow: boolean;
  rendezvousProfileMode: RendezvousProfileMode;
  launchParameters: LaunchSimulationParameters;
  transferVehicleParameters: TransferVehicleParameters;
}

export interface TargetSnapshot {
  id: TargetId;
  name: string;
  noradCatalogId: number | null;
  state: StateVector;
  /** Geodetic height above the reference ellipsoid. */
  altitudeMeters: number;
  /** Distance from the Earth's center, used by orbital dynamics. */
  geocentricRadiusMeters: number;
  speedMetersPerSecond: number;
  dataSource: string;
  dataEpochIso: string;
  /** Absolute time separation between the modeled state and source-data epoch. */
  dataAgeSeconds: number;
}

export interface RouteResult extends RouteRequest {
  id: string;
  targetName: string;
  legs: MissionLeg[];
  metrics: RouteMetrics;
  assumptions: ModelAssumption[];
  targetSnapshot: TargetSnapshot | null;
  targetTrajectory: TrajectoryPoint[];
  launchWindows: LaunchWindowSuggestion[];
  /** Top distinct launch opportunities scored from one shared candidate search. */
  launchProfileRankings: LaunchProfileRankings;
  launchProfileSearchSummary: LaunchProfileSearchSummary | null;
  launchSummary: LaunchSimulationSummary | null;
  transferSummary: TransferSimulationSummary | null;
  planningFailure: {
    code: "rendezvous-candidate-not-found";
    message: string;
  } | null;
  alternativeLaunchTrajectories: AlternativeLaunchTrajectory[];
  generatedAtIso: string;
}

export interface Assumption {
  title: string;
  detail: string;
}

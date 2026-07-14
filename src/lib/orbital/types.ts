export type RouteType = "earth-to-orbit" | "earth-to-moon";
export type TargetId = "iss" | "moon";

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
  deltaVMetersPerSecond: number | null;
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

export interface LaunchWindowSuggestion {
  id: string;
  departureTimeIso: string;
  launchAzimuthDegrees: number;
  planeAlignmentErrorDegrees: number;
  opportunity: "ascending-plane" | "descending-plane";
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
  peakDynamicPressurePascals: number;
  peakMach: number;
  peakProperAccelerationG: number;
  gravityLossMetersPerSecond: number;
  dragLossMetersPerSecond: number;
  success: boolean;
  warning: string | null;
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
  launchParameters: LaunchSimulationParameters;
}

export interface TargetSnapshot {
  id: TargetId;
  name: string;
  noradCatalogId: number | null;
  state: StateVector;
  altitudeMeters: number;
  speedMetersPerSecond: number;
  dataSource: string;
  dataEpochIso: string;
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
  launchSummary: LaunchSimulationSummary | null;
  alternativeLaunchTrajectories: AlternativeLaunchTrajectory[];
  generatedAtIso: string;
}

export interface Assumption {
  title: string;
  detail: string;
}

export type RouteType = "earth-to-orbit" | "earth-to-moon";
export type TargetId = "iss" | "moon";

export type ReferenceFrame = "TEME" | "ITRF" | "MOON_FIXED";
export type MissionLegType =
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
  generatedAtIso: string;
}

export interface Assumption {
  title: string;
  detail: string;
}

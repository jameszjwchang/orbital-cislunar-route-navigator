export type RouteType = "earth-to-orbit" | "earth-to-moon";
export type TargetId = "low-earth-orbit" | "moon";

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

export interface TrajectoryPoint {
  label: string;
  elapsedSeconds: number;
  positionMeters: Vector3Meters;
}

export interface RouteRequest {
  routeType: RouteType;
  launchSiteId: string;
  targetId: TargetId;
}

export interface RouteResult extends RouteRequest {
  id: string;
  targetName: string;
  estimatedTravelTime: string;
  deltaVCategory: "Low" | "Medium" | "High" | "Very High";
  modelType: string;
  assumptionLevel: string;
  trajectory: TrajectoryPoint[];
  generatedAtIso: string;
}

export interface Assumption {
  title: string;
  detail: string;
}

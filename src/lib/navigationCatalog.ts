import { DEFAULT_FALCON_9_PARAMETERS } from "./orbital/launchVehicles";
import { DEFAULT_TRANSFER_VEHICLE_PARAMETERS } from "./orbital/transferVehicles";
import type { RouteType, TargetId } from "./orbital/types";

export interface Destination {
  id: string;
  name: string;
  group: "Space stations" | "Moon";
  kind: "station" | "lunar-orbit" | "lunar-surface" | "preview";
  status: "calculated" | "conceptual" | "unavailable";
  description: string;
  solver?: { routeType: RouteType; targetId: TargetId };
  /** Surface destinations can supply a body-fixed landing coordinate. */
  location?: { latitudeDeg: number; longitudeDeg: number };
}

export const DESTINATIONS: Destination[] = [
  { id: "iss", name: "International Space Station", group: "Space stations", kind: "station", status: "calculated", description: "Calculated educational model. Ends at a modeled intercept; docking is excluded.", solver: { routeType: "earth-to-orbit", targetId: "iss" } },
  { id: "tiangong", name: "Tiangong", group: "Space stations", kind: "station", status: "unavailable", description: "Tiangong route planning is not implemented yet." },
  { id: "moon", name: "Moon overview", group: "Moon", kind: "preview", status: "conceptual", description: "Concept preview only. This arc is not a calculated flight or landing trajectory.", solver: { routeType: "earth-to-moon", targetId: "moon" } },
  { id: "lunar-orbit", name: "Lunar orbit", group: "Moon", kind: "lunar-orbit", status: "unavailable", description: "Lunar transfer and orbit insertion are not implemented yet." },
  { id: "lunar-surface", name: "Lunar surface sites", group: "Moon", kind: "lunar-surface", status: "unavailable", description: "Specific landing sites will be available when lunar transfer and descent models are implemented." }
];

export const ROCKET_MODELS = [{ id: "falcon-9-block-5", name: "Falcon 9 Block 5", parameters: DEFAULT_FALCON_9_PARAMETERS, destinationIds: ["iss"] }];
export const SPACECRAFT_MODELS = [{ id: "generic-transfer", name: "Generic orbital transfer spacecraft", parameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS, destinationIds: ["iss"] }];

export function getDestination(id: string): Destination | undefined {
  return DESTINATIONS.find(destination => destination.id === id);
}

export function getDestinationSolver(id: string): NonNullable<Destination["solver"]> {
  const destination = getDestination(id);
  if (!destination?.solver || destination.status === "unavailable") {
    throw new Error(destination?.description ?? "Choose a supported destination.");
  }
  return destination.solver;
}

export function isVehicleCompatible(destinationId: string, rocketId: string, spacecraftId: string): boolean {
  return ROCKET_MODELS.some(model => model.id === rocketId && model.destinationIds.includes(destinationId)) &&
    SPACECRAFT_MODELS.some(model => model.id === spacecraftId && model.destinationIds.includes(destinationId));
}

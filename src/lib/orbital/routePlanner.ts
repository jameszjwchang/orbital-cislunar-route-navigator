import { buildIssGroundLaunchRoute } from "./issLaunchRoute";
import { loadIssOmm } from "./issEphemeris";
import { DEFAULT_FALCON_9_PARAMETERS, normalizeLaunchParameters, validateLaunchParameters } from "./launchVehicles";
import {
  DEFAULT_TRANSFER_VEHICLE_PARAMETERS,
  normalizeTransferVehicleParameters,
  validateTransferVehicleParameters
} from "./transferVehicles";
import {
  getDefaultTargetForRouteType,
  getMockRoute,
  getTargetOptionsForRouteType,
  isRouteType,
  isTargetAvailableForRouteType,
  isTargetId
} from "./mockRoute";
import type {
  RendezvousProfileMode,
  RouteRequest,
  RouteResult,
  RouteType,
  TargetId
} from "./types";

export {
  getDefaultTargetForRouteType,
  getTargetOptionsForRouteType,
  isRouteType,
  isTargetAvailableForRouteType,
  isTargetId
};

export const DEFAULT_ROUTE_REQUEST: RouteRequest = {
  routeType: "earth-to-orbit",
  launchSiteId: "kennedy-space-center",
  targetId: "iss",
  departureTimeIso: new Date().toISOString(),
  autoSelectLaunchWindow: true,
  rendezvousProfileMode: "balanced",
  launchParameters: DEFAULT_FALCON_9_PARAMETERS,
  transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
};

export async function getRoute(request: Partial<RouteRequest> = {}): Promise<RouteResult> {
  const routeType = request.routeType ?? DEFAULT_ROUTE_REQUEST.routeType;
  if (!isRouteType(routeType) || (request.targetId !== undefined && !isTargetAvailableForRouteType(request.targetId, routeType))) {
    throw new Error("This destination is not supported by the selected route model.");
  }
  const targetId =
    request.targetId && isTargetAvailableForRouteType(request.targetId, routeType)
      ? request.targetId
      : getDefaultTargetForRouteType(routeType);
  const completeRequest: RouteRequest = {
    routeType,
    targetId,
    launchSiteId: request.launchSiteId ?? DEFAULT_ROUTE_REQUEST.launchSiteId,
    departureTimeIso: request.departureTimeIso ?? new Date().toISOString(),
    autoSelectLaunchWindow:
      request.autoSelectLaunchWindow ?? DEFAULT_ROUTE_REQUEST.autoSelectLaunchWindow,
    rendezvousProfileMode: isRendezvousProfileMode(request.rendezvousProfileMode)
      ? request.rendezvousProfileMode
      : DEFAULT_ROUTE_REQUEST.rendezvousProfileMode,
    launchParameters: normalizeLaunchParameters(request.launchParameters),
    transferVehicleParameters: normalizeTransferVehicleParameters(
      request.transferVehicleParameters
    )
  };

  if (routeType === "earth-to-orbit" && targetId === "iss") {
    validateLaunchParameters(completeRequest.launchParameters);
    validateTransferVehicleParameters(
      completeRequest.transferVehicleParameters,
      completeRequest.launchParameters.payloadMassKilograms
    );
    return buildIssGroundLaunchRoute(await loadIssOmm(), completeRequest);
  }

  return getMockRoute(completeRequest);
}

export function isRendezvousProfileMode(
  value: unknown
): value is RendezvousProfileMode {
  return value === "fastest" || value === "minimum-fuel" || value === "balanced";
}

export function getRouteTypeFallback(value: string | null): RouteType {
  return isRouteType(value) ? value : DEFAULT_ROUTE_REQUEST.routeType;
}

export function getTargetIdFallback(value: string | null, routeType: RouteType): TargetId {
  return isTargetId(value) && isTargetAvailableForRouteType(value, routeType)
    ? value
    : getDefaultTargetForRouteType(routeType);
}

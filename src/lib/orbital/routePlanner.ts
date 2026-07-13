import { buildIssTransferRoute } from "./issTransfer";
import { loadIssOmm } from "./issEphemeris";
import {
  getDefaultTargetForRouteType,
  getMockRoute,
  isRouteType,
  isTargetId
} from "./mockRoute";
import type { RouteRequest, RouteResult, RouteType, TargetId } from "./types";

export { getDefaultTargetForRouteType, isRouteType, isTargetId };

export const DEFAULT_ROUTE_REQUEST: RouteRequest = {
  routeType: "earth-to-orbit",
  launchSiteId: "kennedy-space-center",
  targetId: "iss",
  departureTimeIso: new Date().toISOString()
};

export async function getRoute(request: Partial<RouteRequest> = {}): Promise<RouteResult> {
  const routeType = request.routeType ?? DEFAULT_ROUTE_REQUEST.routeType;
  const targetId = request.targetId ?? getDefaultTargetForRouteType(routeType);
  const completeRequest: RouteRequest = {
    routeType,
    targetId,
    launchSiteId: request.launchSiteId ?? DEFAULT_ROUTE_REQUEST.launchSiteId,
    departureTimeIso: request.departureTimeIso ?? new Date().toISOString()
  };

  if (routeType === "earth-to-orbit" && targetId === "iss") {
    return buildIssTransferRoute(await loadIssOmm(), completeRequest);
  }

  return getMockRoute(completeRequest);
}

export function getRouteTypeFallback(value: string | null): RouteType {
  return isRouteType(value) ? value : DEFAULT_ROUTE_REQUEST.routeType;
}

export function getTargetIdFallback(value: string | null, routeType: RouteType): TargetId {
  return isTargetId(value) ? value : getDefaultTargetForRouteType(routeType);
}

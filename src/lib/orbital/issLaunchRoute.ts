import { createIssSnapshot, propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { buildIssTransferRoute } from "./issTransfer";
import { simulateLaunchAscent } from "./launchAscent";
import { findIssLaunchWindows, getLaunchSiteInertialState } from "./launchWindows";
import { getSpaceportById } from "./spaceports";
import type {
  AlternativeLaunchTrajectory,
  LaunchWindowSuggestion,
  RouteMetrics,
  RouteRequest,
  RouteResult
} from "./types";
import { cross, normalize } from "./vectors";

export function buildIssGroundLaunchRoute(
  omm: IssOmmRecord,
  request: RouteRequest
): RouteResult {
  const searchStart = parseDate(request.departureTimeIso);
  const site = getSpaceportById(request.launchSiteId);
  const launchWindows = findIssLaunchWindows(omm, site, searchStart);
  const selectedDeparture = request.autoSelectLaunchWindow && launchWindows[0]
    ? new Date(launchWindows[0].departureTimeIso)
    : searchStart;
  const selectedWindow = getSelectedWindow(omm, site.id, selectedDeparture, launchWindows);
  const launchRequest: RouteRequest = {
    ...request,
    departureTimeIso: selectedDeparture.toISOString(),
    autoSelectLaunchWindow: false
  };
  const targetAtLaunch = propagateIssState(omm, selectedDeparture);
  const targetOrbitNormal = normalize(
    cross(targetAtLaunch.positionMeters, targetAtLaunch.velocityMetersPerSecond)
  );
  const siteState = getLaunchSiteInertialState(site, selectedDeparture);
  const ascent = simulateLaunchAscent(
    selectedDeparture,
    siteState.positionMeters,
    siteState.velocityMetersPerSecond,
    targetOrbitNormal,
    request.launchParameters
  );
  if (!ascent.summary.success) {
    const targetSnapshot = createIssSnapshot(omm, selectedDeparture);

    return {
      ...launchRequest,
      id: `iss-ground-launch-${selectedDeparture.toISOString()}`,
      targetName: targetSnapshot.name,
      legs: [ascent.leg],
      metrics: ascent.leg.metrics,
      assumptions: ascent.leg.assumptions,
      targetSnapshot,
      targetTrajectory: [],
      launchWindows,
      launchSummary: ascent.summary,
      alternativeLaunchTrajectories: [],
      generatedAtIso: new Date().toISOString()
    };
  }

  const transfer = buildIssTransferRoute(omm, {
    ...launchRequest,
    departureTimeIso: ascent.insertionState.timestampIso
  });
  const alternativeLaunchTrajectories = buildAlternatives(
    omm,
    site.id,
    launchWindows,
    selectedWindow,
    request
  );
  const metrics = combineMetrics(ascent.leg.metrics, transfer.metrics);
  const connectionAssumption = {
    id: "parking-orbit-phasing-pending",
    title: "Parking-orbit phasing is not yet optimized",
    detail:
      "The numerical ascent reaches a parking-orbit state. The subsequent analytical ISS transfer still constructs its own ideal departure phase.",
    consequence:
      "The ascent is physical and starts at the pad, but the connection from parking orbit to the displayed ISS intercept is not yet a continuous rendezvous solution."
  };

  return {
    ...transfer,
    ...launchRequest,
    id: `iss-ground-launch-${selectedDeparture.toISOString()}`,
    legs: [ascent.leg, ...transfer.legs],
    metrics,
    assumptions: [...ascent.leg.assumptions, connectionAssumption, ...transfer.assumptions],
    launchWindows,
    launchSummary: ascent.summary,
    alternativeLaunchTrajectories,
    generatedAtIso: new Date().toISOString()
  };
}

function buildAlternatives(
  omm: IssOmmRecord,
  launchSiteId: string,
  windows: LaunchWindowSuggestion[],
  selected: LaunchWindowSuggestion | null,
  request: RouteRequest
): AlternativeLaunchTrajectory[] {
  const site = getSpaceportById(launchSiteId);

  return windows
    .filter((window) => window.id !== selected?.id)
    .slice(0, 2)
    .map((window) => {
      const departure = new Date(window.departureTimeIso);
      const iss = propagateIssState(omm, departure);
      const normal = normalize(cross(iss.positionMeters, iss.velocityMetersPerSecond));
      const siteState = getLaunchSiteInertialState(site, departure);
      const ascent = simulateLaunchAscent(
        departure,
        siteState.positionMeters,
        siteState.velocityMetersPerSecond,
        normal,
        request.launchParameters
      );

      return {
        window,
        trajectory: ascent.summary.success ? ascent.leg.trajectory : [],
        success: ascent.summary.success
      };
    });
}

function getSelectedWindow(
  omm: IssOmmRecord,
  launchSiteId: string,
  departure: Date,
  windows: LaunchWindowSuggestion[]
): LaunchWindowSuggestion | null {
  const exact = windows.find(
    (window) => Math.abs(new Date(window.departureTimeIso).getTime() - departure.getTime()) < 1_000
  );
  if (exact) return exact;

  const site = getSpaceportById(launchSiteId);
  return findIssLaunchWindows(omm, site, new Date(departure.getTime() - 60_000), 1)[0] ?? null;
}

function combineMetrics(ascent: RouteMetrics, transfer: RouteMetrics): RouteMetrics {
  return {
    durationSeconds: ascent.durationSeconds + transfer.durationSeconds,
    distanceMeters: ascent.distanceMeters + transfer.distanceMeters,
    deltaVMetersPerSecond: transfer.deltaVMetersPerSecond,
    propellantKilograms: ascent.propellantKilograms,
    peakProperAccelerationG: ascent.peakProperAccelerationG
  };
}

function parseDate(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid launch-window search time: ${value}`);
  }
  return date;
}

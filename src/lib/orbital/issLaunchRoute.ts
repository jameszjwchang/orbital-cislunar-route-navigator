import { createIssSnapshot, propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { buildIssTransferRoute } from "./issTransfer";
import { simulateLaunchAscent } from "./launchAscent";
import {
  ISS_LAUNCH_PROFILE_SEARCH_DURATION_SECONDS,
  findIssLaunchWindows,
  getLaunchSiteInertialState
} from "./launchWindows";
import { buildParkingOrbitPhasingLeg } from "./parkingOrbitPhasing";
import { RendezvousCandidateNotFoundError } from "./rendezvous";
import { getSpaceportById } from "./spaceports";
import type {
  AlternativeLaunchTrajectory,
  LaunchWindowSuggestion,
  RendezvousProfileMode,
  RouteMetrics,
  RouteRequest,
  RouteResult
} from "./types";
import { cross, normalize } from "./vectors";

const MAXIMUM_PROFILE_CANDIDATES = 8;
const PROFILE_RESULT_COUNT = 3;
const BALANCED_TIME_EQUIVALENT_METERS_PER_SECOND_PER_HOUR = 12;

interface RankedLaunchProfile {
  route: RouteResult;
  window: LaunchWindowSuggestion;
  suggestion: LaunchWindowSuggestion;
}

export function buildIssGroundLaunchRoute(
  omm: IssOmmRecord,
  request: RouteRequest
): RouteResult {
  const searchStart = parseDate(request.departureTimeIso);
  const site = getSpaceportById(request.launchSiteId);
  const launchWindows = findIssLaunchWindows(
    omm,
    site,
    searchStart,
    request.autoSelectLaunchWindow ? MAXIMUM_PROFILE_CANDIDATES : PROFILE_RESULT_COUNT,
    request.autoSelectLaunchWindow
      ? ISS_LAUNCH_PROFILE_SEARCH_DURATION_SECONDS
      : undefined
  );

  if (request.autoSelectLaunchWindow && launchWindows.length > 0) {
    return buildRankedLaunchProfiles(omm, request, launchWindows);
  }

  const route = buildIssGroundLaunchAtDeparture(omm, request, searchStart);
  const selectedWindow = getSelectedWindow(omm, site.id, searchStart, launchWindows);

  return {
    ...route,
    launchWindows,
    alternativeLaunchTrajectories: route.launchSummary?.success
      ? buildAlternatives(omm, site.id, launchWindows, selectedWindow, request)
      : []
  };
}

function buildIssGroundLaunchAtDeparture(
  omm: IssOmmRecord,
  request: RouteRequest,
  selectedDeparture: Date
): RouteResult {
  const site = getSpaceportById(request.launchSiteId);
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
      launchWindows: [],
      launchSummary: ascent.summary,
      planningFailure: null,
      alternativeLaunchTrajectories: [],
      generatedAtIso: new Date().toISOString()
    };
  }

  let phasing: ReturnType<typeof buildParkingOrbitPhasingLeg>;
  try {
    phasing = buildParkingOrbitPhasingLeg(
      omm,
      ascent.insertionState,
      request.rendezvousProfileMode
    );
  } catch (error) {
    if (!(error instanceof RendezvousCandidateNotFoundError)) {
      throw error;
    }

    const targetSnapshot = createIssSnapshot(
      omm,
      new Date(ascent.insertionState.timestampIso)
    );
    const planningMessage =
      "Parking orbit was reached, but the bounded search found no Lambert intercept satisfying the 180 km transfer-periapsis constraint.";

    return {
      ...launchRequest,
      id: `iss-ground-launch-${selectedDeparture.toISOString()}`,
      targetName: targetSnapshot.name,
      legs: [ascent.leg],
      metrics: ascent.leg.metrics,
      assumptions: [
        ...ascent.leg.assumptions,
        {
          id: "rendezvous-candidate-not-found",
          title: "No admissible intercept found",
          detail: planningMessage,
          consequence:
            "The result ends at parking orbit and must not be interpreted as a completed ISS route."
        }
      ],
      targetSnapshot,
      targetTrajectory: [],
      launchWindows: [],
      launchSummary: ascent.summary,
      planningFailure: {
        code: "rendezvous-candidate-not-found",
        message: planningMessage
      },
      alternativeLaunchTrajectories: [],
      generatedAtIso: new Date().toISOString()
    };
  }
  const transfer = buildIssTransferRoute(
    omm,
    {
      ...launchRequest,
      departureTimeIso: phasing.transferDeparture.toISOString()
    },
    phasing.parkingRadiusMeters,
    phasing.rendezvous
  );
  const metrics = combineMetrics(
    ascent.leg.metrics,
    phasing.leg.metrics,
    transfer.metrics
  );

  return {
    ...transfer,
    ...launchRequest,
    id: `iss-ground-launch-${selectedDeparture.toISOString()}`,
    legs: [ascent.leg, phasing.leg, ...transfer.legs],
    metrics,
    assumptions: [
      ...ascent.leg.assumptions,
      ...phasing.leg.assumptions,
      ...transfer.assumptions
    ],
    launchWindows: [],
    launchSummary: ascent.summary,
    planningFailure: null,
    alternativeLaunchTrajectories: [],
    generatedAtIso: new Date().toISOString()
  };
}

function buildRankedLaunchProfiles(
  omm: IssOmmRecord,
  request: RouteRequest,
  windows: LaunchWindowSuggestion[]
): RouteResult {
  const evaluated: RankedLaunchProfile[] = [];
  let firstRoute: RouteResult | null = null;

  for (const window of windows) {
    const route = buildIssGroundLaunchAtDeparture(
      omm,
      request,
      new Date(window.departureTimeIso)
    );
    firstRoute ??= route;

    if (route.launchSummary?.liftoffCapable === false) {
      return {
        ...route,
        launchWindows: windows.slice(0, PROFILE_RESULT_COUNT)
      };
    }

    const suggestion = createRankedSuggestion(
      window,
      route,
      request.rendezvousProfileMode
    );
    if (suggestion) evaluated.push({ route, window, suggestion });
  }

  evaluated.sort((left, right) => {
    const scoreDifference =
      (left.suggestion.profile?.rankingScore ?? Number.POSITIVE_INFINITY) -
      (right.suggestion.profile?.rankingScore ?? Number.POSITIVE_INFINITY);
    if (Math.abs(scoreDifference) > 1e-9) return scoreDifference;
    return new Date(left.window.departureTimeIso).getTime() -
      new Date(right.window.departureTimeIso).getTime();
  });

  const ranked = evaluated.slice(0, PROFILE_RESULT_COUNT);
  if (ranked.length === 0) {
    if (!firstRoute) {
      throw new Error("No ISS launch profile could be evaluated.");
    }
    return {
      ...firstRoute,
      launchWindows: windows.slice(0, PROFILE_RESULT_COUNT)
    };
  }

  const selected = ranked[0];
  return {
    ...selected.route,
    launchWindows: ranked.map((profile) => profile.suggestion),
    alternativeLaunchTrajectories: ranked.slice(1).map((profile) => {
      const ascent = profile.route.legs.find((leg) => leg.type === "launch-ascent");
      return {
        window: profile.suggestion,
        trajectory: ascent?.trajectory ?? [],
        success: profile.route.launchSummary?.success === true
      };
    })
  };
}

function createRankedSuggestion(
  window: LaunchWindowSuggestion,
  route: RouteResult,
  mode: RendezvousProfileMode
): LaunchWindowSuggestion | null {
  if (route.launchSummary?.success !== true || route.planningFailure !== null) {
    return null;
  }

  const phasing = route.legs.find((leg) => leg.type === "parking-orbit-coast");
  const transfer = route.legs.find((leg) => leg.type === "transfer");
  const rendezvousDeltaVMetersPerSecond =
    route.metrics.impulsiveManeuversMetersPerSecond;
  if (
    !phasing ||
    !transfer ||
    rendezvousDeltaVMetersPerSecond === null ||
    !Number.isFinite(rendezvousDeltaVMetersPerSecond)
  ) {
    return null;
  }

  return {
    ...window,
    profile: {
      mode,
      modeledRouteDurationSeconds: route.metrics.durationSeconds,
      parkingOrbitWaitSeconds: phasing.metrics.durationSeconds,
      transferDurationSeconds: transfer.metrics.durationSeconds,
      rendezvousDeltaVMetersPerSecond,
      rankingScore: getProfileRankingScore(
        mode,
        route.metrics.durationSeconds,
        rendezvousDeltaVMetersPerSecond
      )
    }
  };
}

function getProfileRankingScore(
  mode: RendezvousProfileMode,
  durationSeconds: number,
  rendezvousDeltaVMetersPerSecond: number
): number {
  if (mode === "fastest") return durationSeconds;
  if (mode === "minimum-fuel") return rendezvousDeltaVMetersPerSecond;
  return rendezvousDeltaVMetersPerSecond +
    BALANCED_TIME_EQUIVALENT_METERS_PER_SECOND_PER_HOUR *
      (durationSeconds / 3_600);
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

function combineMetrics(
  ascent: RouteMetrics,
  phasing: RouteMetrics,
  transfer: RouteMetrics
): RouteMetrics {
  const ascentDeliveredMetersPerSecond = ascent.ascentDeliveredMetersPerSecond;
  const impulsiveManeuversMetersPerSecond =
    phasing.impulsiveManeuversMetersPerSecond === null ||
    transfer.impulsiveManeuversMetersPerSecond === null
      ? null
      : phasing.impulsiveManeuversMetersPerSecond +
        transfer.impulsiveManeuversMetersPerSecond;
  const totalModeledMetersPerSecond =
    ascentDeliveredMetersPerSecond === null || impulsiveManeuversMetersPerSecond === null
      ? null
      : ascentDeliveredMetersPerSecond + impulsiveManeuversMetersPerSecond;

  return {
    durationSeconds:
      ascent.durationSeconds + phasing.durationSeconds + transfer.durationSeconds,
    distanceMeters:
      ascent.distanceMeters + phasing.distanceMeters + transfer.distanceMeters,
    ascentDeliveredMetersPerSecond,
    impulsiveManeuversMetersPerSecond,
    totalModeledMetersPerSecond,
    deltaVMetersPerSecond: totalModeledMetersPerSecond,
    ascentPropellantKilograms: ascent.ascentPropellantKilograms,
    // Transfer propulsion and vehicle mass are intentionally undefined, so a
    // route-total propellant number would falsely imply full-mission coverage.
    propellantKilograms: null,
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

import { createIssSnapshot, propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { buildIssTransferRoute } from "./issTransfer";
import { simulateLaunchAscent, type LaunchAscentResult } from "./launchAscent";
import {
  ISS_LAUNCH_PROFILE_SEARCH_DURATION_SECONDS,
  findIssLaunchWindows,
  getLaunchSiteInertialState
} from "./launchWindows";
import { buildParkingOrbitPhasingLeg } from "./parkingOrbitPhasing";
import {
  RENDEZVOUS_PROFILE_MODES,
  RendezvousCandidateNotFoundError,
  solveParkingOrbitRendezvousProfiles,
  type ParkingRendezvousProfileSearch,
  type ParkingRendezvousSolution
} from "./rendezvous";
import { getSpaceportById } from "./spaceports";
import { getTransferVehicleDeltaVCapacity } from "./transferVehicles";
import type {
  AlternativeLaunchTrajectory,
  LaunchProfileRankings,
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

interface EvaluatedLaunchOpportunity {
  window: LaunchWindowSuggestion;
  ascent: LaunchAscentResult;
  profileSearch: ParkingRendezvousProfileSearch;
  suggestions: Record<RendezvousProfileMode, LaunchWindowSuggestion>;
}

interface RankedLaunchOpportunity {
  opportunity: EvaluatedLaunchOpportunity;
  suggestion: LaunchWindowSuggestion;
}

interface PrecomputedLaunchProfile {
  ascent: LaunchAscentResult;
  rendezvous?: ParkingRendezvousSolution;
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
  selectedDeparture: Date,
  precomputed?: PrecomputedLaunchProfile
): RouteResult {
  const launchRequest: RouteRequest = {
    ...request,
    departureTimeIso: selectedDeparture.toISOString(),
    autoSelectLaunchWindow: false
  };
  const ascent = precomputed?.ascent ??
    simulateIssLaunchAscent(omm, request, selectedDeparture);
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
      launchProfileRankings: createEmptyLaunchProfileRankings(),
      launchProfileSearchSummary: null,
      launchSummary: ascent.summary,
      transferSummary: null,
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
      request.rendezvousProfileMode,
      precomputed?.rendezvous,
      getTransferVehicleDeltaVCapacity(
        request.transferVehicleParameters,
        request.launchParameters.payloadMassKilograms
      )
    );
  } catch (error) {
    if (!(error instanceof RendezvousCandidateNotFoundError)) {
      throw error;
    }

    return buildRendezvousFailureRoute(omm, launchRequest, ascent);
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
    launchProfileRankings: createEmptyLaunchProfileRankings(),
    launchProfileSearchSummary: null,
    launchSummary: ascent.summary,
    transferSummary: transfer.transferSummary,
    planningFailure: null,
    alternativeLaunchTrajectories: [],
    generatedAtIso: new Date().toISOString()
  };
}

function simulateIssLaunchAscent(
  omm: IssOmmRecord,
  request: RouteRequest,
  departure: Date
): LaunchAscentResult {
  const site = getSpaceportById(request.launchSiteId);
  const targetAtLaunch = propagateIssState(omm, departure);
  const targetOrbitNormal = normalize(
    cross(targetAtLaunch.positionMeters, targetAtLaunch.velocityMetersPerSecond)
  );
  const siteState = getLaunchSiteInertialState(site, departure);
  return simulateLaunchAscent(
    departure,
    siteState.positionMeters,
    siteState.velocityMetersPerSecond,
    targetOrbitNormal,
    request.launchParameters
  );
}

function buildRendezvousFailureRoute(
  omm: IssOmmRecord,
  launchRequest: RouteRequest,
  ascent: LaunchAscentResult
): RouteResult {
  const targetSnapshot = createIssSnapshot(
    omm,
    new Date(ascent.insertionState.timestampIso)
  );
  const planningMessage =
    "Parking orbit was reached, but the bounded search found no Lambert intercept satisfying both the 180 km transfer-periapsis screen and the modeled spacecraft propellant capacity.";

  return {
    ...launchRequest,
    id: `iss-ground-launch-${launchRequest.departureTimeIso}`,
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
    launchProfileRankings: createEmptyLaunchProfileRankings(),
    launchProfileSearchSummary: null,
    launchSummary: ascent.summary,
    transferSummary: null,
    planningFailure: {
      code: "rendezvous-candidate-not-found",
      message: planningMessage
    },
    alternativeLaunchTrajectories: [],
    generatedAtIso: new Date().toISOString()
  };
}

function buildRankedLaunchProfiles(
  omm: IssOmmRecord,
  request: RouteRequest,
  windows: LaunchWindowSuggestion[]
): RouteResult {
  const evaluated: EvaluatedLaunchOpportunity[] = [];
  let firstRoute: RouteResult | null = null;

  for (const window of windows) {
    const departure = new Date(window.departureTimeIso);
    const ascent = simulateIssLaunchAscent(omm, request, departure);

    if (!ascent.summary.success) {
      const route = buildIssGroundLaunchAtDeparture(
        omm,
        request,
        departure,
        { ascent }
      );
      firstRoute ??= route;

      if (route.launchSummary?.liftoffCapable !== false) continue;
      return {
        ...route,
        launchWindows: windows.slice(0, PROFILE_RESULT_COUNT)
      };
    }

    let profileSearch: ParkingRendezvousProfileSearch;
    try {
      profileSearch = solveParkingOrbitRendezvousProfiles(
        omm,
        ascent.insertionState,
        {
          maximumTotalDeltaVMetersPerSecond:
            getTransferVehicleDeltaVCapacity(
              request.transferVehicleParameters,
              request.launchParameters.payloadMassKilograms
            )
        }
      );
    } catch (error) {
      if (!(error instanceof RendezvousCandidateNotFoundError)) throw error;
      firstRoute ??= buildRendezvousFailureRoute(
        omm,
        {
          ...request,
          departureTimeIso: departure.toISOString(),
          autoSelectLaunchWindow: false
        },
        ascent
      );
      continue;
    }

    const suggestions = {} as Record<
      RendezvousProfileMode,
      LaunchWindowSuggestion
    >;
    for (const mode of RENDEZVOUS_PROFILE_MODES) {
      suggestions[mode] = createRankedSuggestion(
        window,
        ascent,
        profileSearch.solutions[mode],
        mode
      );
    }
    evaluated.push({ window, ascent, profileSearch, suggestions });
  }

  const rankedByMode = {} as Record<
    RendezvousProfileMode,
    RankedLaunchOpportunity[]
  >;
  const launchProfileRankings = {} as LaunchProfileRankings;
  for (const mode of RENDEZVOUS_PROFILE_MODES) {
    const ranked = rankLaunchOpportunities(evaluated, mode);
    rankedByMode[mode] = ranked;
    launchProfileRankings[mode] = ranked.map(({ suggestion }) => suggestion);
  }

  const ranked = rankedByMode[request.rendezvousProfileMode];
  const launchProfileSearchSummary = {
    launchOpportunityCount: evaluated.length,
    evaluatedPointCount: evaluated.reduce(
      (total, opportunity) =>
        total + opportunity.profileSearch.evaluatedPointCount,
      0
    ),
    admissibleCandidateCount: evaluated.reduce(
      (total, opportunity) =>
        total + opportunity.profileSearch.candidates.length,
      0
    )
  };
  if (ranked.length === 0) {
    if (!firstRoute) {
      throw new Error("No ISS launch profile could be evaluated.");
    }
    return {
      ...firstRoute,
      launchWindows: windows.slice(0, PROFILE_RESULT_COUNT),
      launchProfileRankings,
      launchProfileSearchSummary
    };
  }

  const selected = ranked[0];
  const selectedRoute = buildIssGroundLaunchAtDeparture(
    omm,
    request,
    new Date(selected.opportunity.window.departureTimeIso),
    {
      ascent: selected.opportunity.ascent,
      rendezvous:
        selected.opportunity.profileSearch.solutions[request.rendezvousProfileMode]
    }
  );
  return {
    ...selectedRoute,
    launchWindows: launchProfileRankings[request.rendezvousProfileMode],
    launchProfileRankings,
    launchProfileSearchSummary,
    alternativeLaunchTrajectories: ranked.slice(1).map(({ opportunity, suggestion }) => {
      return {
        window: suggestion,
        trajectory: opportunity.ascent.leg.trajectory,
        success: opportunity.ascent.summary.success
      };
    })
  };
}

function createRankedSuggestion(
  window: LaunchWindowSuggestion,
  ascent: LaunchAscentResult,
  rendezvous: ParkingRendezvousSolution,
  mode: RendezvousProfileMode
): LaunchWindowSuggestion {
  const modeledRouteDurationSeconds =
    ascent.leg.metrics.durationSeconds +
    rendezvous.waitSeconds +
    rendezvous.transferDurationSeconds;
  const rendezvousDeltaVMetersPerSecond =
    rendezvous.totalDeltaVMetersPerSecond;

  return {
    ...window,
    profile: {
      mode,
      modeledRouteDurationSeconds,
      parkingOrbitWaitSeconds: rendezvous.waitSeconds,
      transferDurationSeconds: rendezvous.transferDurationSeconds,
      rendezvousDeltaVMetersPerSecond,
      rankingScore: getProfileRankingScore(
        mode,
        modeledRouteDurationSeconds,
        rendezvousDeltaVMetersPerSecond
      )
    }
  };
}

function rankLaunchOpportunities(
  opportunities: EvaluatedLaunchOpportunity[],
  mode: RendezvousProfileMode
): RankedLaunchOpportunity[] {
  return opportunities
    .map((opportunity) => ({
      opportunity,
      suggestion: opportunity.suggestions[mode]
    }))
    .sort((left, right) => {
      const scoreDifference =
        (left.suggestion.profile?.rankingScore ?? Number.POSITIVE_INFINITY) -
        (right.suggestion.profile?.rankingScore ?? Number.POSITIVE_INFINITY);
      if (Math.abs(scoreDifference) > 1e-9) return scoreDifference;
      return new Date(left.opportunity.window.departureTimeIso).getTime() -
        new Date(right.opportunity.window.departureTimeIso).getTime();
    })
    .slice(0, PROFILE_RESULT_COUNT);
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
  const finiteBurnDeliveredMetersPerSecond =
    phasing.finiteBurnDeliveredMetersPerSecond === null ||
    transfer.finiteBurnDeliveredMetersPerSecond === null
      ? null
      : phasing.finiteBurnDeliveredMetersPerSecond +
        transfer.finiteBurnDeliveredMetersPerSecond;
  const totalModeledMetersPerSecond =
    ascentDeliveredMetersPerSecond === null ||
    finiteBurnDeliveredMetersPerSecond === null ||
    impulsiveManeuversMetersPerSecond === null
      ? null
      : ascentDeliveredMetersPerSecond +
        finiteBurnDeliveredMetersPerSecond +
        impulsiveManeuversMetersPerSecond;
  const spacecraftPropellantKilograms =
    transfer.spacecraftPropellantKilograms;
  const propellantKilograms =
    ascent.ascentPropellantKilograms === null ||
    spacecraftPropellantKilograms === null
      ? null
      : ascent.ascentPropellantKilograms + spacecraftPropellantKilograms;
  const peakProperAccelerationValues = [
    ascent.peakProperAccelerationG,
    transfer.peakProperAccelerationG
  ].filter((value): value is number => value !== null);

  return {
    durationSeconds:
      ascent.durationSeconds + phasing.durationSeconds + transfer.durationSeconds,
    distanceMeters:
      ascent.distanceMeters + phasing.distanceMeters + transfer.distanceMeters,
    ascentDeliveredMetersPerSecond,
    impulsiveManeuversMetersPerSecond,
    finiteBurnDeliveredMetersPerSecond,
    totalModeledMetersPerSecond,
    deltaVMetersPerSecond: totalModeledMetersPerSecond,
    ascentPropellantKilograms: ascent.ascentPropellantKilograms,
    spacecraftPropellantKilograms,
    propellantKilograms,
    peakProperAccelerationG:
      peakProperAccelerationValues.length === 0
        ? null
        : Math.max(...peakProperAccelerationValues)
  };
}

function parseDate(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid launch-window search time: ${value}`);
  }
  return date;
}

function createEmptyLaunchProfileRankings(): LaunchProfileRankings {
  return {
    fastest: [],
    balanced: [],
    "minimum-fuel": []
  };
}

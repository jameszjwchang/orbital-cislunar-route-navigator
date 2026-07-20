import { describe, expect, it } from "vitest";
import issOmmPayload from "../../../public/data/iss-omm.json";
import {
  EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2,
  EARTH_RADIUS_METERS
} from "./constants";
import {
  EARTH_OBLATE_GRAVITY_MODEL,
  propagateOblateGravityRk4
} from "./gravity";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { propagateTwoBodyUniversal } from "./lambert";
import { simulateLaunchAscent } from "./launchAscent";
import { DEFAULT_FALCON_9_PARAMETERS } from "./launchVehicles";
import { findIssLaunchWindows, getLaunchSiteInertialState } from "./launchWindows";
import {
  RendezvousCandidateNotFoundError,
  propagateParkingState,
  solveParkingOrbitRendezvous,
  solveParkingOrbitRendezvousProfiles
} from "./rendezvous";
import { getSpaceportById } from "./spaceports";
import type { StateVector } from "./types";
import { cross, distance, normalize } from "./vectors";

const omm = issOmmPayload[0] as IssOmmRecord;
const site = getSpaceportById("kennedy-space-center");

describe("continuous parking-orbit rendezvous search", () => {
  it("finds a finite, periapsis-screened Lambert transfer from the propagated chaser state", () => {
    const searchStart = new Date("2026-07-14T00:00:00.000Z");
    const departure = new Date(
      findIssLaunchWindows(omm, site, searchStart, 1)[0].departureTimeIso
    );
    const target = propagateIssState(omm, departure);
    const siteState = getLaunchSiteInertialState(site, departure);
    const ascent = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normalize(cross(target.positionMeters, target.velocityMetersPerSecond)),
      DEFAULT_FALCON_9_PARAMETERS
    );
    const profileSearch = solveParkingOrbitRendezvousProfiles(
      omm,
      ascent.insertionState
    );
    const solution = profileSearch.solutions["minimum-fuel"];
    const fastest = profileSearch.solutions.fastest;
    const balanced = profileSearch.solutions.balanced;
    const endpoint = propagateTwoBodyUniversal(
      solution.departureState.positionMeters,
      solution.lambert.departureVelocityMetersPerSecond,
      solution.transferDurationSeconds,
      EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2
    );
    const finerCoast = propagateOblateGravityRk4(
      {
        positionMeters: ascent.insertionState.positionMeters,
        velocityMetersPerSecond: ascent.insertionState.velocityMetersPerSecond
      },
      solution.waitSeconds,
      EARTH_OBLATE_GRAVITY_MODEL,
      15
    );

    expect(solution.waitSeconds).toBeGreaterThan(0);
    expect(solution.waitSeconds).toBeLessThan(72 * 60 * 60);
    expect(solution.transferDurationSeconds).toBeGreaterThan(30 * 60);
    expect(solution.transferDurationSeconds).toBeLessThan(90 * 60);
    expect(solution.totalDeltaVMetersPerSecond).toBeGreaterThan(0);
    expect(solution.totalDeltaVMetersPerSecond).toBeLessThan(2_000);
    expect(solution.transferPeriapsisAltitudeMeters).toBeGreaterThanOrEqual(180_000);
    expect(distance(
      endpoint.positionMeters,
      solution.targetArrivalState.positionMeters
    )).toBeLessThan(1);
    expect(distance(
      solution.departureState.positionMeters,
      finerCoast.positionMeters
    )).toBeLessThan(250);
    expect(distance(
      solution.departureState.velocityMetersPerSecond,
      finerCoast.velocityMetersPerSecond
    )).toBeLessThan(0.25);
    expect(new Date(solution.departureState.timestampIso).getTime()).toBe(
      solution.transferDeparture.getTime()
    );
    expect(profileSearch.evaluatedPointCount).toBeGreaterThan(129 * 11);
    expect(profileSearch.candidateCount).toBeGreaterThan(0);
    expect(profileSearch.candidates).toHaveLength(profileSearch.candidateCount);
    expect(profileSearch.candidateCount).toBeLessThanOrEqual(
      profileSearch.evaluatedPointCount
    );
    expect(fastest.waitSeconds + fastest.transferDurationSeconds).toBeLessThanOrEqual(
      balanced.waitSeconds + balanced.transferDurationSeconds
    );
    expect(balanced.waitSeconds + balanced.transferDurationSeconds).toBeLessThanOrEqual(
      solution.waitSeconds + solution.transferDurationSeconds
    );
    expect(solution.totalDeltaVMetersPerSecond).toBeLessThanOrEqual(
      balanced.totalDeltaVMetersPerSecond
    );
    expect(balanced.totalDeltaVMetersPerSecond).toBeLessThanOrEqual(
      fastest.totalDeltaVMetersPerSecond
    );
  }, 20_000);

  it("rejects non-TEME and desynchronized parking states", () => {
    const state = createCircularParkingState();

    expect(() => solveParkingOrbitRendezvous(omm, {
      ...state,
      referenceFrame: "ITRF"
    })).toThrow(/TEME/);
    expect(() => propagateParkingState(
      state,
      new Date(new Date(state.timestampIso).getTime() + 1_000),
      0
    )).toThrow(/timestamp.*match/i);
  });

  it("rejects a bound insertion orbit whose periapsis intersects Earth", () => {
    const apogeeRadiusMeters = 7_000_000;
    const semiMajorAxisMeters = 6_500_000;
    const apogeeSpeedMetersPerSecond = Math.sqrt(
      EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 *
        (2 / apogeeRadiusMeters - 1 / semiMajorAxisMeters)
    );
    const intersectingState: StateVector = {
      ...createCircularParkingState(),
      positionMeters: { x: apogeeRadiusMeters, y: 0, z: 0 },
      velocityMetersPerSecond: { x: 0, y: apogeeSpeedMetersPerSecond, z: 0 }
    };

    expect(() => solveParkingOrbitRendezvous(omm, intersectingState))
      .toThrow(/periapsis intersects/i);
  });

  it("reports invalid ephemeris input instead of masking it as no candidate", () => {
    const invalidOmm = { ...omm, MEAN_MOTION: "not-a-number" } as IssOmmRecord;
    const invalidStateOmm = {
      ...omm,
      ECCENTRICITY: "not-a-number"
    } as IssOmmRecord;

    expect(() => solveParkingOrbitRendezvous(
      invalidOmm,
      createCircularParkingState()
    )).toThrow(/mean motion.*positive.*finite/i);
    expect(() => solveParkingOrbitRendezvous(
      invalidStateOmm,
      createCircularParkingState()
    )).toThrow(/arrival position.*finite/i);
  });

  it("uses a typed failure when no candidate can satisfy the periapsis screen", () => {
    const radiusMeters = EARTH_RADIUS_METERS + 10_000;
    const lowState: StateVector = {
      ...createCircularParkingState(),
      positionMeters: { x: radiusMeters, y: 0, z: 0 },
      velocityMetersPerSecond: {
        x: 0,
        y: Math.sqrt(EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / radiusMeters),
        z: 0
      }
    };

    expect(() => solveParkingOrbitRendezvous(omm, lowState))
      .toThrow(RendezvousCandidateNotFoundError);
  });

  it("uses the same typed failure when propulsion capacity rejects every candidate", () => {
    expect(() => solveParkingOrbitRendezvousProfiles(
      omm,
      createCircularParkingState(),
      { maximumTotalDeltaVMetersPerSecond: 1 }
    )).toThrow(RendezvousCandidateNotFoundError);
  });
});

function createCircularParkingState(): StateVector {
  const radiusMeters = 6_578_137;

  return {
    timestampIso: "2026-07-14T08:00:00.000Z",
    referenceFrame: "TEME",
    positionMeters: { x: radiusMeters, y: 0, z: 0 },
    velocityMetersPerSecond: {
      x: 0,
      y: Math.sqrt(EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / radiusMeters),
      z: 0
    },
    massKilograms: 10_000,
    properAccelerationMetersPerSecondSquared: null
  };
}

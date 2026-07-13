import { describe, expect, it } from "vitest";
import issOmmPayload from "../../../public/data/iss-omm.json";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { buildIssTransferRoute } from "./issTransfer";
import { DEFAULT_FALCON_9_PARAMETERS } from "./launchVehicles";
import { distance, magnitude } from "./vectors";

const issOmm = issOmmPayload[0] as IssOmmRecord;
const departureTimeIso = "2026-07-13T15:28:37.667Z";

describe("ISS SGP4 ephemeris", () => {
  it("produces a plausible current low-Earth-orbit state", () => {
    const state = propagateIssState(issOmm, new Date(departureTimeIso));
    const geocentricRadiusMeters = magnitude(state.positionMeters);
    const speedMetersPerSecond = magnitude(state.velocityMetersPerSecond);

    expect(state.referenceFrame).toBe("TEME");
    expect(geocentricRadiusMeters).toBeGreaterThan(6_700_000);
    expect(geocentricRadiusMeters).toBeLessThan(6_900_000);
    expect(speedMetersPerSecond).toBeGreaterThan(7_500);
    expect(speedMetersPerSecond).toBeLessThan(7_800);
  });
});

describe("ISS parking-orbit transfer", () => {
  const route = buildIssTransferRoute(issOmm, {
    routeType: "earth-to-orbit",
    launchSiteId: "kennedy-space-center",
    targetId: "iss",
    departureTimeIso,
    autoSelectLaunchWindow: false,
    launchParameters: DEFAULT_FALCON_9_PARAMETERS
  });

  it("returns the redesigned time-, frame-, velocity-, leg-, metric-, and assumption-aware schema", () => {
    expect(route.legs).toHaveLength(2);
    expect(route.assumptions.length).toBeGreaterThanOrEqual(4);
    expect(route.targetSnapshot?.state.timestampIso).toBe(departureTimeIso);
    expect(route.targetSnapshot?.state.referenceFrame).toBe("TEME");
    expect(route.targetTrajectory).toHaveLength(121);
    expect(route.legs[0].trajectory[0].velocityMetersPerSecond).toBeDefined();
    expect(route.legs[0].model.dataEpochIso).toBe("2026-07-13T02:54:40.039Z");
  });

  it("produces plausible analytical transfer metrics", () => {
    expect(route.metrics.durationSeconds).toBeGreaterThan(2_600);
    expect(route.metrics.durationSeconds).toBeLessThan(2_900);
    expect(route.metrics.distanceMeters).toBeGreaterThan(20_000_000);
    expect(route.metrics.distanceMeters).toBeLessThan(22_000_000);
    expect(route.metrics.deltaVMetersPerSecond).not.toBeNull();
    expect(route.metrics.deltaVMetersPerSecond ?? 0).toBeGreaterThan(100);
    expect(route.metrics.deltaVMetersPerSecond ?? 0).toBeLessThan(180);
    expect(route.metrics.propellantKilograms).toBeNull();
    expect(route.metrics.peakProperAccelerationG).toBeNull();
  });

  it("ends at the SGP4-propagated ISS intercept position", () => {
    const transferEnd = route.legs[0].trajectory.at(-1);
    const insertionState = route.legs[1].trajectory[0];

    expect(transferEnd).toBeDefined();
    expect(distance(transferEnd!.positionMeters, insertionState.positionMeters)).toBeLessThan(0.01);
    expect(transferEnd!.timestampIso).toBe(insertionState.timestampIso);
  });

  it("contains only finite trajectory position and velocity components", () => {
    for (const state of [...route.legs[0].trajectory, ...route.targetTrajectory]) {
      expect([
        ...Object.values(state.positionMeters),
        ...Object.values(state.velocityMetersPerSecond)
      ].every(Number.isFinite)).toBe(true);
    }
  });
});

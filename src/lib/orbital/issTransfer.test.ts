import { describe, expect, it } from "vitest";
import issOmmPayload from "../../../public/data/iss-omm.json";
import {
  createIssSnapshot,
  getIssOmmEpoch,
  propagateIssState,
  type IssOmmRecord
} from "./issEphemeris";
import { buildIssTransferRoute } from "./issTransfer";
import { DEFAULT_FALCON_9_PARAMETERS } from "./launchVehicles";
import { DEFAULT_TRANSFER_VEHICLE_PARAMETERS } from "./transferVehicles";
import type { ParkingRendezvousSolution } from "./rendezvous";
import type { RouteRequest } from "./types";
import { distance, magnitude } from "./vectors";

const issOmm = issOmmPayload[0] as IssOmmRecord;
const departureTimeIso = "2026-07-13T15:28:37.667Z";
const transferRequest: RouteRequest = {
  routeType: "earth-to-orbit",
  launchSiteId: "kennedy-space-center",
  targetId: "iss",
  departureTimeIso,
  autoSelectLaunchWindow: false,
  rendezvousProfileMode: "balanced",
  launchParameters: DEFAULT_FALCON_9_PARAMETERS,
  transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
};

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

  it("reports absolute ephemeris separation for states before or after the OMM epoch", () => {
    const epoch = getIssOmmEpoch(issOmm);
    const before = createIssSnapshot(
      issOmm,
      new Date(epoch.getTime() - 3_600_000)
    );
    const after = createIssSnapshot(
      issOmm,
      new Date(epoch.getTime() + 3_600_000)
    );

    expect(before.dataAgeSeconds).toBeCloseTo(3_600, 8);
    expect(after.dataAgeSeconds).toBeCloseTo(3_600, 8);
  });

  it("exposes the normalized orbital-data epoch for freshness displays", () => {
    expect(getIssOmmEpoch(issOmm).toISOString()).toBe("2026-07-13T02:54:40.039Z");
  });
});

describe("ISS parking-orbit transfer", () => {
  const route = buildIssTransferRoute(issOmm, transferRequest);

  it("returns the redesigned time-, frame-, velocity-, leg-, metric-, and assumption-aware schema", () => {
    expect(route.legs).toHaveLength(2);
    expect(route.assumptions.length).toBeGreaterThanOrEqual(4);
    expect(route.targetSnapshot?.state.timestampIso).toBe(departureTimeIso);
    expect(route.targetSnapshot?.state.referenceFrame).toBe("TEME");
    expect(route.targetTrajectory).toHaveLength(121);
    expect(route.legs[0].trajectory[0].velocityMetersPerSecond).toBeDefined();
    expect(route.legs[0].model.dataEpochIso).toBe("2026-07-13T02:54:40.039Z");
  });

  it("produces plausible finite-burn transfer metrics", () => {
    expect(route.metrics.durationSeconds).toBeGreaterThan(2_600);
    expect(route.metrics.durationSeconds).toBeLessThan(2_900);
    expect(route.metrics.distanceMeters).toBeGreaterThan(20_000_000);
    expect(route.metrics.distanceMeters).toBeLessThan(22_000_000);
    expect(route.metrics.deltaVMetersPerSecond).not.toBeNull();
    expect(route.metrics.deltaVMetersPerSecond ?? 0).toBeGreaterThan(100);
    expect(route.metrics.deltaVMetersPerSecond ?? 0).toBeLessThan(180);
    expect(route.metrics.ascentDeliveredMetersPerSecond).toBe(0);
    expect(route.metrics.impulsiveManeuversMetersPerSecond).toBe(0);
    expect(route.metrics.finiteBurnDeliveredMetersPerSecond).toBe(
      route.metrics.totalModeledMetersPerSecond
    );
    expect(route.metrics.deltaVMetersPerSecond).toBe(
      route.metrics.totalModeledMetersPerSecond
    );
    expect(route.legs[0].metrics.finiteBurnDeliveredMetersPerSecond).toBeGreaterThan(0);
    expect(route.legs[1].metrics.finiteBurnDeliveredMetersPerSecond).toBeGreaterThan(0);
    expect(route.metrics.finiteBurnDeliveredMetersPerSecond).toBeCloseTo(
      (route.legs[0].metrics.finiteBurnDeliveredMetersPerSecond ?? 0) +
        (route.legs[1].metrics.finiteBurnDeliveredMetersPerSecond ?? 0),
      8
    );
    expect(route.metrics.spacecraftPropellantKilograms).toBeGreaterThan(0);
    expect(route.metrics.propellantKilograms).toBe(
      route.metrics.spacecraftPropellantKilograms
    );
    expect(route.metrics.peakProperAccelerationG).toBeGreaterThan(0);
    expect(route.metrics.peakProperAccelerationG).toBeLessThanOrEqual(
      DEFAULT_TRANSFER_VEHICLE_PARAMETERS.maximumProperAccelerationG
    );
    expect(route.transferSummary).not.toBeNull();
    expect(route.transferSummary?.propellantConsumedKilograms).toBeCloseTo(
      route.metrics.spacecraftPropellantKilograms ?? 0,
      8
    );
    expect(route.transferSummary?.departureBurnDurationSeconds).toBeGreaterThan(0);
    expect(route.transferSummary?.arrivalBurnDurationSeconds).toBeGreaterThan(0);
    expect(route.transferSummary?.boundaryVelocityErrorMetersPerSecond).toBeLessThan(0.25);
  });

  it("ends at the SGP4-propagated ISS intercept position", () => {
    const transferEnd = route.legs[0].trajectory.at(-1);
    const insertionState = route.legs[1].trajectory[0];

    expect(transferEnd).toBeDefined();
    expect(distance(transferEnd!.positionMeters, insertionState.positionMeters)).toBeLessThan(0.01);
    expect(transferEnd!.timestampIso).toBe(insertionState.timestampIso);
    expect(distance(
      transferEnd!.velocityMetersPerSecond,
      insertionState.velocityMetersPerSecond
    )).toBeLessThan(0.25);

    const insertionEnd = route.legs[1].trajectory.at(-1)!;
    const targetAtInsertionEnd = propagateIssState(
      issOmm,
      new Date(insertionEnd.timestampIso)
    );
    expect(distance(
      insertionEnd.positionMeters,
      targetAtInsertionEnd.positionMeters
    )).toBeLessThan(0.01);
    expect(distance(
      insertionEnd.velocityMetersPerSecond,
      targetAtInsertionEnd.velocityMetersPerSecond
    )).toBeLessThan(0.01);
  });

  it("contains only finite trajectory position and velocity components", () => {
    for (const state of [...route.legs[0].trajectory, ...route.targetTrajectory]) {
      expect([
        ...Object.values(state.positionMeters),
        ...Object.values(state.velocityMetersPerSecond)
      ].every(Number.isFinite)).toBe(true);
    }
  });

  it("supports a finite coplanar lowering transfer from above the ISS", () => {
    const loweringRoute = buildIssTransferRoute(issOmm, {
      ...transferRequest,
      launchParameters: {
        ...DEFAULT_FALCON_9_PARAMETERS,
        targetParkingAltitudeMeters: 1_000_000
      }
    });
    const transferEnd = loweringRoute.legs[0].trajectory.at(-1)!;
    const insertionState = loweringRoute.legs[1].trajectory[0];

    expect(loweringRoute.legs[0].trajectory.every((state) => [
      ...Object.values(state.positionMeters),
      ...Object.values(state.velocityMetersPerSecond)
    ].every(Number.isFinite))).toBe(true);
    expect(distance(transferEnd.positionMeters, insertionState.positionMeters))
      .toBeLessThan(0.01);
    expect(loweringRoute.metrics.finiteBurnDeliveredMetersPerSecond).toBeGreaterThan(0);
    expect(loweringRoute.metrics.spacecraftPropellantKilograms).toBeGreaterThan(0);
  });

  it("honors a lower transfer acceleration cap by lengthening the burns", () => {
    const lowerLoadRoute = buildIssTransferRoute(issOmm, {
      ...transferRequest,
      transferVehicleParameters: {
        ...DEFAULT_TRANSFER_VEHICLE_PARAMETERS,
        maximumProperAccelerationG: 0.05
      }
    });

    expect(lowerLoadRoute.transferSummary?.peakProperAccelerationG).toBeLessThanOrEqual(0.05);
    expect(
      (lowerLoadRoute.transferSummary?.departureBurnDurationSeconds ?? 0) +
      (lowerLoadRoute.transferSummary?.arrivalBurnDurationSeconds ?? 0)
    ).toBeGreaterThan(
      (route.transferSummary?.departureBurnDurationSeconds ?? 0) +
      (route.transferSummary?.arrivalBurnDurationSeconds ?? 0)
    );
    expect(lowerLoadRoute.transferSummary?.boundaryVelocityErrorMetersPerSecond).toBeLessThan(0.25);
  });

  it("rejects a rendezvous handoff in a non-TEME frame", () => {
    const rendezvous = createSyntheticRendezvous(departureTimeIso);

    expect(() => buildIssTransferRoute(
      issOmm,
      transferRequest,
      undefined,
      {
        ...rendezvous,
        departureState: {
          ...rendezvous.departureState,
          referenceFrame: "ITRF"
        }
      }
    )).toThrow(/TEME/);
  });

  it("rejects a rendezvous handoff whose epoch differs from the request", () => {
    const mismatchedDeparture = new Date(
      new Date(departureTimeIso).getTime() + 1_000
    ).toISOString();

    expect(() => buildIssTransferRoute(
      issOmm,
      transferRequest,
      undefined,
      createSyntheticRendezvous(mismatchedDeparture)
    )).toThrow(/request departure.*must match/i);
  });
});

function createSyntheticRendezvous(
  transferDepartureIso: string
): ParkingRendezvousSolution {
  const transferDeparture = new Date(transferDepartureIso);
  const transferDurationSeconds = 1_800;
  const departureState = propagateIssState(issOmm, transferDeparture);
  const targetArrivalState = propagateIssState(
    issOmm,
    new Date(transferDeparture.getTime() + transferDurationSeconds * 1_000)
  );

  return {
    waitSeconds: 0,
    transferDurationSeconds,
    transferDeparture,
    departureState,
    targetArrivalState,
    lambert: {
      departureVelocityMetersPerSecond: departureState.velocityMetersPerSecond,
      arrivalVelocityMetersPerSecond: targetArrivalState.velocityMetersPerSecond,
      transferAngleRadians: 1
    },
    departureDeltaVMetersPerSecond: 0,
    arrivalDeltaVMetersPerSecond: 0,
    totalDeltaVMetersPerSecond: 0,
    transferPeriapsisAltitudeMeters: 200_000,
    parkingSemiMajorAxisMeters: 6_578_137
  };
}

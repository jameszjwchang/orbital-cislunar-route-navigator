import { describe, expect, it } from "vitest";
import issOmmPayload from "../../../public/data/iss-omm.json";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { simulateLaunchAscent } from "./launchAscent";
import { buildIssGroundLaunchRoute } from "./issLaunchRoute";
import { DEFAULT_FALCON_9_PARAMETERS } from "./launchVehicles";
import { findIssLaunchWindows, getLaunchSiteInertialState } from "./launchWindows";
import { getSpaceportById } from "./spaceports";
import { getStandardAtmosphere } from "./standardAtmosphere";
import { cross, normalize } from "./vectors";

const omm = issOmmPayload[0] as IssOmmRecord;
const site = getSpaceportById("kennedy-space-center");
const searchStart = new Date("2026-07-14T00:00:00.000Z");

describe("1976 standard atmosphere", () => {
  it("matches standard sea-level and 11 km properties", () => {
    const seaLevel = getStandardAtmosphere(0);
    const elevenKm = getStandardAtmosphere(11_000);
    const vacuum = getStandardAtmosphere(100_000);

    expect(seaLevel.temperatureKelvin).toBeCloseTo(288.15, 2);
    expect(seaLevel.pressurePascals).toBeCloseTo(101_325, 0);
    expect(seaLevel.densityKilogramsPerCubicMeter).toBeCloseTo(1.225, 3);
    expect(elevenKm.temperatureKelvin).toBeCloseTo(216.77, 1);
    expect(elevenKm.pressurePascals).toBeGreaterThan(22_600);
    expect(elevenKm.pressurePascals).toBeLessThan(22_800);
    expect(vacuum.densityKilogramsPerCubicMeter).toBe(0);
    expect(vacuum.speedOfSoundMetersPerSecond).toBe(0);
  });
});

describe("ISS plane launch windows", () => {
  it("finds repeatable plane crossings with plausible launch azimuths", () => {
    const windows = findIssLaunchWindows(omm, site, searchStart);

    expect(windows).toHaveLength(3);
    expect(windows[0].planeAlignmentErrorDegrees).toBeLessThan(0.001);
    expect(windows[0].launchAzimuthDegrees).toBeGreaterThan(30);
    expect(windows[0].launchAzimuthDegrees).toBeLessThan(150);
    expect(new Date(windows[1].departureTimeIso).getTime()).toBeGreaterThan(
      new Date(windows[0].departureTimeIso).getTime()
    );
  });
});

describe("Falcon 9 educational ascent", () => {
  it("integrates a finite staged ground-to-orbit trajectory", () => {
    const departure = new Date(findIssLaunchWindows(omm, site, searchStart, 1)[0].departureTimeIso);
    const target = propagateIssState(omm, departure);
    const siteState = getLaunchSiteInertialState(site, departure);
    const result = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normalize(cross(target.positionMeters, target.velocityMetersPerSecond)),
      DEFAULT_FALCON_9_PARAMETERS
    );

    expect(result.leg.trajectory.length).toBeGreaterThan(150);
    expect(result.summary.stage1BurnTimeSeconds).toBeGreaterThan(140);
    expect(result.summary.stage1BurnTimeSeconds).toBeLessThan(175);
    expect(result.summary.propellantConsumedKilograms).toBeGreaterThan(450_000);
    expect(result.summary.peakDynamicPressurePascals).toBeGreaterThan(5_000);
    expect(result.summary.peakMach).toBeGreaterThan(5);
    expect(result.summary.peakMach).toBeLessThan(25);
    expect(result.summary.peakProperAccelerationG).toBeLessThan(4.2);
    expect(result.summary.insertionAltitudeMeters).toBeGreaterThan(100_000);
    expect(result.summary.liftoffCapable).toBe(true);
    expect(result.summary.initialThrustToWeightRatio).toBeGreaterThan(1);
    expect(result.summary.success).toBe(true);
    expect(result.summary.failureReason).toBeNull();
    expect(
      result.summary.propellantConsumedKilograms +
        result.summary.propellantRemainingKilograms
    ).toBeCloseTo(result.summary.totalPropellantCapacityKilograms, 6);
    expect(result.summary.achievedPerigeeAltitudeMeters).toBeGreaterThan(190_000);
    expect(result.summary.achievedApogeeAltitudeMeters).toBeLessThan(350_000);
    expect(result.summary.achievedInclinationDegrees).toBeCloseTo(Number(omm.INCLINATION), 0);
    expect(result.leg.trajectory.every((point) =>
      Number.isFinite(point.positionMeters.x) &&
      Number.isFinite(point.positionMeters.y) &&
      Number.isFinite(point.positionMeters.z)
    )).toBe(true);
  });

  it("is numerically stable when the RK4 step is halved", () => {
    const departure = new Date(findIssLaunchWindows(omm, site, searchStart, 1)[0].departureTimeIso);
    const target = propagateIssState(omm, departure);
    const siteState = getLaunchSiteInertialState(site, departure);
    const normal = normalize(cross(target.positionMeters, target.velocityMetersPerSecond));
    const halfSecond = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normal,
      DEFAULT_FALCON_9_PARAMETERS
    );
    const quarterSecond = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normal,
      { ...DEFAULT_FALCON_9_PARAMETERS, integrationTimeStepSeconds: 0.25 }
    );

    expect(
      Math.abs(
        halfSecond.summary.achievedPerigeeAltitudeMeters -
          quarterSecond.summary.achievedPerigeeAltitudeMeters
      )
    ).toBeLessThan(4_000);
    expect(
      Math.abs(
        halfSecond.summary.achievedApogeeAltitudeMeters -
          quarterSecond.summary.achievedApogeeAltitudeMeters
      )
    ).toBeLessThan(3_000);
    expect(
      Math.abs(
        halfSecond.summary.propellantConsumedKilograms -
          quarterSecond.summary.propellantConsumedKilograms
      )
    ).toBeLessThan(500);
  });

  it("builds a ground-origin route with launch alternatives and ascent metrics", () => {
    const route = buildIssGroundLaunchRoute(omm, {
      routeType: "earth-to-orbit",
      launchSiteId: site.id,
      targetId: "iss",
      departureTimeIso: searchStart.toISOString(),
      autoSelectLaunchWindow: true,
      launchParameters: DEFAULT_FALCON_9_PARAMETERS
    });
    const firstPoint = route.legs[0].trajectory[0];
    const ascentLeg = route.legs.find((leg) => leg.type === "launch-ascent")!;
    const phasingLeg = route.legs.find((leg) => leg.type === "parking-orbit-coast")!;
    const transferLeg = route.legs.find((leg) => leg.type === "transfer")!;

    expect(route.legs[0].type).toBe("launch-ascent");
    expect(route.legs[1].type).toBe("parking-orbit-coast");
    expect(route.launchWindows).toHaveLength(3);
    expect(route.alternativeLaunchTrajectories).toHaveLength(2);
    expect(route.launchSummary?.success).toBe(true);
    expect(Math.hypot(
      firstPoint.positionMeters.x,
      firstPoint.positionMeters.y,
      firstPoint.positionMeters.z
    )).toBeCloseTo(6_378_137, 0);
    expect(route.metrics.propellantKilograms).toBeGreaterThan(500_000);
    expect(route.metrics.peakProperAccelerationG).toBeLessThanOrEqual(4.01);
    expect(phasingLeg.metrics.durationSeconds).toBeGreaterThan(0);
    expect(phasingLeg.metrics.durationSeconds).toBeLessThanOrEqual(72 * 60 * 60);
    expect(phasingLeg.trajectory[0].timestampIso).toBe(
      ascentLeg.trajectory.at(-1)?.timestampIso
    );
    expect(phasingLeg.trajectory.at(-1)?.timestampIso).toBe(
      transferLeg.trajectory[0].timestampIso
    );
    expect(route.metrics.durationSeconds).toBeCloseTo(
      ascentLeg.metrics.durationSeconds +
        phasingLeg.metrics.durationSeconds +
        transferLeg.metrics.durationSeconds,
      6
    );
  });

  it("rejects an overweight vehicle at the pad and creates no orbital route", () => {
    const impossibleParameters = {
      ...DEFAULT_FALCON_9_PARAMETERS,
      payloadMassKilograms: 120_000_000
    };
    const route = buildIssGroundLaunchRoute(omm, {
      routeType: "earth-to-orbit",
      launchSiteId: site.id,
      targetId: "iss",
      departureTimeIso: searchStart.toISOString(),
      autoSelectLaunchWindow: true,
      launchParameters: impossibleParameters
    });
    const launch = route.launchSummary;

    expect(launch).not.toBeNull();
    expect(launch?.liftoffCapable).toBe(false);
    expect(launch?.initialThrustToWeightRatio).toBeLessThan(1);
    expect(launch?.failureReason).toBe("insufficient-liftoff-thrust");
    expect(launch?.propellantConsumedKilograms).toBe(0);
    expect(launch?.propellantRemainingKilograms).toBe(
      launch?.totalPropellantCapacityKilograms
    );
    expect(launch?.finalMassKilograms).toBe(launch?.initialMassKilograms);
    expect(route.legs).toHaveLength(1);
    expect(route.legs[0].type).toBe("launch-ascent");
    expect(route.legs[0].trajectory).toHaveLength(1);
    expect(route.metrics.durationSeconds).toBe(0);
    expect(route.metrics.deltaVMetersPerSecond).toBeNull();
    expect(route.targetTrajectory).toHaveLength(0);
    expect(route.alternativeLaunchTrajectories).toHaveLength(0);
  });
});

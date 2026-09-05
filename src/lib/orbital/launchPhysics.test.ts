import { describe, expect, it } from "vitest";
import issOmmPayload from "../../../public/data/iss-omm.json";
import { propagateIssState, type IssOmmRecord } from "./issEphemeris";
import { wgs84GeodeticHeightMeters } from "./earthGeometry";
import { simulateLaunchAscent } from "./launchAscent";
import { buildIssGroundLaunchRoute } from "./issLaunchRoute";
import {
  DEFAULT_FALCON_9_PARAMETERS,
  validateLaunchParameters
} from "./launchVehicles";
import {
  DEFAULT_TRANSFER_VEHICLE_PARAMETERS,
  getTransferVehicleDeltaVCapacity,
  validateTransferVehicleParameters
} from "./transferVehicles";
import { findIssLaunchWindows, getLaunchSiteInertialState } from "./launchWindows";
import { SPACEPORTS, getSpaceportById } from "./spaceports";
import { getStandardAtmosphere } from "./standardAtmosphere";
import { cross, distance, dot, normalize } from "./vectors";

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
  it("rejects parking altitudes below the supported no-drag model bound", () => {
    expect(() => validateLaunchParameters({
      ...DEFAULT_FALCON_9_PARAMETERS,
      targetParkingAltitudeMeters: 140_000
    })).toThrow(/between 185 km and 1,000 km/);
  });

  it("rejects integration steps outside the bounded accuracy/performance range", () => {
    expect(() => validateLaunchParameters({
      ...DEFAULT_FALCON_9_PARAMETERS,
      integrationTimeStepSeconds: 0.001
    })).toThrow(/between 0.025 and 0.1 seconds/);
    expect(() => validateLaunchParameters({
      ...DEFAULT_FALCON_9_PARAMETERS,
      integrationTimeStepSeconds: 0.101
    })).toThrow(/between 0.025 and 0.1 seconds/);
  });

  it("rejects non-finite engine throttle bounds", () => {
    expect(() => validateLaunchParameters({
      ...DEFAULT_FALCON_9_PARAMETERS,
      stage1: {
        ...DEFAULT_FALCON_9_PARAMETERS.stage1,
        minimumThrottle: Number.NaN
      }
    })).toThrow(/minimum throttle/);
  });

  it("validates transfer propellant against spacecraft wet mass", () => {
    expect(() => validateTransferVehicleParameters(
      {
        ...DEFAULT_TRANSFER_VEHICLE_PARAMETERS,
        propellantMassKilograms: DEFAULT_FALCON_9_PARAMETERS.payloadMassKilograms
      },
      DEFAULT_FALCON_9_PARAMETERS.payloadMassKilograms
    )).toThrow(/less than the payload\/spacecraft wet mass/);
    expect(getTransferVehicleDeltaVCapacity(
      DEFAULT_TRANSFER_VEHICLE_PARAMETERS,
      DEFAULT_FALCON_9_PARAMETERS.payloadMassKilograms
    )).toBeGreaterThan(500);
  });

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
    expect(result.summary.peakProperAccelerationElapsedSeconds).toBeGreaterThan(0);
    expect(result.summary.peakProperAccelerationElapsedSeconds).toBeLessThan(
      result.leg.metrics.durationSeconds
    );
    expect(result.summary.peakProperAccelerationPhase).not.toBeNull();
    expect(result.summary.accelerationLimitG).toBe(
      DEFAULT_FALCON_9_PARAMETERS.maximumProperAccelerationG
    );
    expect(result.summary.accelerationLimitActiveSeconds).toBeGreaterThan(0);
    expect(result.summary.accelerationLimitExceeded).toBe(false);
    expect(result.summary.insertionAltitudeMeters).toBeGreaterThan(100_000);
    expect(result.summary.liftoffCapable).toBe(true);
    expect(result.summary.initialThrustToWeightRatio).toBeGreaterThan(1);
    expect(result.summary.success).toBe(true);
    expect(result.summary.failureReason).toBeNull();
    expect(result.summary.dynamicPressureTargetPascals).toBe(
      DEFAULT_FALCON_9_PARAMETERS.maximumDynamicPressurePascals
    );
    expect(result.summary.dynamicPressureTargetExceeded).toBe(
      result.summary.peakDynamicPressurePascals >
        result.summary.dynamicPressureTargetPascals
    );
    if (result.summary.dynamicPressureTargetExceeded) {
      expect(result.summary.warning).toMatch(/Max-Q target exceeded/);
      expect(result.summary.warning).toContain("reactive throttle controller");
      expect(result.summary.warning).not.toContain("because the modeled engine minimum throttle could not hold it");
    }
    expect(result.leg.metrics.ascentDeliveredMetersPerSecond).toBeGreaterThan(8_000);
    expect(result.leg.metrics.ascentDeliveredMetersPerSecond).toBeLessThan(12_000);
    expect(result.leg.metrics.impulsiveManeuversMetersPerSecond).toBe(0);
    expect(result.leg.metrics.totalModeledMetersPerSecond).toBe(
      result.leg.metrics.ascentDeliveredMetersPerSecond
    );
    expect(result.leg.metrics.deltaVMetersPerSecond).toBe(
      result.leg.metrics.totalModeledMetersPerSecond
    );
    expect(
      result.summary.propellantConsumedKilograms +
        result.summary.propellantRemainingKilograms
    ).toBeCloseTo(result.summary.totalPropellantCapacityKilograms, 6);
    expect(result.summary.achievedPerigeeAltitudeMeters).toBeGreaterThan(190_000);
    expect(result.summary.achievedApogeeAltitudeMeters).toBeLessThan(350_000);
    expect(result.summary.achievedInclinationDegrees).toBeCloseTo(Number(omm.INCLINATION), 0);
    expect(result.summary.achievedPlaneAlignmentErrorDegrees).toBeLessThan(1);
    expect(result.leg.trajectory.every((point) =>
      Number.isFinite(point.positionMeters.x) &&
      Number.isFinite(point.positionMeters.y) &&
      Number.isFinite(point.positionMeters.z)
    )).toBe(true);
  });

  it("flies a lower-load ascent by changing the throttle acceleration cap", () => {
    const departure = new Date(findIssLaunchWindows(omm, site, searchStart, 1)[0].departureTimeIso);
    const target = propagateIssState(omm, departure);
    const siteState = getLaunchSiteInertialState(site, departure);
    const orbitNormal = normalize(cross(target.positionMeters, target.velocityMetersPerSecond));
    const standard = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      orbitNormal,
      DEFAULT_FALCON_9_PARAMETERS
    );
    const reducedLoad = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      orbitNormal,
      {
        ...DEFAULT_FALCON_9_PARAMETERS,
        maximumProperAccelerationG: 3.5
      }
    );

    expect(reducedLoad.summary.success).toBe(true);
    expect(reducedLoad.summary.peakProperAccelerationG).toBeLessThanOrEqual(3.51);
    expect(reducedLoad.summary.peakProperAccelerationG).toBeLessThan(
      standard.summary.peakProperAccelerationG
    );
    expect(reducedLoad.leg.metrics.durationSeconds).toBeGreaterThan(
      standard.leg.metrics.durationSeconds
    );
    expect(reducedLoad.summary.propellantConsumedKilograms).toBeGreaterThan(
      standard.summary.propellantConsumedKilograms
    );
    expect(reducedLoad.summary.accelerationLimitActiveSeconds).toBeGreaterThan(0);
    expect(reducedLoad.summary.accelerationLimitExceeded).toBe(false);
  });

  it("accepts the supported 185 km lower parking-orbit boundary", () => {
    const departure = new Date(findIssLaunchWindows(omm, site, searchStart, 1)[0].departureTimeIso);
    const target = propagateIssState(omm, departure);
    const siteState = getLaunchSiteInertialState(site, departure);
    const result = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normalize(cross(target.positionMeters, target.velocityMetersPerSecond)),
      {
        ...DEFAULT_FALCON_9_PARAMETERS,
        targetParkingAltitudeMeters: 185_000
      }
    );

    expect({
      success: result.summary.success,
      perigee: result.summary.achievedPerigeeAltitudeMeters,
      apogee: result.summary.achievedApogeeAltitudeMeters,
      propellantRemaining: result.summary.propellantRemainingKilograms
    }).toEqual({
      success: true,
      perigee: expect.any(Number),
      apogee: expect.any(Number),
      propellantRemaining: expect.any(Number)
    });
    expect(result.summary.achievedPerigeeAltitudeMeters).toBeGreaterThanOrEqual(180_000);
    expect(result.summary.achievedApogeeAltitudeMeters).toBeLessThanOrEqual(215_000);
  });

  it.each(SPACEPORTS.map((spaceport) => [spaceport.name, spaceport.id] as const))(
    "reaches the ISS parking-orbit plane from %s at its next plane crossing",
    (_spaceportName, spaceportId) => {
      const launchSite = getSpaceportById(spaceportId);
      const departure = new Date(
        findIssLaunchWindows(omm, launchSite, searchStart, 1)[0].departureTimeIso
      );
      const target = propagateIssState(omm, departure);
      const siteState = getLaunchSiteInertialState(launchSite, departure);
      const result = simulateLaunchAscent(
        departure,
        siteState.positionMeters,
        siteState.velocityMetersPerSecond,
        normalize(cross(target.positionMeters, target.velocityMetersPerSecond)),
        DEFAULT_FALCON_9_PARAMETERS
      );
      const restart = result.leg.trajectory.find(
        (point) => point.label === "Second-stage restart"
      );

      expect(result.summary.success).toBe(true);
      expect(result.summary.achievedPlaneAlignmentErrorDegrees).toBeLessThan(1);
      expect(result.summary.achievedPerigeeAltitudeMeters).toBeGreaterThanOrEqual(180_000);
      expect(result.summary.achievedApogeeAltitudeMeters).toBeLessThanOrEqual(230_000);
      expect(restart).toBeDefined();
      expect(Math.abs(
        restart
          ? dot(
              restart.velocityMetersPerSecond,
              normalize(restart.positionMeters)
            )
          : Number.POSITIVE_INFINITY
      )).toBeLessThan(1e-6);
    }
  );

  it.each([
    ["Starbase / Boca Chica", "starbase-boca-chica"],
    ["Wenchang Space Launch Site", "wenchang"]
  ] as const)("builds a continuous ISS intercept route from %s", (
    _spaceportName,
    launchSiteId
  ) => {
    const route = buildIssGroundLaunchRoute(omm, {
      routeType: "earth-to-orbit",
      launchSiteId,
      targetId: "iss",
      departureTimeIso: searchStart.toISOString(),
      autoSelectLaunchWindow: true,
      rendezvousProfileMode: "balanced",
      launchParameters: DEFAULT_FALCON_9_PARAMETERS,
      transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
    });

    expect(route.launchSummary?.success).toBe(true);
    expect(route.planningFailure).toBeNull();
    expect(route.legs.map((leg) => leg.type)).toEqual([
      "launch-ascent",
      "parking-orbit-coast",
      "transfer",
      "orbit-insertion"
    ]);
  });

  it("is numerically stable when the RK4 step is halved", () => {
    const departure = new Date(findIssLaunchWindows(omm, site, searchStart, 1)[0].departureTimeIso);
    const target = propagateIssState(omm, departure);
    const siteState = getLaunchSiteInertialState(site, departure);
    const normal = normalize(cross(target.positionMeters, target.velocityMetersPerSecond));
    const tenthSecond = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normal,
      { ...DEFAULT_FALCON_9_PARAMETERS, integrationTimeStepSeconds: 0.1 }
    );
    const twentiethSecond = simulateLaunchAscent(
      departure,
      siteState.positionMeters,
      siteState.velocityMetersPerSecond,
      normal,
      { ...DEFAULT_FALCON_9_PARAMETERS, integrationTimeStepSeconds: 0.05 }
    );

    expect(
      Math.abs(
        tenthSecond.summary.achievedPerigeeAltitudeMeters -
          twentiethSecond.summary.achievedPerigeeAltitudeMeters
      )
    ).toBeLessThan(10);
    expect(
      Math.abs(
        tenthSecond.summary.achievedApogeeAltitudeMeters -
          twentiethSecond.summary.achievedApogeeAltitudeMeters
      )
    ).toBeLessThan(5);
    expect(
      Math.abs(
        tenthSecond.summary.propellantConsumedKilograms -
          twentiethSecond.summary.propellantConsumedKilograms
      )
    ).toBeLessThan(0.01);
    expect(
      Math.abs(
        (tenthSecond.leg.metrics.ascentDeliveredMetersPerSecond ?? 0) -
          (twentiethSecond.leg.metrics.ascentDeliveredMetersPerSecond ?? 0)
      )
    ).toBeLessThan(0.01);
  });

  it("builds a ground-origin route with launch alternatives and ascent metrics", () => {
    const route = buildIssGroundLaunchRoute(omm, {
      routeType: "earth-to-orbit",
      launchSiteId: site.id,
      targetId: "iss",
      departureTimeIso: searchStart.toISOString(),
      autoSelectLaunchWindow: true,
      rendezvousProfileMode: "balanced",
      launchParameters: DEFAULT_FALCON_9_PARAMETERS,
      transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
    });
    const firstPoint = route.legs[0].trajectory[0];
    const ascentLeg = route.legs.find((leg) => leg.type === "launch-ascent")!;
    const phasingLeg = route.legs.find((leg) => leg.type === "parking-orbit-coast")!;
    const transferLeg = route.legs.find((leg) => leg.type === "transfer")!;
    const insertionLeg = route.legs.find((leg) => leg.type === "orbit-insertion")!;
    const ascentEnd = ascentLeg.trajectory.at(-1)!;
    const phasingStart = phasingLeg.trajectory[0];
    const phasingEnd = phasingLeg.trajectory.at(-1)!;
    const transferStart = transferLeg.trajectory[0];
    const transferEnd = transferLeg.trajectory.at(-1)!;
    const insertionState = insertionLeg.trajectory[0];

    expect(route.legs[0].type).toBe("launch-ascent");
    expect(route.legs[1].type).toBe("parking-orbit-coast");
    expect(route.launchWindows).toHaveLength(3);
    expect(route.alternativeLaunchTrajectories).toHaveLength(2);
    expect(route.launchSummary?.success).toBe(true);
    expect(route.launchSummary?.achievedPlaneAlignmentErrorDegrees).toBeLessThan(1);
    expect(route.planningFailure).toBeNull();
    expect(wgs84GeodeticHeightMeters(firstPoint.positionMeters)).toBeCloseTo(0, 3);
    expect(route.metrics.ascentPropellantKilograms).toBeGreaterThan(500_000);
    expect(route.metrics.spacecraftPropellantKilograms).toBeGreaterThan(0);
    expect(route.metrics.propellantKilograms).toBeGreaterThan(
      route.metrics.ascentPropellantKilograms ?? 0
    );
    expect(route.transferSummary).not.toBeNull();
    expect(route.metrics.peakProperAccelerationG).toBeLessThanOrEqual(4.01);
    expect(phasingLeg.metrics.durationSeconds).toBeGreaterThan(0);
    expect(phasingLeg.metrics.durationSeconds).toBeLessThanOrEqual(72 * 60 * 60);
    expect(phasingLeg.trajectory[0].timestampIso).toBe(
      ascentLeg.trajectory.at(-1)?.timestampIso
    );
    expect(phasingLeg.trajectory.at(-1)?.timestampIso).toBe(
      transferLeg.trajectory[0].timestampIso
    );
    expect(distance(ascentEnd.positionMeters, phasingStart.positionMeters)).toBeLessThan(0.001);
    expect(distance(
      ascentEnd.velocityMetersPerSecond,
      phasingStart.velocityMetersPerSecond
    )).toBeLessThan(0.001);
    expect(distance(phasingEnd.positionMeters, transferStart.positionMeters)).toBeLessThan(0.001);
    expect(distance(
      phasingEnd.velocityMetersPerSecond,
      transferStart.velocityMetersPerSecond
    )).toBeLessThan(0.001);
    expect(distance(transferEnd.positionMeters, insertionState.positionMeters)).toBeLessThan(0.001);
    expect(distance(
      transferEnd.velocityMetersPerSecond,
      insertionState.velocityMetersPerSecond
    )).toBeLessThan(0.25);
    expect(transferLeg.model.name).toBe("Finite-burn three-dimensional intercept");
    expect(route.metrics.durationSeconds).toBeCloseTo(
      ascentLeg.metrics.durationSeconds +
        phasingLeg.metrics.durationSeconds +
        transferLeg.metrics.durationSeconds +
        insertionLeg.metrics.durationSeconds,
      6
    );
    expect(phasingLeg.metrics.ascentDeliveredMetersPerSecond).toBe(0);
    expect(phasingLeg.metrics.impulsiveManeuversMetersPerSecond).toBe(0);
    expect(phasingLeg.metrics.totalModeledMetersPerSecond).toBe(0);
    expect(route.metrics.ascentDeliveredMetersPerSecond).toBe(
      ascentLeg.metrics.ascentDeliveredMetersPerSecond
    );
    expect(route.metrics.impulsiveManeuversMetersPerSecond).toBe(0);
    expect(route.metrics.finiteBurnDeliveredMetersPerSecond).toBe(
      route.legs
        .filter((leg) => leg.type === "transfer" || leg.type === "orbit-insertion")
        .reduce(
          (total, leg) => total + (leg.metrics.finiteBurnDeliveredMetersPerSecond ?? 0),
          0
        )
    );
    expect(route.metrics.totalModeledMetersPerSecond).toBeCloseTo(
      (route.metrics.ascentDeliveredMetersPerSecond ?? 0) +
        (route.metrics.finiteBurnDeliveredMetersPerSecond ?? 0) +
        (route.metrics.impulsiveManeuversMetersPerSecond ?? 0),
      8
    );
    expect(route.metrics.deltaVMetersPerSecond).toBe(
      route.metrics.totalModeledMetersPerSecond
    );
    for (const leg of route.legs) {
      expect(leg.trajectory[0].elapsedSeconds).toBe(0);
      expect(leg.trajectory.at(-1)?.elapsedSeconds).toBeCloseTo(
        leg.metrics.durationSeconds,
        6
      );
    }
  });

  it("ranks all modes from one shared set of distinct launch opportunities", () => {
    const route = buildIssGroundLaunchRoute(omm, {
      routeType: "earth-to-orbit",
      launchSiteId: site.id,
      targetId: "iss",
      departureTimeIso: searchStart.toISOString(),
      autoSelectLaunchWindow: true,
      rendezvousProfileMode: "balanced",
      launchParameters: DEFAULT_FALCON_9_PARAMETERS,
      transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
    });

    for (const mode of ["fastest", "balanced", "minimum-fuel"] as const) {
      const rankings = route.launchProfileRankings[mode];
      expect(rankings).toHaveLength(3);
      expect(new Set(rankings.map((window) => window.departureTimeIso)).size).toBe(3);
      expect(rankings.every((window) =>
        window.profile?.mode === mode
      )).toBe(true);
      const scores = rankings.map(
        (window) => window.profile?.rankingScore ?? Number.POSITIVE_INFINITY
      );
      expect(scores).toEqual([...scores].sort((left, right) => left - right));
    }

    expect(route.launchWindows).toEqual(route.launchProfileRankings.balanced);
    expect(route.departureTimeIso).toBe(route.launchWindows[0].departureTimeIso);
    expect(route.launchProfileSearchSummary?.launchOpportunityCount).toBeGreaterThanOrEqual(3);
    expect(route.launchProfileSearchSummary?.evaluatedPointCount).toBeGreaterThan(
      129 * 11
    );
    expect(route.launchProfileSearchSummary?.admissibleCandidateCount).toBeGreaterThan(0);
    const fastest = route.launchProfileRankings.fastest[0].profile!;
    const balanced = route.launchProfileRankings.balanced[0].profile!;
    const minimumFuel = route.launchProfileRankings["minimum-fuel"][0].profile!;
    expect(fastest.modeledRouteDurationSeconds).toBeLessThan(
      balanced.modeledRouteDurationSeconds
    );
    expect(balanced.modeledRouteDurationSeconds).toBeLessThan(
      minimumFuel.modeledRouteDurationSeconds
    );
    expect(fastest.rendezvousDeltaVMetersPerSecond).toBeGreaterThan(
      balanced.rendezvousDeltaVMetersPerSecond
    );
    expect(balanced.rendezvousDeltaVMetersPerSecond).toBeGreaterThan(
      minimumFuel.rendezvousDeltaVMetersPerSecond
    );
  }, 20_000);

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
      rendezvousProfileMode: "balanced",
      launchParameters: impossibleParameters,
      transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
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
    expect(route.metrics.ascentDeliveredMetersPerSecond).toBe(0);
    expect(route.metrics.impulsiveManeuversMetersPerSecond).toBe(0);
    expect(route.metrics.finiteBurnDeliveredMetersPerSecond).toBe(0);
    expect(route.metrics.spacecraftPropellantKilograms).toBe(0);
    expect(route.metrics.totalModeledMetersPerSecond).toBe(0);
    expect(route.metrics.deltaVMetersPerSecond).toBe(0);
    expect(route.targetTrajectory).toHaveLength(0);
    expect(route.alternativeLaunchTrajectories).toHaveLength(0);
  });

  it.each([
    "2026-07-14T03:00:00.000Z",
    "2026-07-14T18:00:00.000Z"
  ])("does not call the off-window insertion at %s a parking-orbit success", (
    departureTimeIso
  ) => {
    const route = buildIssGroundLaunchRoute(omm, {
      routeType: "earth-to-orbit",
      launchSiteId: site.id,
      targetId: "iss",
      departureTimeIso,
      autoSelectLaunchWindow: false,
      rendezvousProfileMode: "balanced",
      launchParameters: DEFAULT_FALCON_9_PARAMETERS,
      transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
    });

    expect(route.launchSummary?.success).toBe(false);
    expect(route.planningFailure).toBeNull();
    expect(route.launchSummary?.failureReason).toBe("parking-orbit-not-achieved");
    expect(route.legs).toHaveLength(1);
  });
});

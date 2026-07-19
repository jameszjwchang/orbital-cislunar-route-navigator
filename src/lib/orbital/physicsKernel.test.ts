import { describe, expect, it } from "vitest";
import {
  EARTH_CENTRAL_BODY,
  MOON_CENTRAL_BODY,
  calculateHohmannTransfer,
  cartesianStateToClassicalElements,
  circularOrbitPeriod,
  circularOrbitSpeed,
  createCentralBody,
  idealRocketEquation,
  planeChangeDeltaV,
  requiredFinalMass,
  requiredPropellantMass,
  solveKeplerEquation,
  specificOrbitalEnergy,
  visVivaSpeed
} from "./physicsKernel";

const TWO_PI = 2 * Math.PI;
const EARTH_200_KM_RADIUS_METERS = 6_578_137;
const EARTH_420_KM_RADIUS_METERS = 6_798_137;

describe("central-body and two-body orbital calculations", () => {
  it("creates an immutable, explicit SI-unit central body", () => {
    const body = createCentralBody({
      name: " Test body ",
      gravitationalParameterM3PerS2: 1_000,
      referenceRadiusMeters: 10
    });

    expect(body).toEqual({
      name: "Test body",
      gravitationalParameterM3PerS2: 1_000,
      referenceRadiusMeters: 10,
      rotationRateRadiansPerSecond: 0
    });
    expect(Object.isFrozen(body)).toBe(true);
  });

  it("matches representative low-Earth circular-orbit benchmarks", () => {
    const speed = circularOrbitSpeed(
      EARTH_CENTRAL_BODY,
      EARTH_200_KM_RADIUS_METERS
    );
    const period = circularOrbitPeriod(
      EARTH_CENTRAL_BODY,
      EARTH_200_KM_RADIUS_METERS
    );

    expect(speed).toBeCloseTo(7_784.261_748_6, 7);
    expect(period).toBeCloseTo(5_309.643_365_3, 6);
    expect(visVivaSpeed(
      EARTH_CENTRAL_BODY,
      EARTH_200_KM_RADIUS_METERS,
      EARTH_200_KM_RADIUS_METERS
    )).toBeCloseTo(speed, 10);
    expect(specificOrbitalEnergy(
      EARTH_CENTRAL_BODY,
      EARTH_200_KM_RADIUS_METERS,
      speed
    )).toBeCloseTo(-30_297_365.485_1, 3);
  });

  it("supports the same SI-unit primitives for a 100 km lunar orbit", () => {
    const radiusMeters = MOON_CENTRAL_BODY.referenceRadiusMeters + 100_000;

    expect(circularOrbitSpeed(MOON_CENTRAL_BODY, radiusMeters))
      .toBeCloseTo(1_633.848_833_7, 7);
    expect(circularOrbitPeriod(MOON_CENTRAL_BODY, radiusMeters))
      .toBeCloseTo(7_065.968_677_7, 6);
    expect(MOON_CENTRAL_BODY.rotationRateRadiansPerSecond)
      .toBeCloseTo(2.661_699_527e-6, 14);
  });

  it("matches a 200 km to 420 km Earth Hohmann transfer benchmark", () => {
    const transfer = calculateHohmannTransfer(
      EARTH_CENTRAL_BODY,
      EARTH_200_KM_RADIUS_METERS,
      EARTH_420_KM_RADIUS_METERS
    );

    expect(transfer.semiMajorAxisMeters).toBe(6_688_137);
    expect(transfer.durationSeconds).toBeCloseTo(2_721.690_427_1, 6);
    expect(transfer.departureDeltaVMetersPerSecond).toBeCloseTo(63.752_931_6, 7);
    expect(transfer.arrivalDeltaVMetersPerSecond).toBeCloseTo(63.230_743_7, 7);
    expect(transfer.totalDeltaVMetersPerSecond).toBeCloseTo(126.983_675_3, 7);
  });

  it("is symmetric in total delta-v and duration for raising and lowering", () => {
    const raising = calculateHohmannTransfer(
      EARTH_CENTRAL_BODY,
      EARTH_200_KM_RADIUS_METERS,
      EARTH_420_KM_RADIUS_METERS
    );
    const lowering = calculateHohmannTransfer(
      EARTH_CENTRAL_BODY,
      EARTH_420_KM_RADIUS_METERS,
      EARTH_200_KM_RADIUS_METERS
    );

    expect(lowering.durationSeconds).toBeCloseTo(raising.durationSeconds, 12);
    expect(lowering.totalDeltaVMetersPerSecond).toBeCloseTo(
      raising.totalDeltaVMetersPerSecond,
      12
    );
    expect(lowering.departureDeltaVMetersPerSecond).toBeCloseTo(
      raising.arrivalDeltaVMetersPerSecond,
      12
    );
  });

  it("computes an impulsive plane change and its limiting cases", () => {
    expect(planeChangeDeltaV(7_660, 28.5 * Math.PI / 180)).toBeCloseTo(
      3_771.068_449_2,
      6
    );
    expect(planeChangeDeltaV(7_660, 0)).toBe(0);
    expect(planeChangeDeltaV(7_660, Math.PI)).toBeCloseTo(15_320, 10);
  });
});

describe("ideal rocket equation", () => {
  const burn = {
    initialMassKilograms: 10_000,
    finalMassKilograms: 5_000,
    specificImpulseSeconds: 300
  };

  it("matches a deterministic Tsiolkovsky benchmark", () => {
    expect(idealRocketEquation(burn)).toBeCloseTo(2_039.235_539_5, 7);
  });

  it("round-trips delta-v through final and propellant mass", () => {
    const deltaVMetersPerSecond = idealRocketEquation(burn);
    const inverseInput = {
      initialMassKilograms: burn.initialMassKilograms,
      deltaVMetersPerSecond,
      specificImpulseSeconds: burn.specificImpulseSeconds
    };

    expect(requiredFinalMass(inverseInput)).toBeCloseTo(
      burn.finalMassKilograms,
      10
    );
    expect(requiredPropellantMass(inverseInput)).toBeCloseTo(5_000, 10);
    expect(requiredPropellantMass({
      ...inverseInput,
      deltaVMetersPerSecond: 0
    })).toBe(0);
  });
});

describe("elliptic Kepler equation", () => {
  it("matches a published-style deterministic benchmark", () => {
    const eccentricAnomaly = solveKeplerEquation(1, 0.1);

    expect(eccentricAnomaly).toBeCloseTo(1.088_597_752_397_893_6, 12);
    expect(
      eccentricAnomaly - 0.1 * Math.sin(eccentricAnomaly)
    ).toBeCloseTo(1, 13);
  });

  it("preserves positive and negative whole revolutions", () => {
    for (const revolutionCount of [-3, -1, 0, 2, 5]) {
      const meanAnomaly = 0.35 + revolutionCount * TWO_PI;
      const eccentricAnomaly = solveKeplerEquation(meanAnomaly, 0.75);

      expect(
        eccentricAnomaly - 0.75 * Math.sin(eccentricAnomaly)
      ).toBeCloseTo(meanAnomaly, 12);
    }
  });

  it("converges for a high-eccentricity edge case", () => {
    const meanAnomaly = 1e-4;
    const eccentricity = 0.999;
    const eccentricAnomaly = solveKeplerEquation(meanAnomaly, eccentricity);

    expect(
      eccentricAnomaly - eccentricity * Math.sin(eccentricAnomaly)
    ).toBeCloseTo(meanAnomaly, 13);
  });
});

describe("Cartesian state to classical orbital elements", () => {
  it("recovers the standard Vallado-style Cartesian-state benchmark", () => {
    const elements = cartesianStateToClassicalElements(EARTH_CENTRAL_BODY, {
      positionMeters: {
        x: 6_524_834,
        y: 6_862_875,
        z: 6_448_296
      },
      velocityMetersPerSecond: {
        x: 4_901.327,
        y: 5_533.756,
        z: -1_976.341
      }
    });

    expect(elements.semiMajorAxisMeters).toBeCloseTo(36_127_337.6, -1);
    expect(elements.eccentricity).toBeCloseTo(0.832_853, 5);
    expect(elements.inclinationRadians * 180 / Math.PI).toBeCloseTo(87.869, 2);
    expect(
      elements.rightAscensionOfAscendingNodeRadians * 180 / Math.PI
    ).toBeCloseTo(227.898, 2);
    expect(
      elements.argumentOfPeriapsisRadians * 180 / Math.PI
    ).toBeCloseTo(53.38, 1);
    expect(elements.trueAnomalyRadians * 180 / Math.PI).toBeCloseTo(92.335, 2);
  });

  it("uses deterministic conventions for a circular equatorial orbit", () => {
    const radiusMeters = EARTH_420_KM_RADIUS_METERS;
    const speedMetersPerSecond = circularOrbitSpeed(
      EARTH_CENTRAL_BODY,
      radiusMeters
    );
    const longitudeRadians = 1.2;
    const elements = cartesianStateToClassicalElements(EARTH_CENTRAL_BODY, {
      positionMeters: {
        x: radiusMeters * Math.cos(longitudeRadians),
        y: radiusMeters * Math.sin(longitudeRadians),
        z: 0
      },
      velocityMetersPerSecond: {
        x: -speedMetersPerSecond * Math.sin(longitudeRadians),
        y: speedMetersPerSecond * Math.cos(longitudeRadians),
        z: 0
      }
    });

    expect(elements.semiMajorAxisMeters).toBeCloseTo(radiusMeters, 6);
    expect(elements.eccentricity).toBeLessThan(1e-12);
    expect(elements.inclinationRadians).toBe(0);
    expect(elements.rightAscensionOfAscendingNodeRadians).toBe(0);
    expect(elements.argumentOfPeriapsisRadians).toBe(0);
    expect(elements.trueAnomalyRadians).toBeCloseTo(longitudeRadians, 12);
    expect(elements.periapsisRadiusMeters).toBeCloseTo(radiusMeters, 6);
    expect(elements.apoapsisRadiusMeters).toBeCloseTo(radiusMeters, 6);
  });
});

describe("physics-kernel input validation", () => {
  it("rejects invalid central bodies and orbital inputs", () => {
    expect(() => createCentralBody({
      name: "",
      gravitationalParameterM3PerS2: 1,
      referenceRadiusMeters: 1
    })).toThrow(/name/);
    expect(() => createCentralBody({
      name: "Invalid",
      gravitationalParameterM3PerS2: Number.NaN,
      referenceRadiusMeters: 1
    })).toThrow(/gravitationalParameter/);
    expect(() => circularOrbitSpeed(
      EARTH_CENTRAL_BODY,
      EARTH_CENTRAL_BODY.referenceRadiusMeters
    )).toThrow(/reference radius/);
    expect(() => visVivaSpeed(EARTH_CENTRAL_BODY, 7_000_000, 1_000_000))
      .toThrow(/real vis-viva speed/);
  });

  it("rejects invalid burn and Kepler inputs", () => {
    expect(() => planeChangeDeltaV(7_500, Math.PI + 0.01)).toThrow(/\[0, π\]/);
    expect(() => idealRocketEquation({
      initialMassKilograms: 1_000,
      finalMassKilograms: 1_001,
      specificImpulseSeconds: 300
    })).toThrow(/finalMass/);
    expect(() => requiredFinalMass({
      initialMassKilograms: 1_000,
      deltaVMetersPerSecond: -1,
      specificImpulseSeconds: 300
    })).toThrow(/deltaV/);
    expect(() => solveKeplerEquation(0, 1)).toThrow(/eccentricity/);
    expect(() => solveKeplerEquation(0, 0.1, { maximumIterations: 0 }))
      .toThrow(/maximumIterations/);
  });

  it("rejects a degenerate radial Cartesian state", () => {
    expect(() => cartesianStateToClassicalElements(EARTH_CENTRAL_BODY, {
      positionMeters: { x: 7_000_000, y: 0, z: 0 },
      velocityMetersPerSecond: { x: 1_000, y: 0, z: 0 }
    })).toThrow(/angular-momentum/);
  });
});

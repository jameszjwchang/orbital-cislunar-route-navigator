import { describe, expect, it } from "vitest";
import {
  centralGravityAcceleration,
  j2PerturbationAcceleration,
  propagateOblateGravityRk4
} from "./gravity";
import { distance, magnitude } from "./vectors";

const EARTH = {
  gravitationalParameterM3PerS2: 3.986_004_418e14,
  equatorialRadiusMeters: 6_378_137,
  j2: 1.082_626_68e-3
};

describe("central and J2 gravity", () => {
  it("returns the expected central acceleration at a 400 km equatorial orbit", () => {
    const radius = EARTH.equatorialRadiusMeters + 400_000;
    const acceleration = centralGravityAcceleration(
      { x: radius, y: 0, z: 0 },
      EARTH.gravitationalParameterM3PerS2
    );

    expect(acceleration.x).toBeCloseTo(
      -EARTH.gravitationalParameterM3PerS2 / radius ** 2,
      12
    );
    expect(acceleration.y).toBeCloseTo(0, 15);
    expect(acceleration.z).toBeCloseTo(0, 15);
  });

  it("adds a small inward J2 correction on the equator", () => {
    const radius = EARTH.equatorialRadiusMeters + 400_000;
    const perturbation = j2PerturbationAcceleration(
      { x: radius, y: 0, z: 0 },
      EARTH
    );

    expect(perturbation.x).toBeLessThan(0);
    expect(Math.abs(perturbation.x)).toBeGreaterThan(0.005);
    expect(Math.abs(perturbation.x)).toBeLessThan(0.02);
    expect(perturbation.z).toBeCloseTo(0, 15);
  });

  it("keeps a central-gravity circular orbit bounded over one period", () => {
    const radius = EARTH.equatorialRadiusMeters + 400_000;
    const speed = Math.sqrt(EARTH.gravitationalParameterM3PerS2 / radius);
    const period = 2 * Math.PI * Math.sqrt(
      radius ** 3 / EARTH.gravitationalParameterM3PerS2
    );
    const centralOnly = { ...EARTH, j2: 0 };
    const initial = {
      positionMeters: { x: radius, y: 0, z: 0 },
      velocityMetersPerSecond: { x: 0, y: speed, z: 0 }
    };
    const propagated = propagateOblateGravityRk4(
      initial,
      period,
      centralOnly,
      10
    );

    expect(distance(propagated.positionMeters, initial.positionMeters)).toBeLessThan(1);
    expect(
      distance(propagated.velocityMetersPerSecond, initial.velocityMetersPerSecond)
    ).toBeLessThan(0.002);
    expect(magnitude(propagated.positionMeters)).toBeCloseTo(radius, 0);
  });

  it("rejects invalid body parameters", () => {
    expect(() => j2PerturbationAcceleration(
      { x: 7_000_000, y: 0, z: 0 },
      { ...EARTH, j2: -1 }
    )).toThrow(/J2/i);
  });

  it("validates the initial state even for a zero-duration propagation", () => {
    expect(() => propagateOblateGravityRk4(
      {
        positionMeters: { x: Number.NaN, y: 0, z: 0 },
        velocityMetersPerSecond: { x: 0, y: 0, z: 0 }
      },
      0,
      EARTH
    )).toThrow(/initial position/i);
    expect(() => propagateOblateGravityRk4(
      {
        positionMeters: { x: 7_000_000, y: 0, z: 0 },
        velocityMetersPerSecond: { x: 0, y: Number.POSITIVE_INFINITY, z: 0 }
      },
      0,
      EARTH
    )).toThrow(/initial velocity/i);
  });
});

import { describe, expect, it } from "vitest";
import { distance, cross, normalize } from "./vectors";
import {
  LambertNoSolutionError,
  propagateTwoBodyUniversal,
  solveLambertUniversal
} from "./lambert";

const EARTH_MU = 3.986_004_418e14;

describe("universal-variable Lambert solver", () => {
  it("matches the standard Vallado boundary-value example", () => {
    const departure = { x: 5_000_000, y: 10_000_000, z: 2_100_000 };
    const arrival = { x: -14_600_000, y: 2_500_000, z: 7_000_000 };
    const solution = solveLambertUniversal(
      departure,
      arrival,
      3_600,
      3.986e14,
      normalize(cross(departure, arrival))
    );

    expect(solution.departureVelocityMetersPerSecond.x).toBeCloseTo(-5_992.5, 0);
    expect(solution.departureVelocityMetersPerSecond.y).toBeCloseTo(1_925.4, 0);
    expect(solution.departureVelocityMetersPerSecond.z).toBeCloseTo(3_245.6, 0);
    expect(solution.arrivalVelocityMetersPerSecond.x).toBeCloseTo(-3_312.5, 0);
    expect(solution.arrivalVelocityMetersPerSecond.y).toBeCloseTo(-4_196.6, 0);
    expect(solution.arrivalVelocityMetersPerSecond.z).toBeCloseTo(-385.3, 0);
  });

  it("propagates the Lambert departure state to its requested endpoint", () => {
    const departure = { x: 6_578_137, y: 0, z: 0 };
    const arrival = { x: -6_750_000, y: 350_000, z: 120_000 };
    const duration = 2_720;
    const solution = solveLambertUniversal(
      departure,
      arrival,
      duration,
      EARTH_MU,
      { x: 0, y: 0, z: 1 }
    );
    const propagated = propagateTwoBodyUniversal(
      departure,
      solution.departureVelocityMetersPerSecond,
      duration,
      EARTH_MU
    );

    expect(distance(propagated.positionMeters, arrival)).toBeLessThan(0.1);
    expect(
      distance(
        propagated.velocityMetersPerSecond,
        solution.arrivalVelocityMetersPerSecond
      )
    ).toBeLessThan(1e-4);
  });

  it("preserves a circular state over one complete two-body period", () => {
    const radius = 6_778_137;
    const speed = Math.sqrt(EARTH_MU / radius);
    const period = 2 * Math.PI * Math.sqrt(radius ** 3 / EARTH_MU);
    const initialPosition = { x: radius, y: 0, z: 0 };
    const initialVelocity = { x: 0, y: speed, z: 0 };
    const propagated = propagateTwoBodyUniversal(
      initialPosition,
      initialVelocity,
      period,
      EARTH_MU
    );

    expect(distance(propagated.positionMeters, initialPosition)).toBeLessThan(0.01);
    expect(distance(propagated.velocityMetersPerSecond, initialVelocity)).toBeLessThan(1e-5);
  });

  it("rejects singular and non-physical requests", () => {
    expect(() => solveLambertUniversal(
      { x: 7_000_000, y: 0, z: 0 },
      { x: -7_000_000, y: 0, z: 0 },
      2_700,
      EARTH_MU,
      { x: 0, y: 0, z: 1 }
    )).toThrow(/singular/i);
    expect(() => propagateTwoBodyUniversal(
      { x: 7_000_000, y: 0, z: 0 },
      { x: 0, y: 7_500, z: 0 },
      100,
      -1
    )).toThrow(/gravitational parameter/i);
  });

  it("distinguishes unsupported Lambert geometry from invalid propagation input", () => {
    expect(() => solveLambertUniversal(
      { x: 7_000_000, y: 0, z: 0 },
      { x: -7_000_000, y: 0, z: 0 },
      2_700,
      EARTH_MU,
      { x: 0, y: 0, z: 1 }
    )).toThrow(LambertNoSolutionError);
    expect(() => propagateTwoBodyUniversal(
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      0,
      EARTH_MU
    )).toThrow(/initial radius/i);
  });
});

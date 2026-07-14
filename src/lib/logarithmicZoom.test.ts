import { describe, expect, it } from "vitest";
import {
  clampZoomCenterDistance,
  getLogarithmicZoomCenterDistance,
  type LogarithmicZoomProfile
} from "./logarithmicZoom";

const issProfile: LogarithmicZoomProfile = {
  targetRadiusMeters: 0,
  minimumClearanceMeters: 8,
  maximumClearanceMeters: 900
};

describe("logarithmic focused-object zoom", () => {
  it("uses multiplicative steps that become smaller near the target", () => {
    const farStep = 900 - getLogarithmicZoomCenterDistance(900, -100, issProfile);
    const nearStep = 20 - getLogarithmicZoomCenterDistance(20, -100, issProfile);

    expect(farStep).toBeGreaterThan(nearStep * 40);
  });

  it("never crosses the ISS center-distance limits", () => {
    expect(getLogarithmicZoomCenterDistance(8, -10_000, issProfile)).toBe(8);
    expect(getLogarithmicZoomCenterDistance(900, 10_000, issProfile)).toBe(900);
    expect(clampZoomCenterDistance(2, issProfile)).toBe(8);
    expect(clampZoomCenterDistance(1_200, issProfile)).toBe(900);
  });

  it("scales a spherical target by clearance above its surface", () => {
    const earthProfile: LogarithmicZoomProfile = {
      targetRadiusMeters: 6_371_000,
      minimumClearanceMeters: 50_000,
      maximumClearanceMeters: 500_000_000
    };
    const currentDistance = earthProfile.targetRadiusMeters + 100_000;
    const nextDistance = getLogarithmicZoomCenterDistance(currentDistance, -100, earthProfile);
    const clearanceChange = currentDistance - nextDistance;

    expect(clearanceChange).toBeGreaterThan(10_000);
    expect(clearanceChange).toBeLessThan(20_000);
  });
});

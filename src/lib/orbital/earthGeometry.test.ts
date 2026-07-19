import { describe, expect, it } from "vitest";
import { degreesToRadians, geodeticToEcf } from "satellite.js";
import {
  EARTH_POLAR_RADIUS_METERS,
  EARTH_RADIUS_METERS
} from "./constants";
import {
  cartesianToWgs84Geodetic,
  wgs84GeodeticToCartesian
} from "./earthGeometry";

describe("WGS-84 Earth geometry", () => {
  it("distinguishes equatorial and polar reference radii", () => {
    expect(cartesianToWgs84Geodetic({
      x: EARTH_RADIUS_METERS,
      y: 0,
      z: 0
    }).heightMeters).toBeCloseTo(0, 8);
    expect(cartesianToWgs84Geodetic({
      x: 0,
      y: 0,
      z: EARTH_POLAR_RADIUS_METERS
    }).heightMeters).toBeCloseTo(0, 8);
  });

  it("recovers a launch-pad geodetic position and local vertical", () => {
    const latitude = degreesToRadians(28.608_389);
    const longitude = degreesToRadians(-80.604_333);
    const ecfKilometers = geodeticToEcf({ latitude, longitude, height: 0 });
    const geometry = cartesianToWgs84Geodetic({
      x: ecfKilometers.x * 1_000,
      y: ecfKilometers.y * 1_000,
      z: ecfKilometers.z * 1_000
    });

    expect(geometry.heightMeters).toBeCloseTo(0, 4);
    expect(geometry.latitudeRadians).toBeCloseTo(latitude, 10);
    expect(geometry.longitudeRadians).toBeCloseTo(longitude, 11);
    expect(geometry.surfaceNormal.z).toBeCloseTo(Math.sin(latitude), 10);

    const roundTrip = wgs84GeodeticToCartesian(latitude, longitude, 0);
    expect(roundTrip.x).toBeCloseTo(ecfKilometers.x * 1_000, 4);
    expect(roundTrip.y).toBeCloseTo(ecfKilometers.y * 1_000, 4);
    expect(roundTrip.z).toBeCloseTo(ecfKilometers.z * 1_000, 4);
  });

  it("rejects a non-finite or center position", () => {
    expect(() => cartesianToWgs84Geodetic({ x: 0, y: 0, z: 0 }))
      .toThrow(/center/);
    expect(() => cartesianToWgs84Geodetic({ x: Number.NaN, y: 0, z: 0 }))
      .toThrow(/finite/);
  });
});

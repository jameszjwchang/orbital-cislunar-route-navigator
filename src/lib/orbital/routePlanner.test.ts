import { describe, expect, it } from "vitest";
import { DEFAULT_FALCON_9_PARAMETERS } from "./launchVehicles";
import { DEFAULT_TRANSFER_VEHICLE_PARAMETERS } from "./transferVehicles";
import { getMockRoute } from "./mockRoute";
import {
  getDefaultTargetForRouteType,
  getTargetIdFallback,
  getTargetOptionsForRouteType,
  isRendezvousProfileMode,
  isTargetAvailableForRouteType
} from "./routePlanner";

describe("mission architecture targets", () => {
  it("offers only the ISS for Earth-to-Orbit missions", () => {
    expect(getTargetOptionsForRouteType("earth-to-orbit")).toEqual([
      { id: "iss", name: "International Space Station" }
    ]);
    expect(getDefaultTargetForRouteType("earth-to-orbit")).toBe("iss");
    expect(isTargetAvailableForRouteType("moon", "earth-to-orbit")).toBe(false);
  });

  it("offers only the Moon for Earth-to-Moon missions", () => {
    expect(getTargetOptionsForRouteType("earth-to-moon")).toEqual([
      { id: "moon", name: "Moon" }
    ]);
    expect(getDefaultTargetForRouteType("earth-to-moon")).toBe("moon");
    expect(isTargetAvailableForRouteType("iss", "earth-to-moon")).toBe(false);
  });

  it("replaces a stale target with the target for the selected architecture", () => {
    expect(getTargetIdFallback("moon", "earth-to-orbit")).toBe("iss");
    expect(getTargetIdFallback("iss", "earth-to-moon")).toBe("moon");
  });

  it("does not invent delta-v for the conceptual Moon route", () => {
    const route = getMockRoute({
      routeType: "earth-to-moon",
      launchSiteId: "kennedy-space-center",
      targetId: "moon",
      departureTimeIso: "2026-07-19T00:00:00.000Z",
      autoSelectLaunchWindow: false,
      rendezvousProfileMode: "balanced",
      launchParameters: DEFAULT_FALCON_9_PARAMETERS,
      transferVehicleParameters: DEFAULT_TRANSFER_VEHICLE_PARAMETERS
    });

    expect(route.metrics.ascentDeliveredMetersPerSecond).toBeNull();
    expect(route.metrics.impulsiveManeuversMetersPerSecond).toBeNull();
    expect(route.metrics.finiteBurnDeliveredMetersPerSecond).toBeNull();
    expect(route.metrics.totalModeledMetersPerSecond).toBeNull();
    expect(route.metrics.deltaVMetersPerSecond).toBeNull();
    expect(route.metrics.ascentPropellantKilograms).toBeNull();
    expect(route.metrics.spacecraftPropellantKilograms).toBeNull();
    expect(route.metrics.propellantKilograms).toBeNull();
    expect(route.planningFailure).toBeNull();
  });

  it("accepts only the three supported rendezvous profile modes", () => {
    expect(isRendezvousProfileMode("fastest")).toBe(true);
    expect(isRendezvousProfileMode("balanced")).toBe(true);
    expect(isRendezvousProfileMode("minimum-fuel")).toBe(true);
    expect(isRendezvousProfileMode("lowest-time-and-fuel")).toBe(false);
  });
});

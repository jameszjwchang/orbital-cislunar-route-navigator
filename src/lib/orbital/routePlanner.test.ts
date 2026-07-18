import { describe, expect, it } from "vitest";
import {
  getDefaultTargetForRouteType,
  getTargetIdFallback,
  getTargetOptionsForRouteType,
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
});

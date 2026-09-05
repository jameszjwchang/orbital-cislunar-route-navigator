import { describe, expect, it } from "vitest";
import { transitionNavigator, type NavigatorState } from "./navigatorState";
import { getDestinationSolver, isVehicleCompatible } from "./navigationCatalog";
import { getRoute } from "./orbital/routePlanner";
import type { TargetId } from "./orbital/types";

describe("journey navigation", () => {
  const initial: NavigatorState = { detailsOpen: false, selected: false };

  it("opens details on selection and preserves the journey when dismissed", () => {
    const selected = transitionNavigator(initial, { type: "select" });
    expect(selected).toEqual({ detailsOpen: true, selected: true });
    const closed = transitionNavigator(selected, { type: "close" });
    expect(closed).toEqual({ detailsOpen: false, selected: true });
    expect(transitionNavigator(closed, { type: "select" })).toEqual(selected);
  });

  it("dismisses stale details when the trip changes or replacement fails", () => {
    expect(transitionNavigator(transitionNavigator(initial, { type: "select" }), { type: "invalidate" })).toEqual(initial);
    expect(transitionNavigator(initial, { type: "close" })).toEqual(initial);
  });
});

describe("destination capabilities", () => {
  it("keeps conceptual Moon exploration distinct from unimplemented orbital and landing routes", () => {
    expect(getDestinationSolver("moon")).toEqual({ routeType: "earth-to-moon", targetId: "moon" });
    for (const id of ["tiangong", "lunar-orbit", "lunar-surface", "unknown"]) {
      expect(() => getDestinationSolver(id)).toThrow();
    }
  });

  it("does not claim that the current vehicles support lunar landing or unknown configurations", () => {
    expect(isVehicleCompatible("iss", "falcon-9-block-5", "generic-transfer")).toBe(true);
    expect(isVehicleCompatible("lunar-surface", "falcon-9-block-5", "generic-transfer")).toBe(false);
    expect(isVehicleCompatible("iss", "unknown", "generic-transfer")).toBe(false);
  });

  it("rejects unsupported requests before falling back to an ISS or conceptual Moon route", async () => {
    await expect(getRoute({ targetId: "tiangong" as TargetId })).rejects.toThrow("not supported");
    await expect(getRoute({ routeType: "earth-to-orbit", targetId: "moon" })).rejects.toThrow("not supported");
  });
});

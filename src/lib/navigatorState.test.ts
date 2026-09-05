import { describe, expect, it } from "vitest";
import { transitionNavigator, type NavigatorState } from "./navigatorState";
import { getDestinationSolver, isVehicleCompatible } from "./navigationCatalog";
import { getRoute } from "./orbital/routePlanner";
import type { TargetId } from "./orbital/types";

describe("journey navigation", () => {
  const initial: NavigatorState = { view: "plan", selected: false };

  it("keeps Routes and Details locked until explicit selection", () => {
    for (const view of ["routes", "details"] as const) {
      expect(transitionNavigator(initial, { type: "navigate", view })).toEqual(initial);
    }
    const selected = transitionNavigator(initial, { type: "select" });
    expect(transitionNavigator(selected, { type: "navigate", view: "routes" })).toEqual({ view: "routes", selected: true });
  });

  it("retains the selected journey when returning to Plan, but locks it after an edit or failed replacement", () => {
    const selected = transitionNavigator(initial, { type: "select" });
    const editing = transitionNavigator(selected, { type: "navigate", view: "plan" });
    expect(editing.selected).toBe(true);
    const invalidated = transitionNavigator(editing, { type: "invalidate" });
    expect(transitionNavigator(invalidated, { type: "navigate", view: "details" })).toEqual(initial);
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

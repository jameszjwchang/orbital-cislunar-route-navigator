export type NavigatorView = "plan" | "routes" | "details";
export interface NavigatorState { view: NavigatorView; selected: boolean }
export type NavigatorEvent = { type: "navigate"; view: NavigatorView } | { type: "select" } | { type: "invalidate" };

export function transitionNavigator(state: NavigatorState, event: NavigatorEvent): NavigatorState {
  if (event.type === "invalidate") return { view: "plan", selected: false };
  if (event.type === "select") return { view: "details", selected: true };
  return event.view === "plan" || state.selected ? { ...state, view: event.view } : state;
}

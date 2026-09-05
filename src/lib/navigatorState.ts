export interface NavigatorState { detailsOpen: boolean; selected: boolean }
export type NavigatorEvent = { type: "close" } | { type: "select" } | { type: "invalidate" };

export function transitionNavigator(state: NavigatorState, event: NavigatorEvent): NavigatorState {
  if (event.type === "invalidate") return { detailsOpen: false, selected: false };
  if (event.type === "select") return { detailsOpen: true, selected: true };
  return { ...state, detailsOpen: false };
}

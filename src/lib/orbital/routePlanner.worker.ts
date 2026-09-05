import { getRoute } from "./routePlanner";
import type { RouteRequest } from "./types";

self.onmessage = async (event: MessageEvent<Partial<RouteRequest>>) => {
  try {
    self.postMessage({ route: await getRoute(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Unable to calculate routes." });
  }
};

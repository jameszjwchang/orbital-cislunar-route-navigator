import type { RouteRequest, RouteResult } from "./types";

// Keep the initial launch-window search off the UI thread so loading can animate.
export function getRouteInWorker(request: Partial<RouteRequest>): Promise<RouteResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./routePlanner.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ route: RouteResult } | { error: string }>) => {
      worker.terminate();
      if ("error" in event.data) reject(new Error(event.data.error));
      else resolve(event.data.route);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("Unable to calculate routes. Please try again."));
    };
    worker.onmessageerror = () => {
      worker.terminate();
      reject(new Error("Unable to read the calculated routes. Please try again."));
    };
    worker.postMessage(request);
  });
}

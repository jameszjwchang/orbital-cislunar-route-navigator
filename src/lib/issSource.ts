import snapshot from "../../public/data/iss-omm.json";
import { getIssOmmEpoch, readIssRecord } from "./orbital/issEphemeris";

const url = "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=JSON";
const bundled = readIssRecord(snapshot);
let best = bundled;
let fallback = false;
let pending: Promise<typeof bundled> | undefined;
let nextCheck = 0;

// Pages refreshes the file in CI. In development share one upstream request
// across the tracker, route workers and local API, independent of browser CORS.
export async function serverIssRecord() {
  if (!import.meta.env.DEV) return bundled;
  if (pending) return pending;
  if (Date.now() < nextCheck) return best;
  pending = refresh().finally(() => { pending = undefined; });
  return pending;
}

async function refresh() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`CelesTrak HTTP ${response.status}`);
    const record = readIssRecord(await response.json());
    fallback = getIssOmmEpoch(record) < getIssOmmEpoch(best);
    if (!fallback) best = record;
    nextCheck = Date.now() + 2 * 60 * 60_000;
  } catch (error) {
    fallback = true;
    console.warn("ISS refresh failed, retaining previous elements.", error);
    nextCheck = Date.now() + 5 * 60_000;
  }
  return best;
}

export function usingFallback() {
  return fallback;
}

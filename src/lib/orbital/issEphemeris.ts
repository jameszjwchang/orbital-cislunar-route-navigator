import {
  eciToGeodetic,
  gstime,
  json2satrec,
  propagate,
  type OMMJsonObject
} from "satellite.js";
import type { StateVector, TargetSnapshot, TrajectoryPoint } from "./types";
import { magnitude } from "./vectors";

const ISS_NORAD_CATALOG_ID = 25_544;
const KILOMETERS_TO_METERS = 1_000;
const DEFAULT_TARGET_SAMPLE_COUNT = 121;

export type IssOmmRecord = OMMJsonObject;

let cached: IssOmmRecord | undefined;
let pending: Promise<IssOmmRecord> | undefined;
let nextCheck = 0;
let fallback = false;

export function isIssFallback() { return fallback; }

export async function loadIssOmm(): Promise<IssOmmRecord> {
  if (pending) return pending;
  if (cached && Date.now() < nextCheck) return cached;
  pending = fetchIssOmm().finally(() => { pending = undefined; });
  return pending;
}

async function fetchIssOmm(): Promise<IssOmmRecord> {
  const baseUrl = import.meta.env.BASE_URL.replace(/\/$/, "");
  try {
    const response = await fetch(`${baseUrl}/api/iss.json`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`ISS data HTTP ${response.status}`);
    const payload = await response.json();
    const record = readIssRecord(payload.record);
    const older = cached && getIssOmmEpoch(record) < getIssOmmEpoch(cached);
    fallback = payload.fallback === true || !!older;
    if (!cached || !older) cached = record;
  } catch (error) {
    fallback = true;
    if (!cached) {
      const local = await fetch(`${baseUrl}/data/iss-omm.json`);
      if (!local.ok) throw error;
      cached = readIssRecord(await local.json());
    }
  }
  nextCheck = Date.now() + 5 * 60_000;
  return cached;
}

export function readIssRecord(payload: unknown): IssOmmRecord {
  const record = Array.isArray(payload) ? payload[0] : payload;
  if (!isIssOmmRecord(record)) throw new Error("Invalid ISS orbital elements.");
  const state = propagateIssState(record, getIssOmmEpoch(record));
  if (!Number.isFinite(magnitude(state.positionMeters))) throw new Error("Invalid ISS state.");
  return record;
}

function isIssOmmRecord(value: unknown): value is IssOmmRecord {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as Partial<IssOmmRecord>;

  return (
    Number(record.NORAD_CAT_ID) === ISS_NORAD_CATALOG_ID &&
    typeof record.EPOCH === "string" &&
    Number.isFinite(Number(record.MEAN_MOTION)) &&
    Number.isFinite(Number(record.ECCENTRICITY)) &&
    Number.isFinite(Number(record.INCLINATION))
  );
}

export function propagateIssState(omm: IssOmmRecord, date: Date): StateVector {
  const result = propagate(json2satrec(omm), date);

  if (!result) {
    throw new Error(`SGP4 could not propagate the ISS state for ${date.toISOString()}.`);
  }

  return {
    timestampIso: date.toISOString(),
    referenceFrame: "TEME",
    positionMeters: {
      x: result.position.x * KILOMETERS_TO_METERS,
      y: result.position.y * KILOMETERS_TO_METERS,
      z: result.position.z * KILOMETERS_TO_METERS
    },
    velocityMetersPerSecond: {
      x: result.velocity.x * KILOMETERS_TO_METERS,
      y: result.velocity.y * KILOMETERS_TO_METERS,
      z: result.velocity.z * KILOMETERS_TO_METERS
    },
    massKilograms: null,
    properAccelerationMetersPerSecondSquared: null
  };
}

export function createIssSnapshot(omm: IssOmmRecord, date: Date): TargetSnapshot {
  const state = propagateIssState(omm, date);
  const epoch = getIssOmmEpoch(omm);
  const geocentricRadiusMeters = magnitude(state.positionMeters);
  const geodetic = eciToGeodetic(
    {
      x: state.positionMeters.x / KILOMETERS_TO_METERS,
      y: state.positionMeters.y / KILOMETERS_TO_METERS,
      z: state.positionMeters.z / KILOMETERS_TO_METERS
    },
    gstime(date)
  );

  return {
    id: "iss",
    name: omm.OBJECT_NAME,
    noradCatalogId: ISS_NORAD_CATALOG_ID,
    state,
    altitudeMeters: geodetic.height * KILOMETERS_TO_METERS,
    geocentricRadiusMeters,
    speedMetersPerSecond: magnitude(state.velocityMetersPerSecond),
    dataSource: "CelesTrak GP OMM propagated with SGP4",
    dataEpochIso: epoch.toISOString(),
    dataAgeSeconds: Math.abs(date.getTime() - epoch.getTime()) / 1_000
  };
}

export function getIssOmmEpoch(omm: IssOmmRecord): Date {
  return parseOmmEpoch(omm.EPOCH);
}

export function sampleIssOrbit(
  omm: IssOmmRecord,
  start: Date,
  durationSeconds: number,
  sampleCount = DEFAULT_TARGET_SAMPLE_COUNT
): TrajectoryPoint[] {
  return Array.from({ length: sampleCount }, (_, index) => {
    const elapsedSeconds = (durationSeconds * index) / (sampleCount - 1);
    const date = new Date(start.getTime() + elapsedSeconds * 1_000);
    const state = propagateIssState(omm, date);

    return {
      ...state,
      label:
        index === 0
          ? "ISS at route epoch"
          : index === sampleCount - 1
            ? "One orbit"
            : "ISS orbit",
      elapsedSeconds
    };
  });
}

function parseOmmEpoch(value: string): Date {
  const epoch = new Date(value.endsWith("Z") ? value : `${value}Z`);

  if (Number.isNaN(epoch.getTime())) {
    throw new Error(`Invalid ISS OMM epoch: ${value}`);
  }

  return epoch;
}

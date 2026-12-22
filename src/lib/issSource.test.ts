import { afterEach, expect, it, vi } from "vitest";
import snapshot from "../../public/data/iss-omm.json";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

it("shares refreshes and keeps the newest ISS elements after a failure or regression", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { serverIssRecord, usingFallback } = await import("./issSource");
  const newer = { ...snapshot[0], EPOCH: "2026-12-19T18:30:02.689344" };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json([newer]))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json(snapshot));
  vi.stubGlobal("fetch", fetch);
  await Promise.all([serverIssRecord(), serverIssRecord()]);
  expect((await serverIssRecord()).EPOCH).toBe(newer.EPOCH);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(usingFallback()).toBe(false);
  vi.advanceTimersByTime(7200000);
  expect((await serverIssRecord()).EPOCH).toBe(newer.EPOCH);
  expect(usingFallback()).toBe(true);
  vi.advanceTimersByTime(300000);
  expect((await serverIssRecord()).EPOCH).toBe(newer.EPOCH);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("falls back to the fixture for an invalid first response", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { serverIssRecord, usingFallback } = await import("./issSource");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json([{ ...snapshot[0], NORAD_CAT_ID: 1 }])));
  expect(await serverIssRecord()).toEqual(snapshot[0]);
  expect(usingFallback()).toBe(true);
});

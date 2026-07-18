import { describe, expect, it } from "vitest";
import {
  formatDateTimeUtc,
  parseUtcDateTimeInput,
  toUtcDateTimeInputValue
} from "./dateTime";

describe("UTC date and time display", () => {
  it("formats timestamps in a friendly, consistent style", () => {
    expect(formatDateTimeUtc("2026-07-13T02:54:40.039Z")).toBe(
      "Jul 13, 2026 at 2:54 AM"
    );
  });

  it("always displays the UTC date and time", () => {
    expect(formatDateTimeUtc("2026-07-13T23:30:00-07:00")).toBe(
      "Jul 14, 2026 at 6:30 AM"
    );
  });

  it("reports invalid timestamps without exposing raw input", () => {
    expect(formatDateTimeUtc("not-a-date")).toBe("Unavailable");
  });

  it("reads and writes timezone-less controls as UTC", () => {
    expect(parseUtcDateTimeInput("2026-07-13T02:54:40")).toBe(
      "2026-07-13T02:54:40.000Z"
    );
    expect(toUtcDateTimeInputValue(new Date("2026-07-13T02:54:40.039Z"))).toBe(
      "2026-07-13T02:54:40"
    );
  });
});

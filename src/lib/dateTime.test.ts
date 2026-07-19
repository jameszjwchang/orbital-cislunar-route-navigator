import { describe, expect, it } from "vitest";
import { formatDateTimeUtc, parseUtcDateTimeInput } from "./dateTime";

describe("UTC date and time display", () => {
  it("formats timestamps with seconds in the requested UTC style", () => {
    expect(formatDateTimeUtc("2026-07-13T02:54:40.039Z")).toBe(
      "2026-07-13 02:54:40 UTC"
    );
  });

  it("always displays the UTC date and time", () => {
    expect(formatDateTimeUtc("2026-07-13T23:30:00-07:00")).toBe(
      "2026-07-14 06:30:00 UTC"
    );
  });

  it("reports invalid timestamps without exposing raw input", () => {
    expect(formatDateTimeUtc("not-a-date")).toBe("Unavailable");
  });

  it("parses the displayed format as UTC", () => {
    expect(parseUtcDateTimeInput("2026-07-13 02:54:40 UTC")).toBe(
      "2026-07-13T02:54:40.000Z"
    );
  });

  it("rejects other formats and invalid calendar times", () => {
    expect(parseUtcDateTimeInput("2026-07-13T02:54:40Z")).toBeNull();
    expect(parseUtcDateTimeInput("2026-02-30 02:54:40 UTC")).toBeNull();
  });
});

const UTC_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric"
});

const UTC_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hour: "numeric",
  minute: "2-digit",
  hour12: true
});

export function formatDateTimeUtc(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;

  if (Number.isNaN(date.getTime())) {
    return "Unavailable";
  }

  return `${UTC_DATE_FORMATTER.format(date)} at ${UTC_TIME_FORMATTER.format(date)}`;
}

export function parseUtcDateTimeInput(value: string): string | null {
  const date = new Date(`${value}Z`);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function toUtcDateTimeInputValue(date: Date): string {
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 19);
}

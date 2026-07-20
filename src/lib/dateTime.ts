const UTC_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/;

export function formatDateTimeUtc(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;

  if (Number.isNaN(date.getTime())) {
    return "Unavailable";
  }

  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

export function formatDataAge(ageSeconds: number): string {
  if (!Number.isFinite(ageSeconds)) {
    return "Unavailable";
  }

  const normalizedSeconds = Math.max(ageSeconds, 0);
  if (normalizedSeconds < 60) {
    return `${Math.round(normalizedSeconds)} s`;
  }
  if (normalizedSeconds < 3_600) {
    return `${Math.round(normalizedSeconds / 60)} min`;
  }
  if (normalizedSeconds < 86_400) {
    return `${(normalizedSeconds / 3_600).toFixed(1)} h`;
  }

  return `${(normalizedSeconds / 86_400).toFixed(1)} d`;
}

export function parseUtcDateTimeInput(value: string): string | null {
  const match = UTC_DATE_TIME_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);

  return Number.isNaN(date.getTime()) || formatDateTimeUtc(date) !== value
    ? null
    : date.toISOString();
}

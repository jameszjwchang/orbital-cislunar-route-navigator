const UTC_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/;

export function formatDateTimeUtc(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;

  if (Number.isNaN(date.getTime())) {
    return "Unavailable";
  }

  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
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

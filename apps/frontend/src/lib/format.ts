/** 202612 -> "December" */
export const seasonName = (id: number): string =>
  new Date(Date.UTC(Math.floor(id / 100), (id % 100) - 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' });

/** 200_000 -> "2 days", 90_000 -> "25 hours", 20 -> "1 minute" */
export function formatTimeLeft(seconds: number): string {
  const count = (size: number, unit: string) =>
    Math.max(1, Math.floor(seconds / size)).toLocaleString('en', { style: 'unit', unit, unitDisplay: 'long' });
  if (seconds >= 2 * 86_400) return count(86_400, 'day');
  return seconds >= 2 * 3600 ? count(3600, 'hour') : count(60, 'minute');
}

/** 75 -> "01:15" */
export function formatTime(seconds: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(seconds / 60))}:${pad(Math.floor(seconds % 60))}`;
}

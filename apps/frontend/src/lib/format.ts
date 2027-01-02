/** The season at this moment. A season is a month in UTC, and the server counts it the same way. */
export function seasonNow(now: number): { id: number; secondsLeft: number } {
  const date = new Date(now);
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth()];
  return { id: year * 100 + month + 1, secondsLeft: Math.floor((Date.UTC(year, month + 1) - now) / 1000) };
}

/** "31 December" */
export const formatDay = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long' });

/** "31 December 2026" */
export const formatDate = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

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

/** The server names a new pilot guest_1f0a22bc, and once used 13 digits. Shown as "Guest 22bc". A name that somebody chose stays as it is. */
export const pilotName = (username: string): string =>
  /^guest_([0-9a-f]{8}|\d{13})$/.test(username) ? `Guest ${username.slice(-4)}` : username;

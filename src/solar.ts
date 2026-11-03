import type { SolarPosition, Vec3 } from './types';

export const RAD = Math.PI / 180;
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
export const wrap = (degrees: number) => ((degrees % 360) + 360) % 360;
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// NOAA's Julian-century solar equations; altitude is geometric (no refraction).
export function solarPosition(timestamp: number, latitude: number, longitude: number): SolarPosition {
  const jd = timestamp / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l = wrap(280.46646 + t * (36000.76983 + t * 0.0003032));
  const m = wrap(357.52911 + t * (35999.05029 - 0.0001537 * t));
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m * RAD) * (0.019993 - 0.000101 * t)
    + Math.sin(3 * m * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = (l + c - 0.00569 - 0.00478 * Math.sin(omega * RAD)) * RAD;
  const obliquity = (23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
    + 0.00256 * Math.cos(omega * RAD)) * RAD;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(lambda));
  const y = Math.tan(obliquity / 2) ** 2;
  const equation = 4 / RAD * (y * Math.sin(2 * l * RAD) - 2 * e * Math.sin(m * RAD)
    + 4 * e * y * Math.sin(m * RAD) * Math.cos(2 * l * RAD)
    - 0.5 * y * y * Math.sin(4 * l * RAD) - 1.25 * e * e * Math.sin(2 * m * RAD));
  const utc = new Date(timestamp);
  const minutes = utc.getUTCHours() * 60 + utc.getUTCMinutes() + utc.getUTCSeconds() / 60;
  const hourAngle = (wrap((minutes + equation + 4 * longitude) / 4) - 180) * RAD;
  const lat = latitude * RAD;
  const altitude = Math.asin(clamp(Math.sin(lat) * Math.sin(declination)
    + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle), -1, 1));
  const azimuth = wrap(Math.atan2(Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(lat) - Math.tan(declination) * Math.cos(lat)) / RAD + 180);
  return { altitude: altitude / RAD, azimuth };
}

export function sunDirection(sun: SolarPosition, orientation: number): Vec3 {
  const delta = (sun.azimuth - orientation) * RAD;
  const altitude = sun.altitude * RAD;
  return [Math.sin(delta) * Math.cos(altitude), Math.sin(altitude), -Math.cos(delta) * Math.cos(altitude)];
}

export function dayOfYear(date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.UTC(Number(date.slice(0, 4)), 0, 1)) / 86400000) + 1;
}

export function dateFromDay(year: number, day: number): string {
  return new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10);
}

function localParts(timestamp: number, timezone: string): number[] {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(timestamp);
  return ['year', 'month', 'day', 'hour', 'minute'].map(key => Number(parts.find(p => p.type === key)?.value));
}

export function localTimestamp(date: string, hour: number, timezone: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const minutes = Math.round(hour * 60);
  const target = Date.UTC(year, month - 1, day, 0, minutes);
  const offsets = new Set<number>();
  for (const shift of [-36, 0, 36]) {
    const probe = target + shift * 3600000;
    const [y, m, d, h, min] = localParts(probe, timezone);
    offsets.add(Date.UTC(y, m - 1, d, h, min) - probe);
  }
  const matches = [...offsets].map(offset => target - offset).filter(candidate => {
    const [y, m, d, h, min] = localParts(candidate, timezone);
    return Date.UTC(y, m - 1, d, h, min) === target;
  }).sort((a, b) => a - b);
  if (!matches.length) throw new Error('This local time does not exist because the clocks change. Choose another time.');
  // During the autumn clock change, use the first occurrence of a repeated hour.
  return matches[0];
}

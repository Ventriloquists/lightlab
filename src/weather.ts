import type { Settings, WeatherSample } from './types';

const VARIABLES = ['direct_normal_irradiance_instant', 'diffuse_radiation_instant', 'shortwave_radiation_instant', 'dew_point_2m', 'cloud_cover'] as const;

export interface WeatherData {
  times: number[];
  samples: WeatherSample[];
  latitude: number;
  longitude: number;
  bundled: boolean;
}

export function parseWeather(value: unknown, bundled = false): WeatherData {
  if (typeof value !== 'object' || value === null || !('hourly' in value)
    || !('latitude' in value) || !('longitude' in value)) throw new Error('The weather service returned an invalid response.');
  const hourly = value.hourly;
  if (typeof hourly !== 'object' || hourly === null || !('time' in hourly) || !Array.isArray(hourly.time)
    || hourly.time.length < 2) throw new Error('No hourly weather data was returned for this date.');
  const times = hourly.time;
  if (!times.every((t, i) => typeof t === 'number' && Number.isFinite(t) && (i === 0 || t > times[i - 1]))) {
    throw new Error('Weather timestamps are invalid or out of order.');
  }
  const columns = VARIABLES.map(key => {
    if (!(key in hourly)) throw new Error(`Missing weather variable: ${key}.`);
    const column: unknown = Reflect.get(hourly, key);
    if (!Array.isArray(column) || column.length !== times.length
      || !column.every(n => typeof n === 'number' && Number.isFinite(n))) {
      throw new Error(`Incomplete weather data for ${key}. Try another date.`);
    }
    return column as number[];
  });
  if (typeof value.latitude !== 'number' || typeof value.longitude !== 'number') throw new Error('Invalid weather grid coordinates.');
  const samples = times.map((_, i) => {
    const [dni, dhi, ghi, dewPoint, cloud] = columns.map(column => column[i]);
    if (Math.min(dni, dhi, ghi, cloud) < 0 || cloud > 100) throw new Error('Weather values are outside their physical range.');
    return { dni, dhi, ghi, dewPoint, cloud };
  });
  return { times: times.map(t => t * 1000), samples, latitude: value.latitude, longitude: value.longitude, bundled };
}

export function interpolateWeather(data: WeatherData, timestamp: number): WeatherSample {
  if (timestamp < data.times[0] || timestamp > data.times.at(-1)!) throw new Error('The selected time is outside the loaded weather period.');
  let right = data.times.findIndex(t => t >= timestamp);
  right = Math.max(1, right);
  const left = right - 1;
  if (data.times[right] - data.times[left] > 3600000) throw new Error('Hourly weather data contains a gap.');
  const weight = (timestamp - data.times[left]) / (data.times[right] - data.times[left]);
  const a = data.samples[left];
  const b = data.samples[right];
  return {
    dni: a.dni + weight * (b.dni - a.dni),
    dhi: a.dhi + weight * (b.dhi - a.dhi),
    ghi: a.ghi + weight * (b.ghi - a.ghi),
    dewPoint: a.dewPoint + weight * (b.dewPoint - a.dewPoint),
    cloud: a.cloud + weight * (b.cloud - a.cloud),
  };
}

const cache = new Map<string, WeatherData>();

export async function loadWeather(settings: Settings, signal: AbortSignal): Promise<WeatherData> {
  const key = `${settings.latitude},${settings.longitude},${settings.date}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const bundled = settings.latitude === 51.9225 && settings.longitude === 4.47917 && settings.date === '2025-06-21';
  const midnight = Date.parse(`${settings.date}T00:00:00Z`);
  const params = new URLSearchParams({
    latitude: String(settings.latitude), longitude: String(settings.longitude),
    start_date: new Date(midnight - 86400000).toISOString().slice(0, 10),
    end_date: new Date(midnight + 86400000).toISOString().slice(0, 10),
    hourly: VARIABLES.join(','), models: 'era5', timezone: 'GMT', timeformat: 'unixtime',
  });
  const url = bundled ? `${import.meta.env.BASE_URL}data/rotterdam-2025-06-21.json`
    : `https://archive-api.open-meteo.com/v1/archive?${params}`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Weather request failed (${response.status}). Check your connection or try again.`);
  const data = parseWeather(await response.json(), bundled);
  cache.set(key, data);
  if (cache.size > 24) cache.delete(cache.keys().next().value!);
  return data;
}

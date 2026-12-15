import { describe, expect, it } from 'vitest';
import { buildGeometry, diffuseIlluminance, directIlluminance, isGlazing, measure, simulate, solveRadiosity } from './physics';
import { createSky, glassTransmission, skyLuminance } from './sky';
import { dateFromDay, dayOfYear, localTimestamp, solarPosition, sunDirection } from './solar';
import { interpolateWeather, parseWeather } from './weather';
import { BOX_COUNT, displayIlluminance, furnitureLayout, insideFurniture, segmentBlocked } from './furniture';
import sampleData from '../public/data/rotterdam-2025-06-21.json';
import type { Settings, Sky, Vec3 } from './types';

const settings: Settings = {
  latitude: 51.9225, longitude: 4.47917, timezone: 'Europe/Amsterdam',
  date: '2025-06-21', hour: 14, orientation: 180, leftWindow: false, rightWindow: false, backWindow: false, size: 6, height: 3,
  transmittance: 0.65, wallReflectance: 0.7, floorReflectance: 0.25,
  ceilingReflectance: 0.8, groundReflectance: 0.2, obstruction: 0,
  monitorNits: 0, tvNits: 0,
};
const weather = { dni: 800, dhi: 100, ghi: 793, dewPoint: 10, cloud: 5 };
const uniformSky: Sky = {
  sun: [0, 1, 0], altitude: 90, coefficients: [0, -1, 0, -1, 0],
  normalization: 1000, diffuseHorizontal: Math.PI * 1000, directNormal: 0, groundLuminance: 0,
};

describe('solar geometry and civil time', () => {
  it('agrees with the NREL SPA published example to within 0.05 degrees', () => {
    const sun = solarPosition(Date.parse('2003-10-17T19:30:30Z'), 39.742476, -105.1786);
    expect(Math.abs(sun.azimuth - 194.34024)).toBeLessThan(0.05);
    // SPA geometric elevation, before atmospheric refraction.
    expect(Math.abs(sun.altitude - 39.87205)).toBeLessThan(0.05);
  });
  it('places the June sun higher in Rotterdam than the December sun', () => {
    const summer = solarPosition(Date.parse('2025-06-21T12:00Z'), 51.9225, 4.47917);
    const winter = solarPosition(Date.parse('2025-12-21T12:00Z'), 51.9225, 4.47917);
    expect(summer.altitude).toBeGreaterThan(60);
    expect(winter.altitude).toBeLessThan(16);
  });
  it('uses the correct summer and winter offsets rather than the API current offset', () => {
    expect(localTimestamp('2025-06-21', 14, 'Europe/Amsterdam')).toBe(Date.parse('2025-06-21T12:00Z'));
    expect(localTimestamp('2025-12-21', 14, 'Europe/Amsterdam')).toBe(Date.parse('2025-12-21T13:00Z'));
    expect(localTimestamp('2025-06-21', 12, 'America/New_York')).toBe(Date.parse('2025-06-21T16:00Z'));
    expect(localTimestamp('2025-06-21', 0, 'Pacific/Kiritimati')).toBe(Date.parse('2025-06-20T10:00Z'));
  });
  it('rejects nonexistent DST times and explicitly selects the first repeated time', () => {
    expect(() => localTimestamp('2025-03-30', 2.5, 'Europe/Amsterdam')).toThrow('does not exist');
    expect(localTimestamp('2025-10-26', 2.5, 'Europe/Amsterdam')).toBe(Date.parse('2025-10-26T00:30Z'));
  });
  it('handles leap days and one-based day-of-year sliders', () => {
    expect(dayOfYear('2024-12-31')).toBe(366);
    expect(dateFromDay(2024, 60)).toBe('2024-02-29');
    expect(dateFromDay(2025, 172)).toBe('2025-06-21');
  });
  it.each([
    [0, 1, 0], [45, Math.SQRT1_2, -Math.SQRT1_2], [90, 0, -1],
    [180, -1, 0], [270, 0, 1], [360, 1, 0],
  ])('places an eastern sun correctly in the room at window bearing %i°', (bearing, right, depth) => {
    const [x, y, z] = sunDirection({ altitude: 0, azimuth: 90 }, bearing);
    expect(x).toBeCloseTo(right);
    expect(y).toBeCloseTo(0);
    expect(z).toBeCloseTo(depth);
  });
});

describe('photometry and sky', () => {
  it('uses separate weather-dependent direct and diffuse luminous efficacy', () => {
    const sky = createSky(weather, { altitude: 60, azimuth: 180 }, 180, 172, 0.2);
    expect(sky.directNormal).toBeGreaterThan(82500);
    expect(sky.directNormal).toBeLessThan(82700);
    expect(sky.diffuseHorizontal).toBeGreaterThan(13200);
    expect(sky.diffuseHorizontal).toBeLessThan(13400);
    expect(sky.directNormal / weather.dni).not.toBeCloseTo(sky.diffuseHorizontal / weather.dhi);
  });
  it('normalizes the Perez sky to diffuse horizontal lux within 0.5%', () => {
    const sky = createSky(weather, { altitude: 60, azimuth: 180 }, 180, 172, 0.2);
    let total = 0;
    for (let j = 0; j < 80; j++) {
      const y = (j + 0.5) / 80;
      const r = Math.sqrt(1 - y * y);
      for (let i = 0; i < 160; i++) {
        const phi = 2 * Math.PI * (i + 0.5) / 160;
        total += skyLuminance([r * Math.cos(phi), y, r * Math.sin(phi)], sky, 0) * y;
      }
    }
    total *= 2 * Math.PI / (80 * 160);
    expect(Math.abs(total / sky.diffuseHorizontal - 1)).toBeLessThan(0.005);
  });
  it('is finite under overcast, near-horizon, direct-only and zero weather', () => {
    for (const altitude of [0.01, 1, 30, 89.9]) {
      for (const sample of [weather, { ...weather, dni: 0 }, { ...weather, dhi: 0 }, { ...weather, dni: 0, dhi: 0 }]) {
        const sky = createSky(sample, { altitude, azimuth: 120 }, 70, 1, 0.2);
        for (const value of [...sky.coefficients, sky.normalization, sky.directNormal, sky.diffuseHorizontal]) {
          expect(Number.isFinite(value)).toBe(true);
        }
        expect(skyLuminance([0, 1, 0], sky, 0)).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('has zero daylight below the horizon and correct normal-incidence transmission', () => {
    expect(createSky(weather, { altitude: -1, azimuth: 180 }, 180, 172, 0.2).directNormal).toBe(0);
    expect(glassTransmission(1, 0.65)).toBeCloseTo(0.65);
    expect(glassTransmission(0, 0.65)).toBe(0);
    expect(glassTransmission(0.2, 0.65)).toBeLessThan(glassTransmission(0.8, 0.65));
  });
});

describe('room transport and energy', () => {
  const geometry = buildGeometry(6, 3, 10, false);

  it('conserves diffuse energy and area reciprocity in the form factors', () => {
    const count = geometry.patches.length;
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let j = 0; j < count; j++) {
        const forward = geometry.factors[i * count + j];
        const backward = geometry.factors[j * count + i];
        sum += forward;
        expect(Math.abs(geometry.patches[i].area * forward - geometry.patches[j].area * backward)).toBeLessThan(1e-7);
      }
      expect(sum).toBeLessThanOrEqual(1.000001);
    }
  });
  it('occludes direct sun with walls and the physical window frame', () => {
    const sky: Sky = { ...uniformSky, sun: sunDirection({ altitude: 30, azimuth: 180 }, 180), altitude: 30, directNormal: 50000 };
    const direct = directIlluminance([0, 0.8, 0], [0, 1, 0], sky, settings);
    expect(direct).toBeCloseTo(50000 * 0.5 * glassTransmission(Math.sqrt(3) / 2, 0.65), 6);
    expect(directIlluminance([0, 0.8, 0], [0, 1, 0], { ...sky, sun: [0, 0.5, Math.sqrt(3) / 2] }, settings)).toBe(0);
    expect(directIlluminance([0, 0.8, 0], [0, 1, 0], sky, { ...settings, obstruction: 40 })).toBe(0);
    expect(isGlazing(1, 1, 6, 3)).toBe(false);
    expect(isGlazing(0, 1, 6, 3)).toBe(true);
    expect(isGlazing(0, 0.01, 6, 3)).toBe(false);
  });
  it('admits sun and sky through enabled side and back windows only', () => {
    const sky: Sky = { ...uniformSky, sun: [-Math.sqrt(3) / 2, 0.5, 0], altitude: 30, directNormal: 50000 };
    expect(directIlluminance([0, 0.8, 0], [0, 1, 0], sky, settings)).toBe(0);
    expect(directIlluminance([0, 0.8, 0], [0, 1, 0], sky, { ...settings, rightWindow: true })).toBe(0);
    expect(directIlluminance([0, 0.8, 0], [0, 1, 0], sky, { ...settings, leftWindow: true }))
      .toBeCloseTo(50000 * 0.5 * glassTransmission(Math.sqrt(3) / 2, 0.65), 6);
    const point: Vec3 = [0, 0.8, 0];
    const front = diffuseIlluminance(point, [0, 1, 0], uniformSky, settings, geometry);
    const all = diffuseIlluminance(point, [0, 1, 0], uniformSky,
      { ...settings, leftWindow: true, rightWindow: true, backWindow: true }, geometry);
    expect(all).toBeCloseTo(front * 4, 6);
    const black = { ...settings, wallReflectance: 0.7, floorReflectance: 0, ceilingReflectance: 0 };
    const external = new Float64Array(geometry.patches.length).fill(1);
    const closed = solveRadiosity(external, geometry, black);
    const open = solveRadiosity(external, geometry, { ...black, backWindow: true });
    const backPatch = geometry.patches.findIndex(patch => patch.face === 4 && patch.u === 5 && patch.v === 5);
    expect(open[backPatch]).toBe(0);
    expect(closed[backPatch]).toBeGreaterThan(0);
  });
  it('agrees with an independent angular integral of an isotropic sky within 2%', () => {
    const point: Vec3 = [0, 0.8, 0];
    const apertureResult = diffuseIlluminance(point, [0, 1, 0], uniformSky, settings, geometry);
    let angular = 0;
    const rings = 500;
    const segments = 1000;
    for (let j = 0; j < rings; j++) {
      const y = (j + 0.5) / rings;
      const radius = Math.sqrt(1 - y * y);
      for (let i = 0; i < segments; i++) {
        const phi = (i + 0.5) / segments * Math.PI * 2;
        const z = radius * Math.sin(phi);
        if (z >= 0) continue;
        const t = -3 / z;
        if (isGlazing(radius * Math.cos(phi) * t, 0.8 + y * t, 6, 3)) {
          angular += 1000 * y * glassTransmission(-z, 0.65);
        }
      }
    }
    angular *= 2 * Math.PI / (rings * segments);
    expect(Math.abs(apertureResult / angular - 1)).toBeLessThan(0.02);
  });
  it('does not reflect light from black surfaces', () => {
    const external = Float64Array.from(geometry.patches, () => 1000);
    const black = { ...settings, floorReflectance: 0, wallReflectance: 0, ceilingReflectance: 0 };
    const radiosity = solveRadiosity(external, geometry, black);
    expect(radiosity.every(value => value === 0)).toBe(true);
    expect(measure([0, 0.8, 0], uniformSky, black, geometry, radiosity).reflected).toBe(0);
    expect(solveRadiosity(external, geometry, settings).every(value => value > 0)).toBe(true);
  });
  it('produces zero indoor lux when glass transmission is zero', () => {
    const result = simulate({ ...settings, transmittance: 0 }, weather, localTimestamp(settings.date, 14, settings.timezone));
    expect(result.center.total).toBe(0);
    expect(result.average).toBe(0);
    expect(result.comparisons.every(item => item.lux === 0)).toBe(true);
  });
  it('returns a consistent, positive real-weather comparison and a dark night', () => {
    const timestamp = localTimestamp(settings.date, 14, settings.timezone);
    const sample = interpolateWeather(parseWeather(sampleData), timestamp);
    const result = simulate(settings, sample, timestamp);
    expect(result.center.total).toBeGreaterThan(100);
    expect(result.center.total).toBeLessThan(100000);
    expect(result.comparisons.find(item => item.orientation === 180)?.lux).toBe(result.center.total);
    expect(result.comparisons.find(item => item.orientation === 180)!.lux)
      .toBeGreaterThan(result.comparisons.find(item => item.orientation === 0)!.lux);
    expect(result.center.total).toBeCloseTo(result.center.direct + result.center.diffuse + result.center.reflected);
    expect(result.surfaceCount).toBe(5 + BOX_COUNT * 6);
    expect(result.atlas.length).toBe(10 * 10 * result.surfaceCount * 4);
    expect(result.minimum).toBeLessThanOrEqual(result.average);
    expect(result.maximum).toBeGreaterThanOrEqual(result.average);
    expect(result.sunlit).toBeGreaterThanOrEqual(0);
    expect(result.sunlit).toBeLessThanOrEqual(1);
    const night = simulate(settings, sample, localTimestamp(settings.date, 0, settings.timezone));
    expect(night.center.total).toBe(0);
    expect(night.average).toBe(0);
  });
});

describe('desk, displays and area-light photometry', () => {
  const layout = furnitureLayout(6);

  it('keeps furniture inside every permitted room and the camera outside it', () => {
    for (const size of [3, 6, 12]) {
      const { boxes, displays } = furnitureLayout(size);
      expect(boxes).toHaveLength(BOX_COUNT);
      for (const box of boxes) {
        expect(box.min[0]).toBeGreaterThan(-size / 2);
        expect(box.max[0]).toBeLessThan(size / 2);
        expect(box.min[2]).toBeGreaterThan(-size / 2);
        expect(box.max[2]).toBeLessThan(size / 2);
        expect(box.max[1]).toBeLessThan(2.4);
      }
      for (const height of [2.4, 3, 5]) expect(insideFurniture([0, height / 2, 0], boxes)).toBe(false);
      expect(displays[0].normal).toEqual([0, 0, 1]);
      expect(displays[1].normal).toEqual([0, 0, -1]);
      expect(Math.hypot(displays[0].width, displays[0].height) / 0.0254).toBeCloseTo(27.1, 0);
      expect(Math.hypot(displays[1].width, displays[1].height) / 0.0254).toBeCloseTo(65.0, 0);
    }
  });

  it('matches the analytic irradiance of a centered rectangular area source within 0.2%', () => {
    for (const display of layout.displays) {
      const distance = 2;
      const point: Vec3 = [display.center[0], display.center[1], display.center[2] + display.normal[2] * distance];
      const normal: Vec3 = [0, 0, -display.normal[2]];
      const a = display.width / 2;
      const b = display.height / 2;
      const x = Math.sqrt(a * a + distance * distance);
      const y = Math.sqrt(b * b + distance * distance);
      const expected = 2000 * (a / x * Math.atan(b / x) + b / y * Math.atan(a / y));
      const actual = displayIlluminance(point, normal, display, [], 1000);
      expect(Math.abs(actual / expected - 1)).toBeLessThan(0.002);
      expect(displayIlluminance(point, normal, display, [], 100)).toBeCloseTo(actual / 10, 8);
      expect(displayIlluminance(point, [0, 0, display.normal[2]], display, [], 1000)).toBe(0);
      expect(displayIlluminance(point, normal, display, [], 0)).toBe(0);
    }
  });

  it('blocks daylight and display light behind furniture, without self-shadowing endpoints', () => {
    const deskPoint: Vec3 = [0.4, 0.75, -2.25];
    expect(segmentBlocked(deskPoint, [0.4, 2, -2.25], layout.boxes)).toBe(false);
    expect(segmentBlocked([0.4, 0.5, -2.25], [0.4, 2, -2.25], layout.boxes)).toBe(true);
    expect(displayIlluminance([0, 0.4, -2.1], [0, 1, 0], layout.displays[0], layout.boxes, 1000)).toBe(0);
    expect(displayIlluminance([0, 1.13, -2.8], [0, 0, 1], layout.displays[0], layout.boxes, 1000)).toBe(0);
    const sky = { ...uniformSky, sun: sunDirection({ altitude: 60, azimuth: 180 }, 180), altitude: 60, directNormal: 50000 };
    expect(directIlluminance([0.4, 0.4, -2.25], [0, 1, 0], sky, settings)).toBeGreaterThan(0);
    expect(directIlluminance([0.4, 0.4, -2.25], [0, 1, 0], sky, settings, layout.boxes)).toBe(0);
    const geometry = buildGeometry(6, 3, 5);
    const shaded = diffuseIlluminance([0.4, 0.4, -2.25], [0, 1, 0], uniformSky, settings, geometry);
    const unobstructed = diffuseIlluminance([0.4, 0.4, -2.25], [0, 1, 0], uniformSky, settings, { ...geometry, boxes: [] });
    expect(shaded).toBeLessThan(unobstructed);
  });

  it('preserves energy bounds and reciprocity with occluding furniture surfaces', () => {
    const geometry = buildGeometry(3, 2.4, 5);
    const count = geometry.patches.length;
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let j = 0; j < count; j++) {
        const forward = geometry.factors[i * count + j];
        sum += forward;
        const reverse = geometry.factors[j * count + i];
        expect(Math.abs(forward * geometry.patches[i].area - reverse * geometry.patches[j].area)).toBeLessThan(1e-7);
      }
      expect(sum).toBeLessThanOrEqual(1.000001);
    }
  });

  it('adds independent, linear screen light at night, including reflected contributions', () => {
    const timestamp = localTimestamp(settings.date, 0, settings.timezone);
    const monitor = simulate({ ...settings, monitorNits: 100 }, weather, timestamp);
    const brighter = simulate({ ...settings, monitorNits: 1000 }, weather, timestamp);
    const tv = simulate({ ...settings, tvNits: 1000 }, weather, timestamp);
    const both = simulate({ ...settings, monitorNits: 1000, tvNits: 1000 }, weather, timestamp);
    expect(monitor.center.total).toBeGreaterThan(0);
    expect(monitor.screenLux.tv).toBe(0);
    expect(tv.screenLux.monitor).toBe(0);
    expect(brighter.center.total).toBeCloseTo(monitor.center.total * 10, 7);
    expect(both.center.total).toBeCloseTo(brighter.center.total + tv.center.total, 7);
    expect(both.center.screens).toBe(both.center.total);
    expect(both.center.direct + both.center.diffuse + both.center.reflected).toBe(0);
    expect(both.sunlit).toBe(0);
    expect(both.comparisons.every(item => Math.abs(item.lux - both.center.total) < 1e-6)).toBe(true);
    expect(tv.screenLux.tv).toBeGreaterThan(displayIlluminance([0, 0.8, 0], [0, 1, 0], layout.displays[1], layout.boxes, 1000));
    expect(both.atlas.every(Number.isFinite)).toBe(true);
    expect(both.average).toBeGreaterThan(0);
    expect(both.sampleCount).toBeGreaterThan(200);
  });

  it('does not attenuate indoor screen light with glazing or change daylight when nits change', () => {
    const stamp = localTimestamp(settings.date, 14, settings.timezone);
    const off = simulate(settings, weather, stamp);
    const on = simulate({ ...settings, monitorNits: 1000, tvNits: 1000 }, weather, stamp);
    const opaque = simulate({ ...settings, monitorNits: 1000, tvNits: 1000, transmittance: 0 }, weather, stamp);
    expect(on.center.direct).toBe(off.center.direct);
    expect(on.center.diffuse).toBe(off.center.diffuse);
    expect(on.center.reflected).toBe(off.center.reflected);
    expect(on.center.total - off.center.total).toBeCloseTo(on.center.screens, 6);
    expect(opaque.center.total).toBeCloseTo(on.center.screens, 6);
    expect(() => simulate({ ...settings, tvNits: -1 }, weather, stamp)).toThrow('between 0 and 1,000');
  });
});

describe('real weather input', () => {
  it('loads the bundled real ERA5 response and interpolates UTC hourly samples', () => {
    const data = parseWeather(sampleData, true);
    expect(data.times).toHaveLength(72);
    expect(data.bundled).toBe(true);
    const index = 36;
    const midpoint = interpolateWeather(data, (data.times[index] + data.times[index + 1]) / 2);
    expect(midpoint.dni).toBeCloseTo((data.samples[index].dni + data.samples[index + 1].dni) / 2);
    expect(interpolateWeather(data, data.times[0])).toEqual(data.samples[0]);
    expect(interpolateWeather(data, data.times.at(-1)!)).toEqual(data.samples.at(-1));
  });
  it('rejects missing data instead of treating missing irradiance as a dark sky', () => {
    const invalid = structuredClone(sampleData);
    Reflect.set(invalid.hourly.diffuse_radiation_instant, 2, null);
    expect(() => parseWeather(invalid)).toThrow('Incomplete weather data');
    expect(() => parseWeather({})).toThrow('invalid response');
    const data = parseWeather(sampleData);
    expect(() => interpolateWeather(data, data.times[0] - 1000)).toThrow('outside');
    data.times[1] += 1000;
    expect(() => interpolateWeather(data, data.times[0] + 1000)).toThrow('gap');
  });
});

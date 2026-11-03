import { clamp, dot, RAD, sunDirection } from './solar';
import type { Sky, SolarPosition, Vec3, WeatherSample } from './types';

// Published Perez (1990, 1993) empirical coefficients. See README for sources.
const DIFFUSE = [
  [97.24, -0.46, 12, -8.91], [107.22, 1.15, 0.59, -3.95],
  [104.97, 2.96, -5.53, -8.77], [102.39, 5.59, -13.95, -13.90],
  [100.71, 5.94, -22.75, -23.74], [106.42, 3.83, -36.15, -28.83],
  [141.88, 1.90, -53.24, -14.03], [152.23, 0.35, -45.27, -7.98],
];
const DIRECT = [
  [57.20, -4.55, -2.98, 117.12], [98.99, -3.46, -1.21, 12.38],
  [109.83, -4.90, -1.71, -8.81], [110.34, -5.84, -1.99, -4.56],
  [106.36, -3.97, -1.75, -6.16], [107.19, -1.25, -1.51, -26.73],
  [105.75, 0.77, -1.26, -34.44], [101.18, 1.58, -1.10, -8.29],
];
const PEREZ = [
  [1.3525,-0.2576,-0.2690,-1.4366,-0.7670,0.0007,1.2734,-0.1233,2.8000,0.6004,1.2375,1.000,1.8734,0.6297,0.9738,0.2809,0.0356,-0.1246,-0.5718,0.9938],
  [-1.2219,-0.7730,1.4148,1.1016,-0.2054,0.0367,-3.9128,0.9156,6.9750,0.1774,6.4477,-0.1239,-1.5798,-0.5081,-1.7812,0.1080,0.2624,0.0672,-0.2190,-0.4285],
  [-1.1000,-0.2515,0.8952,0.0156,0.2782,-0.1812,-4.5000,1.1766,24.7219,-13.0812,-37.7000,34.8438,-5.0000,1.5218,3.9229,-2.6204,-0.0156,0.1597,0.4199,-0.5562],
  [-0.5484,-0.6654,-0.2672,0.7117,0.7234,-0.6219,-5.6812,2.6297,33.3389,-18.3000,-62.2500,52.0781,-3.5000,0.0016,1.1477,0.1062,0.4659,-0.3296,-0.0876,-0.0329],
  [-0.6000,-0.3566,-2.5000,2.3250,0.2937,0.0496,-5.6812,1.8415,21.0000,-4.7656,-21.5906,7.2492,-3.5000,-0.1554,1.4062,0.3988,0.0032,0.0766,-0.0656,-0.1294],
  [-1.0156,-0.3670,1.0078,1.4051,0.2875,-0.5328,-3.8500,3.3750,14.0000,-0.9999,-7.1406,7.5469,-3.4000,-0.1078,-1.0750,1.5702,-0.0672,0.4016,0.3017,-0.4844],
  [-1.0000,0.0211,0.5025,-0.5119,-0.3000,0.1922,0.7023,-1.6317,19.0000,-5.0000,1.2438,-1.9094,-4.0000,0.0250,0.3844,0.2656,1.0468,-0.3788,-2.4517,1.4656],
  [-1.0500,0.0289,0.4260,0.3590,-0.3250,0.1156,0.7781,0.0025,31.0625,-14.5000,-46.1148,55.3750,-7.2312,0.4050,13.3500,0.6234,1.5000,-0.6426,1.8564,0.5636],
];

export function relativeLuminance(direction: Vec3, sun: Vec3, coefficients: number[]): number {
  const [a, b, c, d, e] = coefficients;
  const cosine = clamp(dot(direction, sun), -1, 1);
  const gamma = Math.acos(cosine);
  return Math.max(0, (1 + a * Math.exp(b / Math.max(0.01, direction[1])))
    * (1 + c * Math.exp(d * gamma) + e * cosine * cosine));
}

export function createSky(weather: WeatherSample, solar: SolarPosition, orientation: number, day: number, ground: number): Sky {
  const sun = sunDirection(solar, orientation);
  const sky: Sky = {
    sun, altitude: solar.altitude, coefficients: [0, -1, 0, -1, 0], normalization: 0,
    directNormal: 0, diffuseHorizontal: 0, groundLuminance: 0,
  };
  if (solar.altitude <= 0 || weather.dhi + weather.dni === 0) return sky;
  const z = (90 - solar.altitude) * RAD;
  const airMass = 1 / (Math.cos(z) + 0.50572 * (solar.altitude + 6.07995) ** -1.6364);
  const extraterrestrial = 1367 * (1 + 0.033 * Math.cos(2 * Math.PI * day / 365));
  const brightness = clamp(Math.max(weather.dhi, 0.001) * airMass / extraterrestrial, 0.01, 0.6);
  const clearness = clamp(((weather.dhi + weather.dni) / Math.max(weather.dhi, 0.001) + 1.041 * z ** 3)
    / (1 + 1.041 * z ** 3), 1, 12);
  const index = [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2].filter(bound => clearness >= bound).length;
  const water = Math.exp(0.07 * weather.dewPoint - 0.075);
  const [da, db, dc, dd] = DIFFUSE[index];
  const [na, nb, nc, nd] = DIRECT[index];
  sky.diffuseHorizontal = weather.dhi * Math.max(0, da + db * water + dc * Math.cos(z) + dd * Math.log(brightness));
  sky.directNormal = weather.dni * Math.max(0, na + nb * water + nc * Math.exp(5.73 * z - 5) + nd * brightness);
  const delta = clearness > 1.065 && clearness < 2.8 ? Math.max(0.2, brightness) : brightness;
  const table = PEREZ[index];
  sky.coefficients = Array.from({ length: 5 }, (_, i) => {
    const [a, b, c, d] = table.slice(i * 4, i * 4 + 4);
    if (index === 0 && i === 2) return Math.exp((delta * (a + b * z)) ** c) - d;
    if (index === 0 && i === 3) return -Math.exp(delta * (a + b * z)) + c + delta * d;
    return a + b * z + delta * (c + d * z);
  });
  // Equal-solid-angle quadrature normalizes the sky to the input diffuse lux.
  let integral = 0;
  const rings = 32;
  const segments = 96;
  for (let j = 0; j < rings; j++) {
    const y = (j + 0.5) / rings;
    const r = Math.sqrt(1 - y * y);
    for (let i = 0; i < segments; i++) {
      const phi = 2 * Math.PI * (i + 0.5) / segments;
      integral += relativeLuminance([r * Math.cos(phi), y, r * Math.sin(phi)], sun, sky.coefficients) * y;
    }
  }
  integral *= 2 * Math.PI / (rings * segments);
  if (!(integral > 0) || !Number.isFinite(integral)) throw new Error('The sky model could not produce a valid luminance distribution.');
  sky.normalization = sky.diffuseHorizontal / integral;
  sky.groundLuminance = ground * (sky.diffuseHorizontal + sky.directNormal * sun[1]) / Math.PI;
  return sky;
}

export function skyLuminance(direction: Vec3, sky: Sky, obstruction: number): number {
  if (obstruction > 0 && direction[1] < Math.sin(obstruction * RAD)) return 0;
  return direction[1] <= 0 ? sky.groundLuminance
    : sky.normalization * relativeLuminance(direction, sky.sun, sky.coefficients);
}

export function glassTransmission(cosine: number, normalTransmission: number): number {
  const reflection = 0.04 + 0.96 * (1 - clamp(cosine, 0, 1)) ** 5;
  return normalTransmission * (((1 - reflection) / (1 + reflection)) / (0.96 / 1.04)) ** 2;
}

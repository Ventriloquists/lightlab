import { dayOfYear, dot, solarPosition } from './solar';
import { createSky, glassTransmission, skyLuminance } from './sky';
import type { Sensor, Settings, Simulation, Sky, Vec3, WeatherSample } from './types';

export const PATCH_RESOLUTION = 10;
export const FRAME = 0.045;
export const MULLION = 0.02;
const UP: Vec3 = [0, 1, 0];

export interface Patch {
  position: Vec3;
  normal: Vec3;
  area: number;
  face: number;
  u: number;
  v: number;
}

interface Aperture {
  position: Vec3;
  area: number;
}

export interface Geometry {
  patches: Patch[];
  factors: Float32Array;
  aperture: Aperture[];
  size: number;
  height: number;
  resolution: number;
}

export function surfacePoint(face: number, u: number, v: number, size: number, height: number): Vec3 {
  if (face < 2) return [(u - 0.5) * size, face === 0 ? 0 : height, (v - 0.5) * size];
  if (face < 4) return [face === 2 ? -size / 2 : size / 2, v * height, (u - 0.5) * size];
  return [(u - 0.5) * size, v * height, size / 2];
}

export function isGlazing(x: number, y: number, size: number, height: number): boolean {
  return Math.abs(x) < size / 2 - FRAME && y > FRAME && y < height - FRAME
    && Math.abs(x - size / 6) > MULLION && Math.abs(x + size / 6) > MULLION;
}

export function seesWindow(point: Vec3, direction: Vec3, settings: Pick<Settings, 'size' | 'height'>): boolean {
  if (direction[2] >= -1e-8) return false;
  const distance = (-settings.size / 2 - point[2]) / direction[2];
  return distance > 0 && isGlazing(point[0] + distance * direction[0],
    point[1] + distance * direction[1], settings.size, settings.height);
}

function formFactor(point: Vec3, normal: Vec3, patch: Patch): number {
  const delta: Vec3 = [patch.position[0] - point[0], patch.position[1] - point[1], patch.position[2] - point[2]];
  const r2 = dot(delta, delta);
  if (r2 < 1e-12) return 0;
  return Math.max(0, dot(normal, delta)) * Math.max(0, -dot(patch.normal, delta)) * patch.area / (Math.PI * r2 * r2);
}

export function buildGeometry(size: number, height: number, resolution = PATCH_RESOLUTION): Geometry {
  const patches: Patch[] = [];
  const normals: Vec3[] = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, -1]];
  for (let face = 0; face < 5; face++) {
    for (let v = 0; v < resolution; v++) {
      for (let u = 0; u < resolution; u++) {
        patches.push({
          position: surfacePoint(face, (u + 0.5) / resolution, (v + 0.5) / resolution, size, height),
          normal: normals[face], area: size * (face < 2 ? size : height) / resolution ** 2, face, u, v,
        });
      }
    }
  }
  const count = patches.length;
  const factors = new Float32Array(count * count);
  let maximumSum = 1;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let j = 0; j < count; j++) {
      const factor = patches[i].face === patches[j].face ? 0 : formFactor(patches[i].position, patches[i].normal, patches[j]);
      factors[i * count + j] = factor;
      sum += factor;
    }
    maximumSum = Math.max(maximumSum, sum);
  }
  // A single correction preserves area reciprocity while preventing numerical energy gain.
  if (maximumSum > 1) for (let i = 0; i < factors.length; i++) factors[i] /= maximumSum;
  const aperture: Aperture[] = [];
  for (let pane = 0; pane < 3; pane++) {
    const left = -size / 2 + pane * size / 3 + (pane === 0 ? FRAME : MULLION);
    const right = -size / 2 + (pane + 1) * size / 3 - (pane === 2 ? FRAME : MULLION);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 8; x++) {
        aperture.push({
          position: [left + (x + 0.5) / 8 * (right - left), FRAME + (y + 0.5) / 16 * (height - 2 * FRAME), -size / 2],
          area: (right - left) * (height - 2 * FRAME) / 128,
        });
      }
    }
  }
  return { patches, factors, aperture, size, height, resolution };
}

export function directIlluminance(point: Vec3, normal: Vec3, sky: Sky, settings: Settings): number {
  if (sky.altitude <= 0 || sky.altitude < settings.obstruction || !seesWindow(point, sky.sun, settings)) return 0;
  return sky.directNormal * Math.max(0, dot(normal, sky.sun)) * glassTransmission(-sky.sun[2], settings.transmittance);
}

export function diffuseIlluminance(point: Vec3, normal: Vec3, sky: Sky, settings: Settings, geometry: Geometry): number {
  let illuminance = 0;
  for (const cell of geometry.aperture) {
    const delta: Vec3 = [cell.position[0] - point[0], cell.position[1] - point[1], cell.position[2] - point[2]];
    const r2 = dot(delta, delta);
    const distance = Math.sqrt(r2);
    const direction: Vec3 = [delta[0] / distance, delta[1] / distance, delta[2] / distance];
    const cosine = Math.max(0, dot(normal, direction));
    if (cosine === 0) continue;
    illuminance += skyLuminance(direction, sky, settings.obstruction) * cosine * (-direction[2]) * cell.area / r2
      * glassTransmission(-direction[2], settings.transmittance);
  }
  return illuminance;
}

function reflectance(face: number, settings: Settings): number {
  return face === 0 ? settings.floorReflectance : face === 1 ? settings.ceilingReflectance : settings.wallReflectance;
}

export function solveRadiosity(external: Float64Array, geometry: Geometry, settings: Settings): Float64Array {
  const { patches, factors } = geometry;
  const count = patches.length;
  const reflectances = patches.map(p => reflectance(p.face, settings));
  let previous = new Float64Array(count);
  let next = new Float64Array(count);
  for (let iteration = 0; iteration < 120; iteration++) {
    let difference = 0;
    let maximum = 1;
    for (let i = 0; i < count; i++) {
      let indirect = 0;
      for (let j = 0; j < count; j++) indirect += factors[i * count + j] * previous[j];
      next[i] = reflectances[i] * (external[i] + indirect);
      difference = Math.max(difference, Math.abs(next[i] - previous[i]));
      maximum = Math.max(maximum, next[i]);
    }
    [previous, next] = [next, previous];
    if (difference < maximum * 1e-6) return previous;
  }
  throw new Error('Room interreflections did not converge. Reduce surface reflectance.');
}

export function measure(point: Vec3, sky: Sky, settings: Settings, geometry: Geometry, radiosity: Float64Array): Sensor {
  const direct = directIlluminance(point, UP, sky, settings);
  const diffuse = diffuseIlluminance(point, UP, sky, settings, geometry);
  let reflected = 0;
  for (let j = 0; j < geometry.patches.length; j++) reflected += formFactor(point, UP, geometry.patches[j]) * radiosity[j];
  return { direct, diffuse, reflected, total: direct + diffuse + reflected };
}

function solveRoom(sky: Sky, settings: Settings, geometry: Geometry) {
  const { patches, resolution, factors } = geometry;
  const external = new Float64Array(patches.length);
  const diffuse = new Float64Array(patches.length);
  for (let i = 0; i < patches.length; i++) {
    const patch = patches[i];
    diffuse[i] = diffuseIlluminance(patch.position, patch.normal, sky, settings, geometry);
    let direct = 0;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const point = surfacePoint(patch.face, (patch.u + (x + 0.5) / 3) / resolution,
          (patch.v + (y + 0.5) / 3) / resolution, settings.size, settings.height);
        direct += directIlluminance(point, patch.normal, sky, settings);
      }
    }
    external[i] = diffuse[i] + direct / 9;
  }
  const radiosity = solveRadiosity(external, geometry, settings);
  const atlas = new Float32Array(resolution * resolution * 5 * 4);
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    const offset = (p.v * resolution * 5 + p.face * resolution + p.u) * 4;
    let indirect = 0;
    for (let j = 0; j < patches.length; j++) indirect += factors[i * patches.length + j] * radiosity[j];
    atlas[offset] = diffuse[i];
    atlas[offset + 1] = indirect;
    atlas[offset + 3] = 1;
  }
  return { atlas, radiosity, center: measure([0, 0.8, 0], sky, settings, geometry, radiosity) };
}

let cachedGeometry: Geometry | undefined;

export function simulate(settings: Settings, weather: WeatherSample, timestamp: number): Simulation {
  const started = performance.now();
  if (!cachedGeometry || cachedGeometry.size !== settings.size || cachedGeometry.height !== settings.height) {
    cachedGeometry = buildGeometry(settings.size, settings.height);
  }
  const geometry = cachedGeometry;
  const solar = solarPosition(timestamp, settings.latitude, settings.longitude);
  const day = dayOfYear(settings.date);
  const sky = createSky(weather, solar, settings.orientation, day, settings.groundReflectance);
  const room = solveRoom(sky, settings, geometry);
  let average = 0;
  let minimum = Infinity;
  let maximum = 0;
  let sunlit = 0;
  const grid = 15;
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      const insetSize = settings.size - 0.6;
      const sensor = measure([((x + 0.5) / grid - 0.5) * insetSize, 0.8, ((z + 0.5) / grid - 0.5) * insetSize],
        sky, settings, geometry, room.radiosity);
      average += sensor.total;
      minimum = Math.min(minimum, sensor.total);
      maximum = Math.max(maximum, sensor.total);
      if (sensor.direct > 1) sunlit++;
    }
  }
  const comparisons = [0, 90, 180, 270].map(orientation => {
    if (orientation === settings.orientation) return { orientation, lux: room.center.total };
    const rotated = { ...settings, orientation };
    const rotatedSky = createSky(weather, solar, orientation, day, settings.groundReflectance);
    return { orientation, lux: solveRoom(rotatedSky, rotated, geometry).center.total };
  });
  return {
    sky, solar, atlas: room.atlas, resolution: geometry.resolution, center: room.center,
    average: average / grid ** 2, minimum, maximum, sunlit: sunlit / grid ** 2,
    comparisons, elapsed: performance.now() - started,
  };
}

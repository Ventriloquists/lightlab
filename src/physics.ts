import { dayOfYear, dot, solarPosition } from './solar';
import { createSky, glassTransmission, skyLuminance } from './sky';
import { displayIlluminance, furnitureLayout, insideFurniture, segmentBlocked } from './furniture';
import type { Box, Display } from './furniture';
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
  inward: Vec3;
  wall: number;
}

type WindowSettings = Pick<Settings, 'size' | 'height' | 'leftWindow' | 'rightWindow' | 'backWindow'>;

// Glazable walls: 0 front (always glazed, z = -size/2), 1 left (x-), 2 right (x+), 3 back (z+).
const WALLS: { axis: 0 | 2; side: -1 | 1 }[] = [
  { axis: 2, side: -1 }, { axis: 0, side: -1 }, { axis: 0, side: 1 }, { axis: 2, side: 1 },
];
// Room surfaces 2, 3 and 4 are the left, right and back walls.
const WALL_FACES = [-1, 2, 3, 4];

export function windowEnabled(wall: number, settings: Pick<Settings, 'leftWindow' | 'rightWindow' | 'backWindow'>): boolean {
  return wall === 0 || [settings.leftWindow, settings.rightWindow, settings.backWindow][wall - 1];
}

function wallPoint(wall: number, along: number, y: number, size: number): Vec3 {
  const { axis, side } = WALLS[wall];
  return axis === 2 ? [along, y, side * size / 2] : [side * size / 2, y, along];
}

interface Surface {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
  area: number;
  resolution: number;
  start: number;
  reflectance?: number;
}

export interface Geometry {
  patches: Patch[];
  factors: Float32Array;
  aperture: Aperture[];
  glazed: Float64Array;
  size: number;
  height: number;
  resolution: number;
  surfaces: Surface[];
  boxes: Box[];
  displays: Display[];
  screenUnit: Float64Array[];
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

export function windowHit(point: Vec3, direction: Vec3, settings: WindowSettings): { hit: Vec3; cosine: number } | undefined {
  for (let wall = 0; wall < WALLS.length; wall++) {
    if (!windowEnabled(wall, settings)) continue;
    const { axis, side } = WALLS[wall];
    if (direction[axis] * side <= 1e-8) continue;
    const distance = (side * settings.size / 2 - point[axis]) / direction[axis];
    if (distance <= 0) continue;
    const hit: Vec3 = [point[0] + distance * direction[0], point[1] + distance * direction[1], point[2] + distance * direction[2]];
    if (isGlazing(hit[2 - axis], hit[1], settings.size, settings.height)) return { hit, cosine: Math.abs(direction[axis]) };
  }
  return undefined;
}

export function seesWindow(point: Vec3, direction: Vec3, settings: WindowSettings): boolean {
  return windowHit(point, direction, settings) !== undefined;
}

function formFactor(point: Vec3, normal: Vec3, patch: Patch): number {
  const delta: Vec3 = [patch.position[0] - point[0], patch.position[1] - point[1], patch.position[2] - point[2]];
  const r2 = dot(delta, delta);
  if (r2 < 1e-12) return 0;
  return Math.max(0, dot(normal, delta)) * Math.max(0, -dot(patch.normal, delta)) * patch.area / (Math.PI * r2 * r2);
}

function pointOnSurface(surface: Surface, u: number, v: number): Vec3 {
  return [
    surface.origin[0] + surface.u[0] * u + surface.v[0] * v,
    surface.origin[1] + surface.u[1] * u + surface.v[1] * v,
    surface.origin[2] + surface.u[2] * u + surface.v[2] * v,
  ];
}

export function buildGeometry(size: number, height: number, resolution = PATCH_RESOLUTION, furnished = true): Geometry {
  const patches: Patch[] = [];
  const surfaces: Surface[] = [];
  const { boxes, displays } = furnished ? furnitureLayout(size) : { boxes: [], displays: [] };
  function addSurface(origin: Vec3, u: Vec3, v: Vec3, normal: Vec3, n: number, reflectance?: number) {
    const surface: Surface = {
      origin, u, v, normal, resolution: n, reflectance, start: patches.length,
      area: Math.sqrt(dot(u, u) * dot(v, v)),
    };
    const face = surfaces.length;
    surfaces.push(surface);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        patches.push({
          position: pointOnSurface(surface, (x + 0.5) / n, (y + 0.5) / n), normal,
          area: surface.area / n ** 2, face, u: x, v: y,
        });
      }
    }
  }
  const normals: Vec3[] = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, -1]];
  for (let face = 0; face < 5; face++) {
    const origin = surfacePoint(face, 0, 0, size, height);
    const endU = surfacePoint(face, 1, 0, size, height);
    const endV = surfacePoint(face, 0, 1, size, height);
    addSurface(origin, [endU[0] - origin[0], endU[1] - origin[1], endU[2] - origin[2]],
      [endV[0] - origin[0], endV[1] - origin[1], endV[2] - origin[2]], normals[face], resolution);
  }
  for (const box of boxes) {
    const [x, y, z] = box.min;
    const [X, Y, Z] = box.max;
    const n = box.resolution;
    const rho = box.reflectance;
    addSurface([x, y, z], [X - x, 0, 0], [0, 0, Z - z], [0, -1, 0], n, rho);
    addSurface([x, Y, z], [X - x, 0, 0], [0, 0, Z - z], [0, 1, 0], n, rho);
    addSurface([x, y, z], [0, 0, Z - z], [0, Y - y, 0], [-1, 0, 0], n, rho);
    addSurface([X, y, z], [0, 0, Z - z], [0, Y - y, 0], [1, 0, 0], n, rho);
    addSurface([x, y, z], [X - x, 0, 0], [0, Y - y, 0], [0, 0, -1], n, rho);
    addSurface([x, y, Z], [X - x, 0, 0], [0, Y - y, 0], [0, 0, 1], n, rho);
  }
  const count = patches.length;
  const factors = new Float32Array(count * count);
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      if (patches[i].face === patches[j].face) continue;
      const factor = formFactor(patches[i].position, patches[i].normal, patches[j]);
      if (factor === 0 || segmentBlocked(patches[i].position, patches[j].position, boxes)) continue;
      factors[i * count + j] = factor;
      factors[j * count + i] = factor * patches[i].area / patches[j].area;
    }
  }
  let maximumSum = 1;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let j = 0; j < count; j++) {
      sum += factors[i * count + j];
    }
    maximumSum = Math.max(maximumSum, sum);
  }
  // A single correction preserves area reciprocity while preventing numerical energy gain.
  if (maximumSum > 1) for (let i = 0; i < factors.length; i++) factors[i] /= maximumSum;
  const aperture: Aperture[] = [];
  for (let wall = 0; wall < WALLS.length; wall++) {
    const { axis, side } = WALLS[wall];
    const inward: Vec3 = [0, 0, 0];
    inward[axis] = -side;
    for (let pane = 0; pane < 3; pane++) {
      const left = -size / 2 + pane * size / 3 + (pane === 0 ? FRAME : MULLION);
      const right = -size / 2 + (pane + 1) * size / 3 - (pane === 2 ? FRAME : MULLION);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 8; x++) {
          aperture.push({
            position: wallPoint(wall, left + (x + 0.5) / 8 * (right - left), FRAME + (y + 0.5) / 16 * (height - 2 * FRAME), size),
            area: (right - left) * (height - 2 * FRAME) / 128, inward, wall,
          });
        }
      }
    }
  }
  const glazed = Float64Array.from(patches, patch => {
    const wall = WALL_FACES.indexOf(patch.face);
    if (wall < 0) return 0;
    const surface = surfaces[patch.face];
    const samples = 8;
    let count = 0;
    for (let y = 0; y < samples; y++) {
      for (let x = 0; x < samples; x++) {
        const point = pointOnSurface(surface, (patch.u + (x + 0.5) / samples) / surface.resolution,
          (patch.v + (y + 0.5) / samples) / surface.resolution);
        if (isGlazing(point[2 - WALLS[wall].axis], point[1], size, height)) count++;
      }
    }
    return count / samples ** 2;
  });
  const screenUnit = displays.map(display => Float64Array.from(patches,
    patch => displayIlluminance(patch.position, patch.normal, display, boxes)));
  return { patches, factors, aperture, glazed, size, height, resolution, surfaces, boxes, displays, screenUnit };
}

export function directIlluminance(point: Vec3, normal: Vec3, sky: Sky, settings: Settings, boxes: readonly Box[] = []): number {
  if (sky.altitude <= 0 || sky.altitude < settings.obstruction) return 0;
  const window = windowHit(point, sky.sun, settings);
  if (!window || segmentBlocked(point, window.hit, boxes)) return 0;
  return sky.directNormal * Math.max(0, dot(normal, sky.sun)) * glassTransmission(window.cosine, settings.transmittance);
}

export function diffuseIlluminance(point: Vec3, normal: Vec3, sky: Sky, settings: Settings, geometry: Geometry): number {
  let illuminance = 0;
  for (const cell of geometry.aperture) {
    if (!windowEnabled(cell.wall, settings)) continue;
    const delta: Vec3 = [cell.position[0] - point[0], cell.position[1] - point[1], cell.position[2] - point[2]];
    const r2 = dot(delta, delta);
    const distance = Math.sqrt(r2);
    const direction: Vec3 = [delta[0] / distance, delta[1] / distance, delta[2] / distance];
    const cosine = Math.max(0, dot(normal, direction));
    const glass = -dot(cell.inward, direction);
    if (cosine === 0 || glass <= 0 || segmentBlocked(point, cell.position, geometry.boxes)) continue;
    illuminance += skyLuminance(direction, sky, settings.obstruction) * cosine * glass * cell.area / r2
      * glassTransmission(glass, settings.transmittance);
  }
  return illuminance;
}

function reflectance(face: number, settings: Settings): number {
  return face === 0 ? settings.floorReflectance : face === 1 ? settings.ceilingReflectance : settings.wallReflectance;
}

export function solveRadiosity(external: Float64Array, geometry: Geometry, settings: Settings): Float64Array {
  const { patches, factors } = geometry;
  const count = patches.length;
  // Glazed wall area transmits light out of the room instead of reflecting it.
  const reflectances = patches.map((p, i) => (geometry.surfaces[p.face].reflectance ?? reflectance(p.face, settings))
    * (geometry.glazed[i] > 0 && windowEnabled(WALL_FACES.indexOf(p.face), settings) ? 1 - geometry.glazed[i] : 1));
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

function reflectedIlluminance(point: Vec3, normal: Vec3, geometry: Geometry, radiosity: Float64Array): number {
  let reflected = 0;
  for (let j = 0; j < geometry.patches.length; j++) {
    if (radiosity[j] === 0) continue;
    const patch = geometry.patches[j];
    const factor = formFactor(point, normal, patch);
    if (factor > 0 && !segmentBlocked(point, patch.position, geometry.boxes)) reflected += factor * radiosity[j];
  }
  return reflected;
}

export function measure(point: Vec3, sky: Sky, settings: Settings, geometry: Geometry, radiosity: Float64Array, screens = 0): Sensor {
  const direct = directIlluminance(point, UP, sky, settings, geometry.boxes);
  const diffuse = diffuseIlluminance(point, UP, sky, settings, geometry);
  const reflected = reflectedIlluminance(point, UP, geometry, radiosity);
  return { direct, diffuse, reflected, screens, total: direct + diffuse + reflected + screens };
}

function patchInterreflection(geometry: Geometry, radiosity: Float64Array): Float64Array {
  const count = geometry.patches.length;
  const indirect = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) indirect[i] += geometry.factors[i * count + j] * radiosity[j];
  }
  return indirect;
}

function packAtlas(geometry: Geometry, channels: Float64Array[]): Float32Array<ArrayBuffer> {
  const { resolution, surfaces } = geometry;
  const width = resolution * surfaces.length;
  const atlas = new Float32Array(width * resolution * 4);
  for (let face = 0; face < surfaces.length; face++) {
    const surface = surfaces[face];
    const n = surface.resolution;
    for (let v = 0; v < resolution; v++) {
      for (let u = 0; u < resolution; u++) {
        const x = Math.max(0, Math.min(n - 1, (u + 0.5) / resolution * n - 0.5));
        const y = Math.max(0, Math.min(n - 1, (v + 0.5) / resolution * n - 0.5));
        const left = Math.floor(x);
        const bottom = Math.floor(y);
        const right = Math.min(n - 1, left + 1);
        const top = Math.min(n - 1, bottom + 1);
        const fx = x - left;
        const fy = y - bottom;
        const offset = (v * width + face * resolution + u) * 4;
        channels.forEach((channel, c) => {
          const a = channel[surface.start + bottom * n + left] * (1 - fx) + channel[surface.start + bottom * n + right] * fx;
          const b = channel[surface.start + top * n + left] * (1 - fx) + channel[surface.start + top * n + right] * fx;
          atlas[offset + c] = a * (1 - fy) + b * fy;
        });
        atlas[offset + 3] = 1;
      }
    }
  }
  return atlas;
}

interface ScreenSolution {
  radiosity: Float64Array;
  incident: Float64Array;
}

function solveScreens(geometry: Geometry, settings: Settings): ScreenSolution[] {
  return geometry.screenUnit.map(external => {
    const radiosity = solveRadiosity(external, geometry, settings);
    const incident = patchInterreflection(geometry, radiosity);
    for (let i = 0; i < incident.length; i++) incident[i] += external[i];
    return { radiosity, incident };
  });
}

function screenContributions(point: Vec3, settings: Settings, geometry: Geometry, screens: ScreenSolution[]): number[] {
  return screens.map((screen, i) => {
    const nits = i === 0 ? settings.monitorNits : settings.tvNits;
    if (nits === 0) return 0;
    return nits * (displayIlluminance(point, UP, geometry.displays[i], geometry.boxes)
      + reflectedIlluminance(point, UP, geometry, screen.radiosity));
  });
}

function solveRoom(sky: Sky, settings: Settings, geometry: Geometry, screens: ScreenSolution[], centerScreens: number, includeAtlas = true) {
  const { patches } = geometry;
  const external = new Float64Array(patches.length);
  const diffuse = new Float64Array(patches.length);
  for (let i = 0; i < patches.length; i++) {
    const patch = patches[i];
    const surface = geometry.surfaces[patch.face];
    diffuse[i] = diffuseIlluminance(patch.position, patch.normal, sky, settings, geometry);
    let direct = 0;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const point = pointOnSurface(surface, (patch.u + (x + 0.5) / 3) / surface.resolution,
          (patch.v + (y + 0.5) / 3) / surface.resolution);
        direct += directIlluminance(point, patch.normal, sky, settings, geometry.boxes);
      }
    }
    external[i] = diffuse[i] + direct / 9;
  }
  const radiosity = solveRadiosity(external, geometry, settings);
  let atlas = new Float32Array(0);
  if (includeAtlas) {
    const screenLight = Float64Array.from(patches, (_, i) =>
      screens[0].incident[i] * settings.monitorNits + screens[1].incident[i] * settings.tvNits);
    atlas = packAtlas(geometry, [diffuse, patchInterreflection(geometry, radiosity), screenLight]);
  }
  return { atlas, radiosity, center: measure([0, 0.8, 0], sky, settings, geometry, radiosity, centerScreens) };
}

let cachedGeometry: Geometry | undefined;
let cachedScreens: { key: string; solutions: ScreenSolution[] } | undefined;

export function simulate(settings: Settings, weather: WeatherSample, timestamp: number): Simulation {
  const started = performance.now();
  for (const nits of [settings.monitorNits, settings.tvNits]) {
    if (!Number.isFinite(nits) || nits < 0 || nits > 1000) throw new Error('Screen luminance must be between 0 and 1,000 nits.');
  }
  if (!cachedGeometry || cachedGeometry.size !== settings.size || cachedGeometry.height !== settings.height) {
    cachedGeometry = buildGeometry(settings.size, settings.height);
    cachedScreens = undefined;
  }
  const geometry = cachedGeometry;
  const screenKey = `${settings.floorReflectance},${settings.wallReflectance},${settings.ceilingReflectance},`
    + `${settings.leftWindow},${settings.rightWindow},${settings.backWindow}`;
  if (!cachedScreens || cachedScreens.key !== screenKey) cachedScreens = { key: screenKey, solutions: solveScreens(geometry, settings) };
  const screens = cachedScreens.solutions;
  const [monitor, tv] = screenContributions([0, 0.8, 0], settings, geometry, screens);
  const centerScreens = monitor + tv;
  const solar = solarPosition(timestamp, settings.latitude, settings.longitude);
  const day = dayOfYear(settings.date);
  const sky = createSky(weather, solar, settings.orientation, day, settings.groundReflectance);
  const room = solveRoom(sky, settings, geometry, screens, centerScreens);
  let average = 0;
  let minimum = Infinity;
  let maximum = 0;
  let sunlit = 0;
  let sampleCount = 0;
  const grid = 15;
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      const insetSize = settings.size - 0.6;
      const point: Vec3 = [((x + 0.5) / grid - 0.5) * insetSize, 0.8, ((z + 0.5) / grid - 0.5) * insetSize];
      if (insideFurniture(point, geometry.boxes)) continue;
      const contributions = screenContributions(point, settings, geometry, screens);
      const sensor = measure(point, sky, settings, geometry, room.radiosity, contributions[0] + contributions[1]);
      sampleCount++;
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
    return { orientation, lux: solveRoom(rotatedSky, rotated, geometry, screens, centerScreens, false).center.total };
  });
  return {
    sky, solar, atlas: room.atlas, resolution: geometry.resolution, surfaceCount: geometry.surfaces.length, center: room.center,
    average: average / sampleCount, minimum, maximum, sunlit: sunlit / sampleCount,
    sampleCount, screenLux: { monitor, tv },
    comparisons, elapsed: performance.now() - started,
  };
}

import { dot } from './solar';
import type { Vec3 } from './types';

export interface Box {
  min: Vec3;
  max: Vec3;
  reflectance: number;
  resolution: number;
}

export interface Display {
  center: Vec3;
  width: number;
  height: number;
  normal: Vec3;
  box: number;
  face: number;
}

export const BOX_COUNT = 9;
export const MONITOR_BOX = 7;
export const TV_BOX = 8;
export const RAY_EPSILON = 1e-5;

export function furnitureLayout(size: number): { boxes: Box[]; displays: Display[] } {
  const deskZ = -size / 2 + 0.75;
  const boxes: Box[] = [
    { min: [-0.8, 0.71, deskZ - 0.38], max: [0.8, 0.75, deskZ + 0.38], reflectance: 0.45, resolution: 4 },
  ];
  for (const x of [-0.71, 0.71]) {
    for (const z of [-0.29, 0.29]) {
      boxes.push({ min: [x - 0.025, 0, deskZ + z - 0.025], max: [x + 0.025, 0.71, deskZ + z + 0.025], reflectance: 0.12, resolution: 1 });
    }
  }
  const monitorZ = -size / 2 + 0.62;
  const monitorY = 1.13;
  boxes.push(
    { min: [-0.13, 0.75, monitorZ - 0.1], max: [0.13, 0.77, monitorZ + 0.15], reflectance: 0.08, resolution: 1 },
    { min: [-0.025, 0.77, monitorZ - 0.04], max: [0.025, monitorY, monitorZ - 0.015], reflectance: 0.08, resolution: 1 },
    { min: [-0.312, monitorY - 0.18075, monitorZ - 0.045], max: [0.312, monitorY + 0.18075, monitorZ], reflectance: 0.04, resolution: 3 },
    { min: [-0.735, 0.98, size / 2 - 0.1], max: [0.735, 1.82, size / 2 - 0.045], reflectance: 0.04, resolution: 4 },
  );
  const displays: Display[] = [
    { center: [0, monitorY, monitorZ], width: 0.6, height: 0.3375, normal: [0, 0, 1], box: MONITOR_BOX, face: 5 },
    { center: [0, 1.4, size / 2 - 0.1], width: 1.44, height: 0.81, normal: [0, 0, -1], box: TV_BOX, face: 4 },
  ];
  return { boxes, displays };
}

// Direction is the full segment vector: t in (0, 1) excludes both surface endpoints.
export function segmentBlocked(start: Vec3, end: Vec3, boxes: readonly Box[]): boolean {
  for (const box of boxes) {
    let near = RAY_EPSILON;
    let far = 1 - RAY_EPSILON;
    for (let axis = 0; axis < 3; axis++) {
      const direction = end[axis] - start[axis];
      if (Math.abs(direction) < 1e-12) {
        if (start[axis] <= box.min[axis] || start[axis] >= box.max[axis]) {
          far = -1;
          break;
        }
      } else {
        const a = (box.min[axis] - start[axis]) / direction;
        const b = (box.max[axis] - start[axis]) / direction;
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
        if (far <= near) break;
      }
    }
    if (far > near) return true;
  }
  return false;
}

export function insideFurniture(point: Vec3, boxes: readonly Box[]): boolean {
  return boxes.some(box => point.every((value, axis) => value > box.min[axis] && value < box.max[axis]));
}

export function displayIlluminance(point: Vec3, normal: Vec3, display: Display, boxes: readonly Box[], nits = 1): number {
  if (nits === 0 || (point[2] - display.center[2]) * display.normal[2] <= 0) return 0;
  let total = 0;
  const columns = 24;
  const rows = 16;
  const area = display.width * display.height / (columns * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const source: Vec3 = [
        display.center[0] + ((x + 0.5) / columns - 0.5) * display.width,
        display.center[1] + ((y + 0.5) / rows - 0.5) * display.height,
        display.center[2],
      ];
      const delta: Vec3 = [source[0] - point[0], source[1] - point[1], source[2] - point[2]];
      const r2 = dot(delta, delta);
      const receiver = Math.max(0, dot(normal, delta));
      const emitter = Math.max(0, -dot(display.normal, delta));
      if (receiver === 0 || emitter === 0 || segmentBlocked(point, source, boxes)) continue;
      total += receiver * emitter * area / (r2 * r2);
    }
  }
  return nits * total;
}

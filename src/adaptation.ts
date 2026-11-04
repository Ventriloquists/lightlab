import { furnitureLayout } from './furniture';
import { clamp } from './solar';
import type { Vec3 } from './types';

export type EyePosition = 'desk' | 'tv';
export const METER_SIZE = 64;
export const MIN_LUMINANCE = 0.0001;
export const METER_LOG_MIN = -16;
export const METER_LOG_RANGE = 48;
export const BRIGHT_TAU = 0.8;
export const DIM_TAU = 8;
export const ADAPTATION_TOLERANCE = 0.01;
export const MAX_ADAPTED_EV = 10;

export interface AdaptationReading {
  enabled: boolean;
  ready: boolean;
  position: EyePosition;
  distance: number;
  target: number;
  adapted: number;
  exposure: number;
  settled: boolean;
  limited: boolean;
  error?: string;
}

export function eyeView(position: EyePosition, size: number): { origin: Vec3; yaw: number; pitch: number; distance: number } {
  const display = furnitureLayout(size).displays[position === 'desk' ? 0 : 1];
  const distance = position === 'desk' ? 0.65 : Math.min(2.5, size - 1.6);
  return {
    origin: [0, 1.2, display.center[2] + display.normal[2] * distance],
    yaw: position === 'desk' ? 0 : Math.PI,
    pitch: Math.atan2(display.center[1] - 1.2, distance),
    distance,
  };
}

export function adaptationStep(currentLog: number, targetLog: number, seconds: number): number {
  const tau = targetLog > currentLog ? BRIGHT_TAU : DIM_TAU;
  return targetLog + (currentLog - targetLog) * Math.exp(-Math.max(0, seconds) / tau);
}

export function adaptationExposure(logLuminance: number): { ev: number; limited: boolean } {
  // Map the adapted level to 18% linear output under the existing Reinhard curve.
  const raw = Math.log2(1000 * 0.18 / (1 - 0.18)) - logLuminance;
  return { ev: clamp(raw, -MAX_ADAPTED_EV, MAX_ADAPTED_EV), limited: Math.abs(raw) > MAX_ADAPTED_EV };
}

export function meterWeights(size = METER_SIZE): Float64Array {
  const weights = new Float64Array(size * size);
  const sigma = 20 * Math.PI / 180;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = 2 * (x + 0.5) / size - 1;
      const sy = 2 * (y + 0.5) / size - 1;
      const r2 = sx * sx + sy * sy;
      const angle = Math.atan(Math.sqrt(r2));
      const centerWeight = 0.25 + 0.75 * Math.exp(-angle * angle / (2 * sigma * sigma));
      weights[y * size + x] = centerWeight / (1 + r2) ** 1.5;
    }
  }
  return weights;
}

export function meterLogLuminance(pixels: Uint8Array, weights: Float64Array): number {
  if (pixels.length !== weights.length * 4 || !weights.length) throw new Error('Invalid eye-adaptation meter dimensions.');
  let total = 0;
  let weight = 0;
  for (let i = 0; i < weights.length; i++) {
    if (pixels[i * 4 + 3] !== 255) throw new Error('Eye-adaptation luminance readback failed.');
    const encoded = pixels[i * 4] * 65536 + pixels[i * 4 + 1] * 256 + pixels[i * 4 + 2];
    total += (METER_LOG_MIN + encoded / 16777215 * METER_LOG_RANGE) * weights[i];
    weight += weights[i];
  }
  if (!(weight > 0) || !Number.isFinite(total)) throw new Error('The eye-adaptation meter produced invalid luminance.');
  return Math.max(Math.log2(MIN_LUMINANCE), total / weight);
}

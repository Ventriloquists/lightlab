import { describe, expect, it } from 'vitest';
import { adaptationExposure, adaptationStep, BRIGHT_TAU, DIM_TAU, eyeView, MAX_ADAPTED_EV, METER_LOG_MIN, METER_LOG_RANGE, METER_SIZE, meterLogLuminance, meterWeights, MIN_LUMINANCE } from './adaptation';
import { furnitureLayout, insideFurniture, segmentBlocked } from './furniture';

function encodedField(luminances: number[]): Uint8Array {
  const pixels = new Uint8Array(luminances.length * 4);
  luminances.forEach((value, i) => {
    const logarithm = Math.log2(Math.max(MIN_LUMINANCE, value));
    const encoded = Math.round((logarithm - METER_LOG_MIN) / METER_LOG_RANGE * 16777215);
    pixels[i * 4] = Math.floor(encoded / 65536);
    pixels[i * 4 + 1] = Math.floor(encoded % 65536 / 256);
    pixels[i * 4 + 2] = encoded % 256;
    pixels[i * 4 + 3] = 255;
  });
  return pixels;
}

describe('physical eye-view metering', () => {
  it('decodes homogeneous luminance from dark to direct-sun levels within 0.001%', () => {
    const weights = meterWeights();
    expect(weights.length).toBe(METER_SIZE ** 2);
    for (const luminance of [0.0001, 0.01, 1, 160, 1000, 10000, 1e9]) {
      const pixels = encodedField(Array.from(weights, () => luminance));
      const measured = 2 ** meterLogLuminance(pixels, weights);
      expect(Math.abs(measured / luminance - 1)).toBeLessThan(0.00001);
    }
  });
  it('uses a weighted geometric mean rather than average lux or arithmetic luminance', () => {
    const pixels = encodedField([1, 10000]);
    expect(2 ** meterLogLuminance(pixels, new Float64Array([1, 1]))).toBeCloseTo(100, 3);
    expect(2 ** meterLogLuminance(pixels, new Float64Array([3, 1]))).toBeCloseTo(10, 4);
  });
  it('gives symmetric, positive center and solid-angle weights', () => {
    const weights = meterWeights(8);
    expect(weights.every(value => value > 0 && Number.isFinite(value))).toBe(true);
    expect(weights[0]).toBeCloseTo(weights[63], 12);
    expect(weights[3 * 8 + 3]).toBeGreaterThan(weights[0]);
    expect(meterWeights()).toEqual(meterWeights());
  });
  it('floors darkness explicitly and rejects incomplete readbacks instead of inventing a dark scene', () => {
    expect(2 ** meterLogLuminance(encodedField([0]), new Float64Array([1]))).toBeCloseTo(MIN_LUMINANCE, 8);
    expect(() => meterLogLuminance(new Uint8Array(4), new Float64Array([1]))).toThrow('readback failed');
    expect(() => meterLogLuminance(new Uint8Array(4), new Float64Array([1, 1]))).toThrow('dimensions');
    expect(() => meterLogLuminance(encodedField([1]), new Float64Array([NaN]))).toThrow('invalid luminance');
  });
});

describe('dynamic global adaptation approximation', () => {
  it('has a 63% log-space response after each directional time constant', () => {
    const fraction = 1 - Math.exp(-1);
    expect(adaptationStep(0, 10, BRIGHT_TAU)).toBeCloseTo(10 * fraction, 10);
    expect(adaptationStep(10, 0, DIM_TAU)).toBeCloseTo(10 * (1 - fraction), 10);
    expect(adaptationStep(0, 10, 1)).toBeGreaterThan(10 - adaptationStep(10, 0, 1));
  });
  it('is frame-rate independent, monotonic and does not overshoot', () => {
    for (const target of [-10, 10]) {
      let stepped = 0;
      for (let frame = 0; frame < 60; frame++) stepped = adaptationStep(stepped, target, 1 / 60);
      expect(stepped).toBeCloseTo(adaptationStep(0, target, 1), 10);
      expect(stepped).toBeGreaterThanOrEqual(Math.min(0, target));
      expect(stepped).toBeLessThanOrEqual(Math.max(0, target));
      expect(adaptationStep(stepped, target, 10000)).toBeCloseTo(target, 10);
    }
  });
  it('retains the current adapted level when the target changes or the clock is paused', () => {
    const current = adaptationStep(0, 10, 0.5);
    expect(adaptationStep(current, -10, 0)).toBeCloseTo(current, 10);
    expect(adaptationStep(current, -10, -1)).toBeCloseTo(current, 10);
    expect(adaptationStep(current, -10, 0.1)).toBeLessThan(current);
  });
  it('maps the adapted luminance to 18% linear output, with explicit exposure limits', () => {
    for (const luminance of [1, 100, 1000, 10000]) {
      const exposure = adaptationExposure(Math.log2(luminance));
      expect(exposure.limited).toBe(false);
      const x = luminance * 2 ** exposure.ev / 1000;
      expect(x / (1 + x)).toBeCloseTo(0.18, 12);
    }
    expect(adaptationExposure(Math.log2(MIN_LUMINANCE))).toEqual({ ev: MAX_ADAPTED_EV, limited: true });
    expect(adaptationExposure(Math.log2(1e9))).toEqual({ ev: -MAX_ADAPTED_EV, limited: true });
  });
});

describe('seated screen positions', () => {
  it('places both eyes outside furniture and inside even the smallest room', () => {
    for (const size of [3, 3.5, 6, 12]) {
      const { boxes, displays } = furnitureLayout(size);
      for (const position of ['desk', 'tv'] as const) {
        const view = eyeView(position, size);
        const display = displays[position === 'desk' ? 0 : 1];
        expect(view.origin[1]).toBe(1.2);
        expect(Math.abs(view.origin[2])).toBeLessThan(size / 2);
        expect(insideFurniture(view.origin, boxes)).toBe(false);
        expect(segmentBlocked(view.origin, display.center, boxes)).toBe(false);
        expect(Math.abs(view.origin[2] - display.center[2])).toBeCloseTo(view.distance, 10);
        expect(Math.tan(view.pitch) * view.distance).toBeCloseTo(display.center[1] - view.origin[1], 10);
      }
    }
  });
  it('uses 0.65 m at the desk and caps TV distance to avoid the desk in small rooms', () => {
    expect(eyeView('desk', 6).distance).toBe(0.65);
    expect(eyeView('tv', 6).distance).toBe(2.5);
    expect(eyeView('tv', 3).distance).toBeCloseTo(1.4);
    expect(eyeView('desk', 6).yaw).toBe(0);
    expect(eyeView('tv', 6).yaw).toBe(Math.PI);
  });
});

export type Vec3 = [number, number, number];

export interface Settings {
  latitude: number;
  longitude: number;
  timezone: string;
  date: string;
  hour: number;
  orientation: number;
  leftWindow: boolean;
  rightWindow: boolean;
  backWindow: boolean;
  size: number;
  height: number;
  transmittance: number;
  wallReflectance: number;
  floorReflectance: number;
  ceilingReflectance: number;
  groundReflectance: number;
  obstruction: number;
  monitorNits: number;
  tvNits: number;
}

export interface WeatherSample {
  dni: number;
  dhi: number;
  ghi: number;
  dewPoint: number;
  cloud: number;
}

export interface SolarPosition {
  altitude: number;
  azimuth: number;
}

export interface Sky {
  sun: Vec3;
  altitude: number;
  coefficients: number[];
  normalization: number;
  directNormal: number;
  diffuseHorizontal: number;
  groundLuminance: number;
}

export interface Sensor {
  direct: number;
  diffuse: number;
  reflected: number;
  screens: number;
  total: number;
}

export interface Simulation {
  sky: Sky;
  solar: SolarPosition;
  atlas: Float32Array;
  resolution: number;
  surfaceCount: number;
  center: Sensor;
  average: number;
  minimum: number;
  maximum: number;
  sunlit: number;
  sampleCount: number;
  screenLux: { monitor: number; tv: number };
  comparisons: { orientation: number; lux: number }[];
  elapsed: number;
}

export interface SimulationRequest {
  id: number;
  settings: Settings;
  weather: WeatherSample;
  timestamp: number;
}

export type SimulationResponse =
  | { id: number; result: Simulation }
  | { id: number; error: string };

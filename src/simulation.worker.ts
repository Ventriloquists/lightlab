import { simulate } from './physics';
import type { SimulationRequest, SimulationResponse } from './types';

self.onmessage = (event: MessageEvent<SimulationRequest>) => {
  const { id, settings, weather, timestamp } = event.data;
  try {
    const result = simulate(settings, weather, timestamp);
    const response: SimulationResponse = { id, result };
    self.postMessage(response, { transfer: [result.atlas.buffer] });
  } catch (error) {
    const response: SimulationResponse = { id, error: error instanceof Error ? error.message : String(error) };
    self.postMessage(response);
  }
};

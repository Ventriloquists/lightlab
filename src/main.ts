import './style.css';
import { RoomRenderer } from './renderer';
import { eyeView } from './adaptation';
import type { AdaptationReading } from './adaptation';
import { dateFromDay, dayOfYear, localTimestamp, wrap } from './solar';
import { interpolateWeather, loadWeather } from './weather';
import type { WeatherData } from './weather';
import type { Settings, Simulation, SimulationRequest, SimulationResponse, WeatherSample } from './types';

const cities = [
  { name: 'Rotterdam, Netherlands', latitude: 51.9225, longitude: 4.47917, timezone: 'Europe/Amsterdam' },
  { name: 'New York, United States', latitude: 40.7128, longitude: -74.006, timezone: 'America/New_York' },
  { name: 'Singapore', latitude: 1.3521, longitude: 103.8198, timezone: 'Asia/Singapore' },
  { name: 'Sydney, Australia', latitude: -33.8688, longitude: 151.2093, timezone: 'Australia/Sydney' },
  { name: 'Tokyo, Japan', latitude: 35.6762, longitude: 139.6503, timezone: 'Asia/Tokyo' },
  { name: 'Reykjavík, Iceland', latitude: 64.1466, longitude: -21.9426, timezone: 'Atlantic/Reykjavik' },
];

const settings: Settings = {
  latitude: 51.9225, longitude: 4.47917, timezone: 'Europe/Amsterdam',
  date: '2025-06-21', hour: 14, orientation: 180, leftWindow: false, rightWindow: false, backWindow: false, size: 6, height: 3,
  transmittance: 0.65, wallReflectance: 0.7, floorReflectance: 0.25,
  ceilingReflectance: 0.8, groundReflectance: 0.2, obstruction: 0,
  monitorNits: 400, tvNits: 600,
};

const sunIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>`;
const arrowIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m7 17 10-10M7 7h10v10"/></svg>`;

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <header class="masthead">
    <a class="brand" href="./" aria-label="Daylight Lab home"><span class="brand-icon">${sunIcon}</span>daylight<span class="brand-light">lab</span><span class="beta">EXPLORER</span></a>
    <div class="masthead-note">A room, in a different light.</div>
    <button class="text-button" id="about-button">Behind the simulation ${arrowIcon}</button>
  </header>
  <main>
    <aside class="controls" aria-label="Simulation controls">
      <div class="eyebrow"><span class="small-line"></span> SET THE SCENE</div>
      <h1>Follow the light.</h1>
      <p class="intro">One room. One window front.<br>A different feeling in every direction.</p>

      <section class="control-section location-section" id="location-section">
        <div class="section-title"><span class="section-number">01</span><h2>Location</h2><span class="tiny-tag">EARTH</span></div>
        <label class="sr-only" for="place">Place on earth</label>
        <select id="place">${cities.map((city, i) => `<option value="${i}">${city.name}</option>`).join('')}<option value="custom">Custom coordinates</option></select>
        <div class="location-meta"><span id="coordinates">51.9225° N · 4.4792° E</span><span id="zone-short">CEST</span></div>
        <form id="custom-location" hidden>
          <div class="two-fields">
            <label>Latitude<input id="latitude" type="number" min="-90" max="90" step="any" value="51.9225" required></label>
            <label>Longitude<input id="longitude" type="number" min="-180" max="180" step="any" value="4.47917" required></label>
          </div>
          <label>IANA time zone<input id="timezone" value="Europe/Amsterdam" placeholder="Europe/Amsterdam" required></label>
          <button type="submit" class="apply-button">Apply location ${arrowIcon}</button>
        </form>
      </section>

      <section class="control-section">
        <div class="section-title"><span class="section-number">02</span><h2>Window orientation</h2></div>
        <div class="orientation-layout">
          <div class="compass" aria-hidden="true">
            <span class="compass-n">N</span><span class="compass-e">E</span><span class="compass-s">S</span><span class="compass-w">W</span>
            <div class="compass-ring"></div><div class="compass-cross"></div>
            <div class="compass-needle" id="compass-needle"><i></i></div>
            <div class="compass-center"></div>
          </div>
          <div class="orientation-value"><div><output id="orientation-value" for="orientation">180</output><span>°</span></div><span id="orientation-name">South-facing</span><small>Outward from the glass</small></div>
        </div>
        <label class="sr-only" for="orientation">Window orientation in degrees clockwise from north</label>
        <input id="orientation" type="range" min="0" max="360" step="1" value="180">
        <div class="cardinal-buttons" role="group" aria-label="Preset window orientations">
          ${['North', 'East', 'South', 'West', 'North'].map((name, i) => `<button data-orientation="${i * 90}" aria-label="${name}, ${i * 90} degrees">${name[0]}</button>`).join('')}
        </div>
        <fieldset class="window-toggles">
          <legend>Additional windows</legend>
          ${[['leftWindow', 'Left'], ['rightWindow', 'Right'], ['backWindow', 'Back']].map(([id, label]) =>
            `<input class="window-toggle" id="${id}" type="checkbox"><label for="${id}">${label}</label>`).join('')}
        </fieldset>
      </section>

      <section class="control-section">
        <div class="section-title"><span class="section-number">03</span><h2>Moment in time</h2><span class="tiny-tag">HISTORICAL</span></div>
        <div class="label-row"><label for="time">Local time</label><output class="time-value" id="time-value" for="time">14:00</output></div>
        <input id="time" type="range" min="0" max="23.75" step="0.25" value="14">
        <div class="range-ticks"><span>00:00</span><span>12:00</span><span>23:45</span></div>
        <div class="date-fields"><label for="date">Date<input id="date" type="date" min="1941-01-01" value="2025-06-21"></label><div><span class="field-label">Day of year</span><output id="day-value" for="day">172 / 365</output></div></div>
        <label class="sr-only" for="day">Day of year</label><input id="day" type="range" min="1" max="365" step="1" value="172">
        <div class="range-ticks"><span>JAN</span><span>JUN</span><span>DEC</span></div>
      </section>

      <section class="control-section screen-controls">
        <div class="section-title"><span class="section-number">04</span><h2>Desk & screens</h2><span class="tiny-tag">LIGHT SOURCES</span></div>
        ${[
          ['monitorNits', '27-inch desk monitor', 400, 'monitor-lux'],
          ['tvNits', '65-inch wall TV', 600, 'tv-lux'],
        ].map(([id, label, value, reading]) => `<div class="material-control">
          <div class="label-row"><label for="${id}">${label}</label><output id="${id}-value" for="${id}">${value} nits</output></div>
          <input id="${id}" type="range" min="0" max="1000" step="1" value="${value}" aria-describedby="screen-brightness-note">
          <div class="range-ticks"><span>OFF</span><span>SDR · 100–300</span><span>HDR · 1,000</span></div>
          <p class="screen-contribution">At room center <output id="${reading}">—</output></p>
        </div>`).join('')}
        <div class="screen-view-buttons"><button id="look-desk">Look at desk ${arrowIcon}</button><button id="look-tv">Look at TV ${arrowIcon}</button></div>
        <p class="detail-note" id="screen-brightness-note">1 nit = 1 cd/m², not 1 lux. Uniform white screens; readings include their direct and reflected light. 1,000 nits is an HDR peak reference, not a sustained-output guarantee.</p>
      </section>

      <details class="advanced">
        <summary><span class="section-number">05</span><span>Room & materials</span><span class="plus">+</span></summary>
        <p class="detail-note">A square high-rise room with a desk by the floor-to-ceiling window and a TV on the opposite wall. Unobstructed exterior horizon by default.</p>
        <div class="two-fields">
          <label>Room side · m<input id="size" type="number" min="3" max="12" step="0.5" value="6"></label>
          <label>Room height · m<input id="height" type="number" min="2.4" max="5" step="0.1" value="3"></label>
        </div>
        ${[
          ['transmittance', 'Glass transmission', 0.65, 0, 0.9],
          ['wallReflectance', 'Wall reflectance', 0.7, 0, 0.9],
          ['floorReflectance', 'Floor reflectance', 0.25, 0, 0.9],
          ['ceilingReflectance', 'Ceiling reflectance', 0.8, 0, 0.9],
          ['groundReflectance', 'Ground albedo', 0.2, 0, 0.9],
          ['obstruction', 'Surrounding skyline', 0, 0, 60],
        ].map(([id, label, value, min, max]) => `<div class="material-control"><div class="label-row"><label for="${id}">${label}</label><output id="${id}-value" for="${id}">${id === 'obstruction' ? `${value}°` : `${Math.round(Number(value) * 100)}%`}</output></div><input id="${id}" type="range" min="${min}" max="${max}" step="${id === 'obstruction' ? 1 : 0.01}" value="${value}"></div>`).join('')}
        <p class="detail-note">Skyline is a uniform, opaque elevation mask. It also hides ground reflections when above 0°.</p>
      </details>
      <div class="data-source"><span class="status-dot" id="source-dot"></span><div><strong id="source-title">Loading historical weather</strong><span>ERA5 via Open-Meteo · not live weather</span></div></div>
    </aside>

    <div class="workspace" id="workspace">
      <section class="scene-card" id="scene-card" aria-label="Interactive room visualizer">
        <div class="scene-toolbar"><div class="scene-title"><span class="live-dot"></span> THE ROOM <span class="toolbar-divider">/</span><span id="room-dimensions">6 × 6 × 3 m</span></div><div class="view-tabs" role="group" aria-label="Visualization mode"><button class="selected" id="daylight-view" aria-pressed="true">Light view</button><button id="lux-view" aria-pressed="false">Lux map</button></div></div>
        <div class="adaptation-controls">
          <label class="adaptation-toggle"><input id="eye-adaptation" type="checkbox" disabled> Eye adaptation <span>APPROXIMATION</span></label>
          <label class="sr-only" for="eye-position">Seated viewing position</label>
          <select id="eye-position" disabled><option value="desk">Desk · 0.65 m</option><option value="tv">TV · 2.50 m</option></select>
          <button id="settle-adaptation" disabled>Settle now</button>
        </div>
        <div class="viewport-shell">
          <div id="viewport"></div>
          <div class="viewport-top"><span class="scene-badge" id="scene-orientation">SOUTH-FACING · 180°</span><span class="scene-badge" id="scene-time">21 JUN 2025 / 14:00</span></div>
          <div class="viewport-status" id="viewport-status" role="status"><span class="spinner"></span><span id="status-message">Loading real weather…</span><button id="retry" hidden>Try again</button></div>
          <div class="sun-readout"><span class="sun-symbol">${sunIcon}</span><div><span id="sun-altitude">—</span><small id="sun-azimuth">Solar position</small></div></div>
          <div class="viewport-bottom"><span class="drag-hint"><span>↔</span> Drag to look around <i>·</i> <span id="camera-location">Camera fixed at center</span></span><button class="reset-button" id="reset-view" title="Face the window again" aria-label="Reset camera view">↺</button></div>
          <div class="heat-legend" id="heat-legend" hidden><span>Surface illuminance · lux (log)</span><div></div><p><span>0</span><span>100</span><span>50,000+</span></p></div>
        </div>
        <div class="scene-footer"><div><span class="small-dot"></span><span id="weather-description">Preparing daylight model</span></div><label class="exposure-control" for="exposure">${sunIcon}<span id="exposure-label">Exposure</span><input id="exposure" type="range" min="-3" max="3" step="0.25" value="0"><output id="exposure-value">0 EV</output></label></div>
        <div class="adaptation-readout" id="adaptation-readout" hidden>
          <div class="adaptation-metrics"><div><span>Visible scene · target</span><output id="adaptation-target" aria-live="off">—</output></div><div><span>Current adapted level</span><output id="adaptation-current" aria-live="off">—</output></div><div><span>Automatic exposure</span><output id="adaptation-exposure" aria-live="off">—</output></div></div>
          <p id="adaptation-status" role="status">Waiting for the scene</p>
          <p class="detail-note" id="eye-position-note">Seated eye height 1.20 m. Room lux readings below remain on the 0.8 m workplane, not at the eyes.</p>
        </div>
        <details class="adaptation-explainer"><summary>Why eye adaptation? How does this work?</summary>
          <p>A monitor with a bright window behind it and a TV against a darker wall can look different even at the same nits. Vision adjusts to the luminance reaching the eyes from the surrounding scene; a room-center lux reading alone cannot describe this.</p>
          <p>This optional mode places the camera at seated eye height in front of either screen. A fixed 90° field follows your gaze and meters physical luminance before exposure, using a center-weighted logarithmic average. Exposure then follows that level gradually: faster toward brightness, slower toward darkness. Switching screens retains the current adaptation; <strong>Settle now</strong> skips the wait.</p>
          <p>The 0.8 s bright / 8 s dim time constants and global exposure curve are illustrative, not a calibrated model of your eyes. Pupil changes, local retinal adaptation, afterimages, glare, color/acuity loss and full dark adaptation over minutes are not simulated. Neither lux readings nor the lux map change because of adaptation. Disable the mode to return to the center camera and your fixed exposure.</p>
        </details>
      </section>

      <section class="measurements" aria-label="Estimated daylight and screen readings" aria-busy="true">
        <div class="readings-heading"><div class="eyebrow">LIGHT, MEASURED</div><span>Horizontal workplane · 0.8 m above floor</span><span class="estimate-tag">MODEL ESTIMATE</span></div>
        <div class="metric-grid">
          <article class="metric primary"><span class="metric-label">At the room center ${arrowIcon}</span><div class="metric-number"><strong id="center-lux">—</strong><span>lux</span></div><span class="metric-note" id="center-note">Daylight + screen illuminance</span></article>
          <article class="metric"><span class="metric-label">Room average</span><div class="metric-number"><strong id="average-lux">—</strong><span>lux</span></div><span class="metric-note" id="range-note">225 sample points</span></article>
          <article class="metric"><span class="metric-label">Direct sunlight</span><div class="metric-number"><strong id="sunlit-percent">—</strong><span>%</span></div><span class="metric-note">of sampled workplane in sun</span></article>
        </div>
      </section>

      <section class="comparison-card" aria-label="Compare window orientations">
        <div class="comparison-intro"><div class="eyebrow">A CHANGE OF PERSPECTIVE</div><h2>Same room.<br>Different direction.</h2><p>Center lux at this exact moment.<br>Everything else stays the same.</p></div>
        <div class="comparison-chart" id="comparison-chart">
          ${['North', 'East', 'South', 'West'].map((name, i) => `<button class="comparison-row" data-compare="${i * 90}" aria-label="Face ${name.toLowerCase()}"><span class="comparison-direction">${name}<small>${i * 90}°</small></span><span class="bar-track"><span class="bar-fill" id="bar-${i * 90}"></span></span><span class="bar-value" id="compare-${i * 90}">—</span></button>`).join('')}
          <div class="chart-footnote">Click a direction to explore <span id="chart-display-note">Same exposure & screen output</span></div>
        </div>
      </section>
      <footer class="workspace-footer"><span>Real weather. Calculated daylight. A little more perspective.</span><button class="text-button" id="method-button">Model & limitations ${arrowIcon}</button></footer>
      <div class="error-banner" id="error-banner" role="alert" hidden></div>
    </div>
  </main>
  <dialog id="method-dialog">
    <div class="dialog-heading"><div><div class="eyebrow">UNDER THE SURFACE</div><h2>Physics, not a brightness slider.</h2></div><button id="close-dialog" aria-label="Close model details">×</button></div>
    <p>Indoor lux values are <strong>physically based estimates, not measured or certified results</strong>. Hourly weather cannot reproduce every passing cloud, glazing product, or nearby building.</p>
    <h3>From weather to your room</h3>
    <ol><li><strong>Real historical weather.</strong> ERA5 reanalysis provides direct-normal and diffuse-horizontal irradiance, dew point, and cloud cover. These are gridded model data, not a lux sensor at this building.</li>
    <li><strong>Sun & sky.</strong> NOAA solar geometry and Perez luminous efficacy convert W/m² into lux. A normalized Perez all-weather sky distributes diffuse luminance. No fixed W-to-lux multiplier.</li>
    <li><strong>Through the glass.</strong> Solid-angle aperture integration, angle-dependent double-pane Fresnel approximation, frame occlusion, and exact directional sunlight intersection.</li>
    <li><strong>Around the room.</strong> Room and furniture patches exchange diffuse light until radiosity converges. A 15 × 15 virtual workplane grid measures combined daylight and screen light at 0.8 m, excluding samples inside furniture. The default camera stays at the geometric room center; eye-adaptation mode explicitly moves it to a seated viewing position.</li>
    <li><strong>Emissive displays.</strong> A 27-inch monitor faces into the room from the desk, and a 65-inch TV faces it from the opposite wall. Sliders set uniform white luminance in nits (cd/m²), from off to 1,000 nits. Rectangular Lambertian area-source integration calculates lux using area, distance, receiver angle and furniture occlusion, including diffuse bounces. These are idealized white fields, not HDR video or a certified DisplayHDR model.</li></ol>
    <h3>What is approximate?</h3>
    <p>Finite aperture, screen and radiosity grids, generic glazing, opaque black skyline masking, Lambertian materials and an infinite ground plane. The desk, legs, stand and display housings cast shadows and reflect diffuse light; their materials are fixed approximations. The exterior assumes a high-rise above local clutter; absolute floor height is not modeled. No other furniture, neighboring geometry, curtains, glossy screen reflections, other artificial lights, twilight, or glare certification. Interior lux is not EN 17037 or Radiance-validated.</p>
    <p>Open-Meteo’s instantaneous radiation estimates are derived from hourly averages, then linearly interpolated between hours. Time uses your chosen IANA zone with daylight saving; repeated autumn hours use the first occurrence. Dates and location changes require internet; the default Rotterdam day is bundled real data.</p>
    <h3>Reading the image</h3>
    <p>Exposure and illustrative surface colors affect the image only, never calculated lux. The lux map shows <strong>incident surface illuminance</strong> on the room and furniture, not a screen’s emitted nits; the numbers below use the horizontal <strong>workplane</strong>. Values above 50,000 lux saturate the map. Readings include daylight and both screens. At night, only the screens illuminate the room; set both to zero to switch them off. Real HDR1000 displays may reach 1,000 nits only on small highlights, not a sustained full-white field. Your browser display is tone-mapped, not calibrated to emit the selected nits.</p>
    <h3>Eye adaptation: why and how</h3>
    <p>The same screen luminance can look dim against a bright window and bright against a dim wall. Optional eye adaptation uses a 64 × 64 physical-luminance pass through the same room shader, covering a fixed 90° × 90° gaze-centered field independent of browser dimensions. It excludes illustrative color, exposure and heatmap colors. A center- and solid-angle-weighted geometric mean sets the adaptation target in cd/m², not lux.</p>
    <p>The observer is 0.65 m in front of the monitor or 2.50 m in front of the TV, with eye height 1.20 m. TV distance shortens in small rooms to avoid furniture; the actual distance is shown. Log-luminance follows an asymmetric exponential response (0.8 s toward brighter, 8 s toward dimmer). The adapted level maps to 18% linear display output, with exposure capped at ±10 EV. On entry, adaptation starts from the previous center view; it persists when changing gaze, screen or lighting. Pending weather and hidden tabs pause it. Settle now applies the target immediately.</p>
    <p>This is a perception-inspired <strong>global exposure approximation</strong>, not the full Ferwerda/Pattanaik model, a medical simulation or a discomfort/glare prediction. It does not simulate local retinal adaptation, pupil diameter, afterimages, visual acuity or rod/cone transitions. The meter floor is 0.0001 cd/m²; tiny bright sources may be missed at this resolution. Your own display and surroundings also affect what you see.</p>
    <p class="dialog-sources">Adaptation background: <a href="https://doi.org/10.1145/237170.237262" target="_blank" rel="noreferrer">Ferwerda et al. (1996)</a> · <a href="https://doi.org/10.1145/344779.344810" target="_blank" rel="noreferrer">Pattanaik et al. (2000)</a>. The simplified parameters above are this app’s illustrative choices.</p>
    <p class="dialog-sources">Sources: <a href="https://open-meteo.com/en/docs/historical-weather-api" target="_blank" rel="noreferrer">Open-Meteo / ERA5</a> · <a href="https://gml.noaa.gov/grad/solcalc/calcdetails.html" target="_blank" rel="noreferrer">NOAA solar equations</a> · <a href="https://doi.org/10.1016/0038-092X(90)90055-H" target="_blank" rel="noreferrer">Perez 1990</a> · <a href="https://doi.org/10.1016/0038-092X(93)90017-I" target="_blank" rel="noreferrer">Perez 1993</a></p>
    <p class="detail-note">Weather: Open-Meteo, CC BY 4.0, using Copernicus Climate Change Service ERA5 information. Cloud percentage is reported, not applied as a second dimming factor.</p>
  </dialog>
`;

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing interface element: ${id}`);
  return found as T;
}
const input = (id: string) => element<HTMLInputElement>(id);
const text = (id: string, value: string) => { element(id).textContent = value; };
const formatLux = (value: number) => value < 10 && value > 0 ? value.toFixed(1) : Math.round(value).toLocaleString('en-GB');
const compassName = (degrees: number) => ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'][Math.round(degrees / 45) % 8];
const clock = () => `${String(Math.floor(settings.hour)).padStart(2, '0')}:${String(Math.round(settings.hour % 1 * 60)).padStart(2, '0')}`;
const luminanceLabel = (value: number) => value <= 0.00010001 ? '≤0.0001 cd/m²'
  : `${value.toLocaleString('en-GB', { maximumSignificantDigits: 3 })} cd/m²`;

const mobileLayout = window.matchMedia('(max-width: 800px)');
function placeScene() {
  if (mobileLayout.matches) {
    element('location-section').before(element('scene-card'));
  } else {
    element('workspace').prepend(element('scene-card'));
  }
}
mobileLayout.addEventListener('change', placeScene);
placeScene();

function showAdaptation(reading: AdaptationReading) {
  input('eye-adaptation').checked = reading.enabled;
  input('eye-adaptation').disabled = !reading.ready && !reading.enabled;
  element<HTMLSelectElement>('eye-position').value = reading.position;
  element<HTMLSelectElement>('eye-position').disabled = !reading.enabled || !reading.ready;
  element<HTMLButtonElement>('settle-adaptation').disabled = !reading.enabled || !reading.ready || Boolean(reading.error);
  element('adaptation-readout').hidden = !reading.enabled;
  input('exposure').disabled = reading.enabled;
  text('exposure-label', reading.enabled ? 'Manual (paused)' : 'Exposure');
  text('camera-location', reading.enabled ? `Seated at ${reading.position === 'desk' ? 'desk' : 'TV'}` : 'Camera fixed at center');
  element('reset-view').title = reading.enabled ? 'Face the selected screen again' : 'Face the window again';
  text('chart-display-note', reading.enabled ? 'Lux values independent of view' : 'Same exposure & screen output');
  const valid = reading.ready && !reading.error;
  text('adaptation-target', valid ? luminanceLabel(reading.target) : '—');
  text('adaptation-current', valid ? luminanceLabel(reading.adapted) : '—');
  text('adaptation-exposure', valid ? `${reading.exposure >= 0 ? '+' : ''}${reading.exposure.toFixed(2)} EV` : '—');
  text('eye-position-note', `${reading.position === 'desk' ? 'Desk' : 'TV'} · ${reading.distance.toFixed(2)} m from screen · eye height 1.20 m. Lux readings below remain on the 0.8 m workplane, not at the eyes.`);
  text('adaptation-status', reading.error ? `Adaptation unavailable: ${reading.error}. Switch the mode off and on to retry.`
    : !reading.ready ? 'Paused · waiting for updated scene'
    : `${reading.settled ? 'Settled' : reading.target > reading.adapted ? 'Adjusting to brighter surroundings' : 'Adjusting to dimmer surroundings'}${reading.limited ? ' · display exposure capped at ±10 EV' : ''}`);
}

let renderer: RoomRenderer | undefined;
let rendererError = '';
try {
  renderer = new RoomRenderer(element('viewport'), showAdaptation);
} catch (error) {
  rendererError = `3D view unavailable: ${error instanceof Error ? error.message : String(error)}. WebGL2 is required.`;
  console.error(error);
}

const worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' });
let weather: WeatherData | undefined;
let weatherError: string | undefined;
let latestId = 0;
let workerBusy = false;
let workerFailed = false;
let pending: SimulationRequest | undefined;
let calculationTimer: ReturnType<typeof setTimeout>;
let weatherTimer: ReturnType<typeof setTimeout>;
let weatherController: AbortController | undefined;
const submitted = new Map<number, { settings: Settings; weather: WeatherSample }>();

function updateLabels() {
  const bearing = input('orientation').valueAsNumber;
  const facing = `${compassName(bearing)}-facing`;
  text('orientation-value', String(bearing));
  text('orientation-name', facing);
  input('orientation').setAttribute('aria-valuetext', `${bearing}°, ${facing}`);
  element('compass-needle').style.transform = `rotate(${bearing}deg)`;
  text('scene-orientation', `${facing.toUpperCase()} · ${bearing}°`);
  text('time-value', clock());
  text('scene-time', `${new Date(`${settings.date}T12:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase()} / ${clock()}`);
  const year = Number(settings.date.slice(0, 4));
  const days = dayOfYear(`${year}-12-31`);
  input('day').max = String(days);
  input('day').value = String(dayOfYear(settings.date));
  text('day-value', `${dayOfYear(settings.date)} / ${days}`);
  text('coordinates', `${Math.abs(settings.latitude).toFixed(4)}° ${settings.latitude >= 0 ? 'N' : 'S'} · ${Math.abs(settings.longitude).toFixed(4)}° ${settings.longitude >= 0 ? 'E' : 'W'}`);
  text('room-dimensions', `${settings.size} × ${settings.size} × ${settings.height} m`);
  element<HTMLSelectElement>('eye-position').options[1].textContent = `TV · ${eyeView('tv', settings.size).distance.toFixed(2)} m`;
  document.querySelectorAll<HTMLButtonElement>('[data-orientation], [data-compare]').forEach(button => {
    const active = button.dataset.orientation !== undefined
      ? Number(button.dataset.orientation) === bearing : Number(button.dataset.compare) === settings.orientation;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll<HTMLInputElement>('input[type=range]').forEach(range => {
    const fill = (Number(range.value) - Number(range.min)) / (Number(range.max) - Number(range.min)) * 100;
    range.style.setProperty('--fill', `${fill}%`);
  });
}

function markBusy(message: string) {
  renderer?.setSimulationPending();
  element('viewport-status').hidden = false;
  element('viewport-status').classList.remove('failed');
  element('viewport').classList.add('pending');
  element('retry').hidden = true;
  text('status-message', message);
  document.querySelector('.measurements')!.setAttribute('aria-busy', 'true');
  for (const id of ['center-lux', 'average-lux', 'sunlit-percent', 'sun-altitude', 'monitor-lux', 'tv-lux']) text(id, '—');
  text('center-note', 'Calculating daylight & screens');
  text('range-note', '15 × 15 workplane grid');
  text('sun-azimuth', 'Solar position');
  text('weather-description', message);
  for (const direction of [0, 90, 180, 270]) {
    text(`compare-${direction}`, '—');
    element(`bar-${direction}`).style.width = '0%';
  }
  element('error-banner').hidden = true;
}

function showError(message: string) {
  console.error(message);
  element('viewport-status').hidden = false;
  element('viewport-status').classList.add('failed');
  element('viewport').classList.add('pending');
  text('status-message', message);
  element('retry').hidden = workerFailed;
  text('error-banner', message);
  element('error-banner').hidden = false;
  document.querySelector('.measurements')!.setAttribute('aria-busy', 'false');
  text('source-title', weather ? 'Historical data loaded · simulation unavailable' : 'Weather unavailable');
  element('source-dot').classList.add('offline');
}

function present(result: Simulation, snapshot: Settings, sample: WeatherSample) {
  renderer?.update(result, snapshot);
  element('viewport-status').hidden = true;
  element('viewport').classList.remove('pending');
  document.querySelector('.measurements')!.setAttribute('aria-busy', 'false');
  text('center-lux', formatLux(result.center.total));
  text('average-lux', formatLux(result.average));
  text('sunlit-percent', String(Math.round(result.sunlit * 100)));
  text('center-note', `${formatLux(result.center.total - result.center.screens)} daylight + ${formatLux(result.center.screens)} screens`);
  element('center-note').title = `${formatLux(result.center.direct)} direct sun; ${formatLux(result.center.diffuse)} sky; ${formatLux(result.center.reflected)} reflected daylight; ${formatLux(result.center.screens)} screens including reflections`;
  text('monitor-lux', `+${formatLux(result.screenLux.monitor)} lux`);
  text('tv-lux', `+${formatLux(result.screenLux.tv)} lux`);
  text('range-note', `${formatLux(result.minimum)}–${formatLux(result.maximum)} lux · ${result.sampleCount} points`);
  text('sun-altitude', result.solar.altitude > 0 ? `${result.solar.altitude.toFixed(1)}° sun altitude` : 'Sun below horizon');
  text('sun-azimuth', `${Math.round(result.solar.azimuth)}° azimuth · ${compassName(result.solar.azimuth)}`);
  text('weather-description', `${Math.round(sample.cloud)}% cloud · ${Math.round(sample.dni)} W/m² direct normal · ${Math.round(sample.dhi)} W/m² diffuse`);
  const maximum = Math.max(1, ...result.comparisons.map(item => item.lux));
  for (const comparison of result.comparisons) {
    element(`bar-${comparison.orientation}`).style.width = `${comparison.lux / maximum * 100}%`;
    text(`compare-${comparison.orientation}`, `${formatLux(comparison.lux)} lx`);
  }
  text('source-title', weather?.bundled ? 'Real weather · saved Rotterdam sample' : 'Real weather · historical ERA5');
  element('source-dot').classList.remove('offline');
  const stamp = localTimestamp(snapshot.date, snapshot.hour, snapshot.timezone);
  text('zone-short', new Intl.DateTimeFormat('en-GB', { timeZone: snapshot.timezone, timeZoneName: 'short' })
    .formatToParts(stamp).find(part => part.type === 'timeZoneName')?.value ?? snapshot.timezone);
  element('zone-short').title = snapshot.timezone;
  if (weather) element('source-title').title = `ERA5 grid: ${weather.latitude.toFixed(2)}, ${weather.longitude.toFixed(2)}. Calculation: ${Math.round(result.elapsed)} ms.`;
  if (rendererError) {
    element('viewport-status').hidden = false;
    element('viewport-status').classList.add('failed');
    text('status-message', rendererError);
    element('retry').hidden = true;
  }
}

function dispatch(request: SimulationRequest) {
  workerBusy = true;
  submitted.set(request.id, { settings: request.settings, weather: request.weather });
  worker.postMessage(request);
}

worker.onmessage = (event: MessageEvent<SimulationResponse>) => {
  workerBusy = false;
  const response = event.data;
  const snapshot = submitted.get(response.id);
  submitted.delete(response.id);
  if (response.id === latestId && snapshot) {
    if ('error' in response) showError(response.error);
    else present(response.result, snapshot.settings, snapshot.weather);
  }
  if (pending) {
    const next = pending;
    pending = undefined;
    if (next.id === latestId) dispatch(next);
  }
};
worker.onerror = event => {
  latestId++;
  workerFailed = true;
  workerBusy = false;
  pending = undefined;
  submitted.clear();
  markBusy('Simulation stopped');
  showError(`The daylight worker stopped: ${event.message}. Reload the page to retry.`);
};

function scheduleSimulation() {
  const id = ++latestId;
  clearTimeout(calculationTimer);
  pending = undefined;
  updateLabels();
  markBusy(weather ? 'Calculating daylight & screens…' : 'Loading real weather…');
  for (const field of ['date', 'size', 'height']) {
    if (!input(field).value || !input(field).checkValidity()) {
      showError(`Correct the invalid ${field} before calculating daylight.`);
      return;
    }
  }
  if (workerFailed) {
    showError('The daylight worker is unavailable. Reload the page to retry.');
    return;
  }
  if (!weather) {
    if (weatherError) showError(weatherError);
    return;
  }
  calculationTimer = setTimeout(() => {
    try {
      const timestamp = localTimestamp(settings.date, settings.hour, settings.timezone);
      const sample = interpolateWeather(weather!, timestamp);
      const request: SimulationRequest = { id, settings: { ...settings }, weather: sample, timestamp };
      if (workerBusy) pending = request;
      else dispatch(request);
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  }, 70);
}

function refreshWeather(delay = 0) {
  weatherController?.abort();
  clearTimeout(weatherTimer);
  weather = undefined;
  weatherError = undefined;
  scheduleSimulation();
  text('source-title', 'Loading historical weather');
  weatherTimer = setTimeout(async () => {
    const controller = new AbortController();
    weatherController = controller;
    const timeout = setTimeout(() => controller.abort(new Error('Weather request timed out. Check your connection and try again.')), 20000);
    try {
      const data = await loadWeather({ ...settings }, controller.signal);
      if (controller !== weatherController) return;
      weather = data;
      scheduleSimulation();
    } catch (error) {
      if (controller !== weatherController || (controller.signal.aborted && controller.signal.reason?.name === 'AbortError')) return;
      weatherError = error instanceof Error ? error.message : String(error);
      showError(weatherError);
    } finally {
      clearTimeout(timeout);
    }
  }, delay);
}

function updateOrientation() {
  settings.orientation = wrap(input('orientation').valueAsNumber);
  scheduleSimulation();
}
input('orientation').addEventListener('input', updateOrientation);
for (const key of ['leftWindow', 'rightWindow', 'backWindow'] as const) {
  input(key).addEventListener('change', () => { settings[key] = input(key).checked; scheduleSimulation(); });
}
document.querySelectorAll<HTMLButtonElement>('[data-orientation], [data-compare]').forEach(button => {
  button.addEventListener('click', () => {
    input('orientation').value = (button.dataset.orientation ?? button.dataset.compare)!;
    updateOrientation();
  });
});
input('time').addEventListener('input', () => { settings.hour = Number(input('time').value); scheduleSimulation(); });
input('date').max = `${new Date().getFullYear() - 1}-12-31`;
input('date').addEventListener('change', () => {
  if (!input('date').value || !input('date').checkValidity()) {
    latestId++;
    markBusy('Invalid date');
    showError('Choose a complete historical date within the available range.');
    return;
  }
  settings.date = input('date').value;
  refreshWeather();
});
input('day').addEventListener('input', () => {
  settings.date = dateFromDay(Number(settings.date.slice(0, 4)), Number(input('day').value));
  input('date').value = settings.date;
  refreshWeather(350);
});
element<HTMLSelectElement>('place').addEventListener('change', () => {
  const place = element<HTMLSelectElement>('place').value;
  element('custom-location').hidden = place !== 'custom';
  if (place === 'custom') return;
  const city = cities[Number(place)];
  settings.latitude = city.latitude;
  settings.longitude = city.longitude;
  settings.timezone = city.timezone;
  input('latitude').value = String(city.latitude);
  input('longitude').value = String(city.longitude);
  input('timezone').value = city.timezone;
  refreshWeather();
});
element<HTMLFormElement>('custom-location').addEventListener('submit', event => {
  event.preventDefault();
  const timezone = input('timezone').value.trim();
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
  } catch {
    text('error-banner', 'Enter a valid IANA time zone, for example Europe/Amsterdam or America/New_York.');
    element('error-banner').hidden = false;
    return;
  }
  settings.latitude = Number(input('latitude').value);
  settings.longitude = Number(input('longitude').value);
  settings.timezone = timezone;
  refreshWeather();
});
for (const key of ['size', 'height'] as const) {
  input(key).addEventListener('change', () => {
    if (!input(key).value || !input(key).checkValidity()) {
      latestId++;
      markBusy('Invalid room dimensions');
      showError(`Enter a valid room ${key} between ${input(key).min} and ${input(key).max} m.`);
      return;
    }
    settings[key] = Number(input(key).value);
    scheduleSimulation();
  });
}
for (const key of ['transmittance', 'wallReflectance', 'floorReflectance', 'ceilingReflectance', 'groundReflectance', 'obstruction'] as const) {
  input(key).addEventListener('input', () => {
    settings[key] = Number(input(key).value);
    text(`${key}-value`, key === 'obstruction' ? `${settings[key]}°` : `${Math.round(settings[key] * 100)}%`);
    scheduleSimulation();
  });
}
for (const key of ['monitorNits', 'tvNits'] as const) {
  input(key).addEventListener('input', () => {
    settings[key] = Number(input(key).value);
    text(`${key}-value`, settings[key] === 0 ? 'Off · 0 nits' : `${settings[key].toLocaleString('en-GB')} ${settings[key] === 1 ? 'nit' : 'nits'}`);
    scheduleSimulation();
  });
}
input('exposure').addEventListener('input', () => {
  const exposure = Number(input('exposure').value);
  renderer?.setExposure(exposure);
  text('exposure-value', `${exposure > 0 ? '+' : ''}${exposure} EV`);
  updateLabels();
});
for (const id of ['daylight-view', 'lux-view']) {
  element(id).addEventListener('click', () => {
    const heatmap = id === 'lux-view';
    renderer?.setHeatmap(heatmap);
    element('heat-legend').hidden = !heatmap;
    for (const tab of ['daylight-view', 'lux-view']) {
      element(tab).classList.toggle('selected', tab === id);
      element(tab).setAttribute('aria-pressed', String(tab === id));
    }
  });
}
element('reset-view').addEventListener('click', () => renderer?.resetView());
element('look-desk').addEventListener('click', () => renderer?.lookAtDesk());
element('look-tv').addEventListener('click', () => renderer?.lookAtTv());
input('eye-adaptation').addEventListener('change', () => renderer?.setEyeAdaptation(input('eye-adaptation').checked));
element<HTMLSelectElement>('eye-position').addEventListener('change', () => {
  const position = element<HTMLSelectElement>('eye-position').value;
  if (position === 'desk' || position === 'tv') renderer?.setEyePosition(position);
});
element('settle-adaptation').addEventListener('click', () => renderer?.settleAdaptation());
element('retry').addEventListener('click', () => weather ? scheduleSimulation() : refreshWeather());
const dialog = element<HTMLDialogElement>('method-dialog');
for (const id of ['about-button', 'method-button']) element(id).addEventListener('click', () => dialog.showModal());
element('close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  clearTimeout(calculationTimer);
  clearTimeout(weatherTimer);
  weatherController?.abort();
  worker.terminate();
  renderer?.dispose();
});
refreshWeather();

# Daylight Lab

A Vite + TypeScript + Three.js daylight explorer. One square, empty high-rise room, one floor-to-ceiling window wall, and a camera fixed at the room's **geometric center**. Drag or use arrow keys to look around without moving.

## Run

Requires Node.js 22.12+, 24+, or 26+.

```sh
npm install
npm run dev
```

```sh
npm test
npm run build
npm run preview
```

Open the localhost URL printed by Vite. WebGL2 and Web Workers are required. The server binds to loopback, not the public network.

## Explore

- Window azimuth: 0° north, 90° east, 180° south, 270° west; measured **outward** from the glass.
- Local time, historical calendar date and day of year, including leap years.
- Rotterdam by default; city presets or any latitude/longitude with an explicit IANA time zone.
- Square-room dimensions, glazing visible transmittance, wall/floor/ceiling reflectance, ground albedo and a uniform skyline obstruction angle.
- Fixed-exposure daylight rendering or a logarithmic surface-lux map. Exposure changes only the image.
- Center and average **horizontal workplane** illuminance at 0.8 m, sampled sunlight coverage, and a four-orientation center-lux comparison at the same instant.

The room is modeled above local clutter with a distant horizon. Absolute floor elevation does not enter this infinite-ground/sky model; use the skyline mask to approximate surrounding obstructions. Raising the mask above 0° blocks all directions below it, including ground light.

## Real data, not simulated weather

Inputs are Open-Meteo's **ERA5 historical reanalysis**, not live measurements or a forecast. ERA5 is a global gridded meteorological model constrained by observations. Hourly direct-normal, diffuse-horizontal and global-horizontal irradiance are in W/m²; dew point and cloud fraction are also requested.

The app requests the `_instant` radiation products. Open-Meteo derives these from preceding-hour averages using solar geometry. Intermediate times are linearly interpolated; actual sub-hour cloud changes are unknown. Cloud cover is displayed but **not applied as an additional attenuation**, which would double-count weather.

The real Rotterdam sample for **21 June 2025** (plus adjacent UTC days) is included in [public/data/rotterdam-2025-06-21.json](public/data/rotterdam-2025-06-21.json). It is used directly, not as a silent fallback. Other dates and locations require internet. Failed, null or incomplete responses are shown as errors, and stale readings are hidden.

[Reproduce the bundled dataset](https://archive-api.open-meteo.com/v1/archive?latitude=51.9225&longitude=4.47917&start_date=2025-06-20&end_date=2025-06-22&hourly=direct_normal_irradiance_instant,diffuse_radiation_instant,shortwave_radiation_instant,dew_point_2m,cloud_cover&models=era5&timezone=GMT&timeformat=unixtime).

Weather requests contain only the selected coordinates, dates and variable names. There is no API key or application backend. A small in-memory cache avoids repeated requests. The bundled date works without weather-service access; optional Google Fonts fall back to local sans-serif fonts if unavailable.

Weather timestamps are UTC Unix time. `Intl` converts the selected local civil time using date-specific daylight-saving rules, rather than relying on the API's current UTC offset. Nonexistent spring-forward times are rejected; repeated autumn times use their first occurrence.

## Photometric model

1. **Sun:** NOAA Julian-century geometric solar position. Refraction is not applied.
2. **Luminous efficacy:** Perez (1990), using solar zenith, direct/diffuse irradiance, sky clearness, sky brightness, air mass and dew-point-derived precipitable water. Separate efficacy functions convert DNI to direct-normal lux and DHI to diffuse-horizontal lux. This is not a constant W/m²-to-lux conversion.
3. **Sky:** Perez (1993) all-weather relative luminance, with the low-clearness special case and intermediate-clearness brightness correction. A 32 × 96 equal-solid-angle quadrature normalizes the sky to the diffuse horizontal illuminance:

   `E_diffuse,h = integral_sky L(direction) cos(zenith) dOmega`

4. **Ground:** An infinite Lambertian ground has `L_ground = albedo × E_global,h / pi`. Global illuminance is derived consistently from direct and diffuse lux, rather than converting GHI with an unrelated efficacy.
5. **Window:** 384 aperture samples integrate `L × cos(receiver) × cos(window) × dA / distance²`, multiplied by angle-dependent transmission. Three glazed panels have a 45 mm perimeter and 40 mm internal mullions. A normalized two-pane Schlick/Fresnel approximation preserves the selected normal-incidence visible transmittance and attenuates grazing light. It is not a product-specific glazing BSDF.
6. **Direct sun:** Analytical ray/window intersection and cosine projection. Frames and mullions block the beam. The renderer evaluates this per pixel; radiosity patches use nine direct samples per patch.
7. **Interreflection:** 500 Lambertian patches exchange diffuse flux with a cached geometric form-factor matrix. A common scaling, if needed, keeps each form-factor row sum at most one while preserving area reciprocity. Iteration solves `J_i = rho_i × (E_external,i + sum_j F_ij × J_j)` to relative tolerance `1e-6`, with an explicit failure if convergence is not reached. The glazing boundary absorbs exiting light; inward glass reflections are not modeled.
8. **Readings:** The center sensor is at `(0, 0.8, 0)`, distinct from the camera at `(0, height/2, 0)`. A 15 × 15 midpoint workplane grid covers the floor area inset 0.3 m from each wall. Average, min/max and direct-sun coverage refer to these sample points, not a continuous spatial integral.

## Rendering and performance

The Three.js renderer draws one fullscreen quad. The GLSL fragment shader intersects an analytic room box, evaluates exact directional sunlight visibility and samples a baked sky/interreflection atlas. There are no raymarching loops, shadow maps or per-frame CPU light-transport calculations.

The light solver runs in a module worker. Geometry/form factors are reused until room dimensions change. Input events are debounced and pending simulations coalesced; obsolete worker responses cannot overwrite newer settings. Rendering is on demand, with device pixel ratio capped at 1.75. The half-float atlas uses 50 × 10 texels; sunlight remains pixel-sharp rather than being baked into it.

The daylight image uses fixed exposure, approximate sky/sun colors and decorative floor grain. Display tone mapping and color are **not a calibrated luminance display** and never feed back into lux calculations. The surface map is logarithmic from 0 to 50,000 lux, saturating above that; its surface values are distinct from the workplane readings.

## Accuracy and limitations

**These are physically based illuminance estimates, not measured lux or certified lighting-study results.** Real historical data does not remove uncertainty from luminous efficacy, finite numerical integration or assumptions about a building.

The solver has unit checks for solar position against the NREL SPA example (within 0.05°), sky flux normalization (within 0.5%), an independent isotropic angular/aperture integral (within 2%), energy conservation, area reciprocity, frame occlusion, zero transmission, night conditions, time zones, missing weather and orientation consistency. These are numerical checks, **not an absolute indoor-lux accuracy guarantee**.

Remaining approximations include:

- ERA5 grid resolution, hourly averaging and interpolated weather.
- Empirical efficacy/sky models; sky brightness is limited to the Perez application domain.
- Finite aperture and patch grids, midpoint form factors and interpolated surface maps; sharp near-window gradients and small sun patches need finer integration.
- Generic glazing, diffuse materials, black uniform skyline and infinite ground.
- No furniture, curtains, balconies, neighboring building meshes, spectral transport, specular bounces, artificial lights, moonlight or twilight. Daylight is set to zero with the geometric sun below the horizon.
- No glare/DGP, annual daylight autonomy, EN 17037 or Radiance validation.

For design compliance, use surveyed geometry, measured glazing/BSDF data, an appropriate weather file and a validated daylight engine such as Radiance.

## Sources and attribution

- [Open-Meteo historical API](https://open-meteo.com/en/docs/historical-weather-api): weather data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Uses Copernicus Climate Change Service ERA5 information.
- [NOAA solar calculation details](https://gml.noaa.gov/grad/solcalc/calcdetails.html).
- Perez et al. (1990), *Modeling daylight availability and irradiance components from direct and global irradiance*, [DOI:10.1016/0038-092X(90)90055-H](https://doi.org/10.1016/0038-092X(90)90055-H).
- Perez, Seals & Michalsky (1993), *All-weather model for sky luminance distribution*, [DOI:10.1016/0038-092X(93)90017-I](https://doi.org/10.1016/0038-092X(93)90017-I).
- Published Perez numerical coefficient tables and application conventions were cross-checked against [Radiance gendaylit](https://github.com/NREL/Radiance/blob/master/src/gen/gendaylit.c). This application independently implements the equations; it does not embed the Radiance engine.
- [NREL Solar Position Algorithm](https://www.nrel.gov/docs/fy08osti/34302.pdf), reference example used in solar-position tests.

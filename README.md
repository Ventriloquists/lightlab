# Daylight Lab

A Vite + TypeScript + Three.js daylight explorer. One square high-rise room, one floor-to-ceiling window wall, a desk with a monitor, a TV on the opposite wall, and a default camera fixed at the room's **geometric center**. Drag or use arrow keys to look around, or use **Look at desk / Look at TV**. The optional **Eye adaptation** mode explicitly moves the camera to seated viewing positions.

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

## Publish

The [Publish Web workflow](.github/workflows/web.yml) runs on pushes to `main` or manual dispatch from `main`. It uses Node.js 24, installs locked dependencies with `npm ci`, runs `npm test` and `npm run build`, then publishes the contents of `dist/` to the `web` branch using `Systemcluster/actions`. The publishing job requires repository contents write permission. Hosting must be configured separately to serve the generated branch.

Builds use relative asset URLs (`base: './'` in [vite.config.ts](vite.config.ts)), including the simulation worker and bundled weather data. The same `dist/` can be served at the domain root or a subpath such as `/apps/daylight/` without rebuilding. Serve directory URLs with a trailing slash (or redirect to one), or load `/apps/daylight/index.html` directly.

### Branding and social previews

The canonical public URL is **https://ventriloquists.ai/lightlab/**. [index.html](index.html) includes a description, canonical URL, Open Graph and Twitter large-image metadata with image alt text, and WebApplication structured data. Social image URLs are deliberately absolute so crawlers can resolve them without running JavaScript. If the public URL changes, update the canonical/social/structured-data links, the social-card artwork and the metadata tests.

The original window-and-sun mark and architectural social illustration are in [assets/brand/](assets/brand/). To regenerate the checked-in public assets after editing them:

```sh
npm run assets:generate
```

The generator uses the development-only `sharp` dependency to produce an SVG favicon, multi-size ICO fallback, 32 px PNG favicon, 180 px Apple touch icon, 192/512 px app icons, a full-bleed 512 px maskable icon, and a **1200 × 630 PNG social card**. The card uses system sans-serif fonts during rasterization; the committed PNG fixes its appearance for deployment. Regular builds copy these files without requiring regeneration.

[site.webmanifest](public/site.webmanifest) uses relative identity, launch, scope and icon URLs, preserving subpath hosting. It supplies browser/home-screen branding, not offline support; there is no service worker. Search and social metadata is already in the initial HTML. Preview cards become externally available after publishing the assets at the canonical URL; social platforms may cache earlier previews.

## Explore

- Window azimuth is measured clockwise **outward** from the glass. The slider follows one full turn: 0° north, 90° east, 180° south, 270° west, and 360° back to north. Both north endpoints simulate the same room.
- Optional **left, right and back** window walls (as seen from the room facing the main window), each glazed floor-to-ceiling like the main window. The back window sits behind the TV, which shades part of it. Glazed wall area transmits light out of the room instead of reflecting it.
- Local time, historical calendar date and day of year, including leap years.
- Rotterdam by default; city presets or any latitude/longitude with an explicit IANA time zone.
- Square-room dimensions, glazing visible transmittance, wall/floor/ceiling reflectance, ground albedo and a uniform skyline obstruction angle.
- Independent **0–1,000 nit** sliders for the 27-inch monitor and 65-inch TV, with their individual contributions to center lux shown below each slider.
- Fixed-exposure daylight rendering or a logarithmic surface-lux map. Exposure changes only the image.
- Optional dynamic eye-adaptation approximation at the desk and TV, with physical scene-luminance readouts and a **Settle now** button.
- Center and average **horizontal workplane** illuminance at 0.8 m, including daylight and screens; sampled sunlight coverage; and a four-orientation center-lux comparison at the same instant and screen settings.

The room is modeled above local clutter with a distant horizon. Absolute floor elevation does not enter this infinite-ground/sky model; use the skyline mask to approximate surrounding obstructions. Raising the mask above 0° blocks all directions below it, including ground light.

### Desk and screen output

The 1.6 × 0.76 m desk has a 0.75 m high top and stands 0.37 m from the window. The monitor faces into the room, with its back toward the glass. Its 0.6 × 0.3375 m emitting area is approximately 27 inches diagonal. The wall-mounted TV's 1.44 × 0.81 m area is approximately 65 inches, centered 1.4 m above the floor on the opposite wall. Furniture keeps its real dimensions when the room size changes and stays clear of the center camera throughout the allowed room-size range.

**Nits are luminance, not lux:** 1 nit = 1 cd/m². Sliders run from 0 (off) through low output and typical SDR settings (roughly 100–300 nits), up to a 1,000-nit HDR peak reference. Defaults are 400 nits for the monitor and 600 for the TV.

Each screen is an idealized **uniform white Lambertian area source**, not a texture with arbitrary emission. At a receiver:

`E_screen = integral_screen L × max(0, cos(receiver)) × max(0, cos(emitter)) × visibility × dA / distance²`

A 24 × 16 midpoint quadrature evaluates each rectangle. Emission is one-sided, is not multiplied by window transmission, and is occluded by the desk, legs, stand and display housings. Screen light also participates in diffuse interreflection. The individual center contributions include both direct and reflected screen light. Sunlight coverage still counts **sunlight only**.

The desk, legs, stand and housings use fixed diffuse reflectances of 0.45, 0.12, 0.08 and 0.04 respectively. These are generic materials, not measured product specifications. Screen-off mode removes emission but leaves the physical display, shadows and diffuse surface reflection.

**HDR1000 is not a full-field brightness guarantee or a complete display model.** Actual HDR screens may reach 1,000 nits only on small highlights, with automatic brightness limiting and different sustained output. This app's 1,000-nit setting deliberately means a full white field at that luminance. It does not simulate content-dependent dimming, HDR transfer functions, specular screen glare or DisplayHDR certification. The browser image is tone-mapped; it does not make your physical display output the selected nits.

## Eye adaptation: why and how

### Why use a viewing-position mode?

Room illuminance (lux) and perceived screen brightness are different quantities. Lux measures light arriving on a particular receiving plane; the eyes see **luminance** (cd/m²) distributed across a field of view. A bright window behind the monitor can drive adaptation upward, making the same screen output look relatively dim. Facing the TV replaces that window with a different wall and lighting distribution. Merely adjusting exposure from the center workplane lux would miss both the direction and the visual surroundings.

**Eye adaptation** is opt-in. The default center camera and manual exposure remain available for fixed-exposure comparisons. Enabling the mode places an observer at **1.20 m eye height**, **0.65 m in front of the monitor** or **2.50 m in front of the TV**, initially looking at its center. In small rooms the TV distance is `min(2.5, room side - 1.6)` m to keep the eye clear of the desk/monitor; the actual distance is displayed. The eye stays anchored while you drag to change gaze.

### What is calculated?

1. A **64 × 64 metering pass** uses the same analytic room/furniture shader and light-transport atlas as the displayed image. It samples a fixed **90° × 90° perspective field** centered on the gaze, independent of browser aspect ratio. This reference field may extend beyond the visible viewport crop. On surfaces it reads `L = reflectance × incident lux / pi + emitted nits`; through glass it reads transmitted sky/ground/sun luminance.
2. The meter bypasses exposure, tone mapping, the lux map, and illustrative material tints. Log₂ luminance is packed into 24-bit RGB over `[-16, 32]` stops, with a **0.0001 cd/m²** floor. Invalid readbacks produce an explicit error, not a dark-scene fallback.
3. Each ray has weight `(0.25 + 0.75 × exp(-angle² / (2 × sigma²))) × solidAngle`, with `sigma = 20°` and the perspective-pixel solid-angle factor `(1 + x² + y²)^(-3/2)`. The target is the **weighted geometric mean**, `a_target = sum(w × log₂ L) / sum(w)`. This is a practical global tone-mapping heuristic, not a uniquely correct physiological adaptation measure.
4. The current adapted log-luminance follows `a_next = a_target + (a_current - a_target) × exp(-dt / tau)`. The illustrative time constants are **0.8 s toward brighter** and **8 s toward dimmer** surroundings: one time constant closes about 63% of the log-space gap, not the whole adjustment. This exponential update is frame-rate independent.
5. Exposure maps the adapted level to **18% linear output** under the existing Reinhard curve: `EV = log₂(1000 × 0.18 / 0.82) - a_current`. It is capped at **±10 EV**, with a visible cap notice. A fully unlit scene remains black; increasing exposure does not generate light.

On entry, the previous center view seeds the adapted state. Switching positions, gaze, orientation, time or screen brightness changes the target **without resetting the current adaptation**. Pending weather/calculations and hidden tabs pause the response. **Settle now** sets the current state to the latest target immediately. Disabling the mode restores the center-view direction and the previous manual exposure.

The UI shows the target luminance, current adapted luminance, automatic exposure and adjustment status. Manual exposure is disabled while adaptation is active so the two mechanisms do not compete. **All workplane lux readings and orientation comparisons remain physical, unchanged by eye position or exposure.** The lux map remains an unadapted incident-lux visualization; it is not a perceived-brightness map.

### What this does not claim

This is a **perception-inspired global exposure approximation**, not a calibrated simulation of an individual's vision or the full Ferwerda/Pattanaik models. The field size, spatial weights, time constants and 18% mapping are explicit illustrative choices. Actual vision has local retinal adaptation, pupil responses, rod/cone transitions, afterimages, color/acuity changes and dark adaptation that can take minutes. These are not modeled. A small solar disk or other tiny bright sources can be under-sampled by the meter, so this is not a glare, discomfort, readability or safety predictor. Glossy screen reflections remain outside the room model. Your real display's luminance and viewing environment also affect the apparent result.

The rationale follows the distinction between scene luminance, adaptation state and tone reproduction discussed in Ferwerda et al. (1996) and Pattanaik et al. (2000); the implementation deliberately uses a smaller, documented approximation rather than presenting their full physiological models as implemented.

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
5. **Window:** 384 aperture samples per glazed wall integrate `L × cos(receiver) × cos(window) × dA / distance²`, multiplied by angle-dependent transmission. Three glazed panels have a 45 mm perimeter and 40 mm internal mullions. A normalized two-pane Schlick/Fresnel approximation preserves the selected normal-incidence visible transmittance and attenuates grazing light. It is not a product-specific glazing BSDF.
6. **Direct sun:** Analytical ray/window intersection and cosine projection. Frames, mullions and furniture block the beam. The renderer evaluates this per pixel; radiosity patches use nine direct samples per patch. Both sky and interreflection paths also test furniture visibility.
7. **Interreflection:** 782 Lambertian patches (500 room + 282 furniture) exchange diffuse flux with a cached, visibility-tested geometric form-factor matrix. A common scaling, if needed, keeps each form-factor row sum at most one while preserving area reciprocity. Iteration solves `J_i = rho_i × (E_external,i + sum_j F_ij × J_j)` to relative tolerance `1e-6`, with an explicit failure if convergence is not reached. Daylight and the two screen sources are solved separately so their contributions remain identifiable. The glazing boundary absorbs exiting light; inward glass reflections are not modeled.
8. **Readings:** The center sensor is at `(0, 0.8, 0)`, distinct from the default camera at `(0, height/2, 0)` and the optional seated eye positions. A 15 × 15 midpoint workplane grid covers the floor area inset 0.3 m from each wall, excluding points inside furniture. The actual sample count is displayed. Average, min/max and direct-sun coverage refer to these sample points, not a continuous spatial integral.

## Rendering and performance

The Three.js renderer draws one fullscreen quad. The GLSL fragment shader intersects an analytic room box and nine furniture boxes, evaluates directional sunlight visibility and samples a baked sky/interreflection/screen-light atlas. Shared furniture geometry keeps the shader and photometric solver aligned. The screen fronts emit the slider's luminance directly; the lux map instead shows **incident** lux, even on a display face. There are no raymarching loops, shadow maps or per-frame CPU light-transport calculations.

The light solver runs in a module worker. Geometry/form factors are reused until room dimensions change. Unit-nit screen transport is cached per geometry and reflectance, then scaled linearly, so screen brightness changes do not recompute the area-source integrals for patches or their radiosity. Input events are debounced and pending simulations coalesced; obsolete worker responses cannot overwrite newer settings. Rendering is on demand, with device pixel ratio capped at 1.75. The half-float atlas uses 590 × 10 texels, with lower-resolution furniture patches resampled into their face tiles; sunlight remains pixel-sharp rather than being baked into it.

The image uses fixed exposure by default, approximate sky/sun colors and decorative floor grain. Eye-adaptation mode adds a small metering pass only when physical lighting or gaze changes, not on every adaptation frame; its weights are precomputed, and only 16 KB is read back per meter pass. Animation runs while adaptation is settling and stops within 0.01 log₂ units of the target; idle fixed-exposure rendering stays on demand. The fullscreen quad bypasses world-space frustum culling so the seated cameras and meter cannot accidentally cull the analytic scene.

Display tone mapping and color are **not a calibrated luminance display** and never feed back into lux calculations. The surface map is logarithmic from 0 to 50,000 lux, saturating above that; its surface values are distinct from the workplane readings.

## Accuracy and limitations

**These are physically based illuminance estimates, not measured lux or certified lighting-study results.** Real historical data does not remove uncertainty from luminous efficacy, finite numerical integration or assumptions about a building.

The solver has unit checks for solar position against the NREL SPA example (within 0.05°), sky flux normalization (within 0.5%), an independent isotropic angular/aperture integral (within 2%), rectangular-emitter integration against an analytic solution (within 0.2%), energy conservation, area reciprocity, frame/furniture occlusion, screen-output linearity and independence, zero transmission, night conditions, time zones, missing weather and orientation consistency. These are numerical checks, **not an absolute indoor-lux accuracy guarantee**.

Adaptation tests cover luminance encoding/decoding, spatial weights, geometric averaging, invalid readbacks, asymmetric time constants, frame-rate independence, exposure calibration/limits and seated-camera clearance. These test the stated computational model, not biological accuracy.

Remaining approximations include:

- ERA5 grid resolution, hourly averaging and interpolated weather.
- Empirical efficacy/sky models; sky brightness is limited to the Perez application domain.
- Finite aperture, emitter and patch grids, midpoint form factors and interpolated surface maps; sharp near-window/display gradients, furniture contact shadows and small sun patches need finer integration.
- Generic glazing, diffuse materials, black uniform skyline and infinite ground.
- No furniture beyond the desk and displays, curtains, balconies, neighboring building meshes, spectral transport, specular bounces, other artificial lights, moonlight or twilight. Daylight is set to zero with the geometric sun below the horizon; screens continue to illuminate the room unless switched off.
- No glare/DGP, annual daylight autonomy, EN 17037 or Radiance validation.

For design compliance, use surveyed geometry, measured glazing/BSDF data, an appropriate weather file and a validated daylight engine such as Radiance.

## Sources and attribution

- [Open-Meteo historical API](https://open-meteo.com/en/docs/historical-weather-api): weather data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Uses Copernicus Climate Change Service ERA5 information.
- [NOAA solar calculation details](https://gml.noaa.gov/grad/solcalc/calcdetails.html).
- Perez et al. (1990), *Modeling daylight availability and irradiance components from direct and global irradiance*, [DOI:10.1016/0038-092X(90)90055-H](https://doi.org/10.1016/0038-092X(90)90055-H).
- Perez, Seals & Michalsky (1993), *All-weather model for sky luminance distribution*, [DOI:10.1016/0038-092X(93)90017-I](https://doi.org/10.1016/0038-092X(93)90017-I).
- Published Perez numerical coefficient tables and application conventions were cross-checked against [Radiance gendaylit](https://github.com/NREL/Radiance/blob/master/src/gen/gendaylit.c). This application independently implements the equations; it does not embed the Radiance engine.
- [NREL Solar Position Algorithm](https://www.nrel.gov/docs/fy08osti/34302.pdf), reference example used in solar-position tests.
- Ferwerda, Pattanaik, Shirley & Greenberg (1996), *A Model of Visual Adaptation for Realistic Image Synthesis*, [DOI:10.1145/237170.237262](https://doi.org/10.1145/237170.237262).
- Pattanaik, Tumblin, Yee & Greenberg (2000), *Time-Dependent Visual Adaptation for Fast Realistic Image Display*, [DOI:10.1145/344779.344810](https://doi.org/10.1145/344779.344810). Both works are listed with papers on [Pattanaik's publication page](https://www.cs.ucf.edu/~sumant/publications.html). They inform the rationale; the app does not implement their full models.

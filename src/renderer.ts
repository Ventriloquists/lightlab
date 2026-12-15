import * as THREE from 'three';
import { FRAME, MULLION } from './physics';
import { BOX_COUNT, furnitureLayout, MONITOR_BOX, TV_BOX } from './furniture';
import { ADAPTATION_TOLERANCE, adaptationExposure, adaptationStep, eyeView, METER_LOG_MIN, METER_LOG_RANGE, METER_SIZE, meterLogLuminance, meterWeights, MIN_LUMINANCE } from './adaptation';
import type { AdaptationReading, EyePosition } from './adaptation';
import type { Settings, Simulation } from './types';

const vertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const fragmentShader = `
precision highp float;
varying vec2 vUv;
uniform mat4 uCamera;
uniform mat4 uProjectionInverse;
uniform vec3 uOrigin;
uniform vec3 uSun;
uniform vec4 uPerez;
uniform float uPerezE;
uniform float uNormalization;
uniform float uGround;
uniform float uDni;
uniform float uSize;
uniform float uHeight;
uniform float uGlass;
uniform float uObstruction;
uniform float uExposure;
uniform float uHeat;
uniform float uMeter;
uniform float uResolution;
uniform float uSurfaceCount;
uniform vec3 uReflectance;
uniform sampler2D uAtlas;
uniform vec3 uBoxMin[${BOX_COUNT}];
uniform vec3 uBoxMax[${BOX_COUNT}];
uniform float uBoxReflectance[${BOX_COUNT}];
uniform vec4 uDisplays[2];
uniform vec2 uDisplaySize[2];
uniform vec2 uNits;
uniform vec3 uWindows;
const float PI = 3.14159265359;
const float FRAME = ${FRAME.toFixed(5)};
const float MULLION = ${MULLION.toFixed(5)};

vec3 safeDirection(vec3 direction) {
  return vec3(
    abs(direction.x) < 0.000001 ? (direction.x < 0.0 ? -0.000001 : 0.000001) : direction.x,
    abs(direction.y) < 0.000001 ? (direction.y < 0.0 ? -0.000001 : 0.000001) : direction.y,
    abs(direction.z) < 0.000001 ? (direction.z < 0.0 ? -0.000001 : 0.000001) : direction.z
  );
}

vec2 boxIntersection(vec3 origin, vec3 ray, vec3 boxMin, vec3 boxMax) {
  vec3 a = (boxMin - origin) / safeDirection(ray);
  vec3 b = (boxMax - origin) / safeDirection(ray);
  vec3 near = min(a, b);
  vec3 far = max(a, b);
  return vec2(max(near.x, max(near.y, near.z)), min(far.x, min(far.y, far.z)));
}

bool blocked(vec3 start, vec3 end) {
  for (int i = 0; i < ${BOX_COUNT}; i++) {
    vec2 hit = boxIntersection(start, end - start, uBoxMin[i], uBoxMax[i]);
    if (min(hit.y, 0.99999) > max(hit.x, 0.00001)) return true;
  }
  return false;
}

float glazing(float cosine) {
  float r = 0.04 + 0.96 * pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0);
  float ratio = ((1.0 - r) / (1.0 + r)) / (0.96 / 1.04);
  return uGlass * ratio * ratio;
}

float glassCoverage(vec2 p) {
  float edge = min(uSize * 0.5 - FRAME - abs(p.x), min(p.y - FRAME, uHeight - FRAME - p.y));
  edge = min(edge, min(abs(p.x - uSize / 6.0), abs(p.x + uSize / 6.0)) - MULLION);
  float width = max(fwidth(edge), 0.00001);
  return smoothstep(-width * 0.5, width * 0.5, edge);
}

// The front wall (z-) is always glazed; uWindows toggles left (x-), right (x+) and back (z+).
float windowOn(bool zWall, vec3 ray) {
  return zWall ? (ray.z < 0.0 ? 1.0 : uWindows.z) : (ray.x < 0.0 ? uWindows.x : uWindows.y);
}

float directLux(vec3 point, vec3 normal) {
  if (uSun.y <= 0.0 || uSun.y < uObstruction) return 0.0;
  vec3 sun = safeDirection(uSun);
  float tx = ((sun.x > 0.0 ? 0.5 : -0.5) * uSize - point.x) / sun.x;
  float tz = ((sun.z > 0.0 ? 0.5 : -0.5) * uSize - point.z) / sun.z;
  bool zWall = tz <= tx;
  float t = min(tx, tz);
  vec3 hit = point + sun * t;
  if (t <= 0.0 || windowOn(zWall, sun) < 0.5 || blocked(point + normal * 0.0001, hit)) return 0.0;
  return uDni * max(0.0, dot(normal, uSun)) * glazing(zWall ? abs(sun.z) : abs(sun.x))
    * glassCoverage(zWall ? hit.xy : hit.zy);
}

float skyLuminance(vec3 direction) {
  if (uObstruction > 0.0 && direction.y < uObstruction) return 0.0;
  if (direction.y <= 0.0) return uGround;
  float cosine = clamp(dot(direction, uSun), -1.0, 1.0);
  float gamma = acos(cosine);
  float relative = max(0.0, (1.0 + uPerez.x * exp(uPerez.y / max(0.01, direction.y)))
    * (1.0 + uPerez.z * exp(uPerez.w * gamma) + uPerezE * cosine * cosine));
  float disk = smoothstep(cos(0.0048), cos(0.0045), cosine);
  return uNormalization * relative + disk * uDni / 0.000068;
}

vec3 heatColor(float lux) {
  float t = clamp(log(1.0 + lux) / log(50001.0), 0.0, 1.0);
  vec3 a = vec3(0.07, 0.12, 0.29);
  vec3 b = vec3(0.12, 0.53, 0.65);
  vec3 c = vec3(0.78, 0.83, 0.42);
  vec3 d = vec3(1.0, 0.37, 0.14);
  return t < 0.4 ? mix(a, b, t / 0.4) : t < 0.78 ? mix(b, c, (t - 0.4) / 0.38) : mix(c, d, (t - 0.78) / 0.22);
}

vec3 toneMap(vec3 luminance, float photometricLuminance) {
  if (uMeter > 0.5) {
    float logL = log2(max(${MIN_LUMINANCE}, photometricLuminance));
    float encodedValue = min(16777215.0, floor(clamp((logL - ${METER_LOG_MIN.toFixed(1)}) / ${METER_LOG_RANGE.toFixed(1)}, 0.0, 1.0) * 16777215.0 + 0.5));
    float r = floor(encodedValue / 65536.0);
    float g = floor(mod(encodedValue, 65536.0) / 256.0);
    return vec3(r, g, mod(encodedValue, 256.0)) / 255.0;
  }
  vec3 exposed = max(vec3(0.0), luminance) * exp2(uExposure) / 1000.0;
  return pow(exposed / (1.0 + exposed), vec3(1.0 / 2.2));
}

vec3 surfaceColor(vec3 point, vec3 normal, vec2 uv, float face, float reflectance, bool wood, float emission) {
  vec2 boundedUv = clamp(uv, 0.5 / uResolution, 1.0 - 0.5 / uResolution);
  vec3 baked = texture2D(uAtlas, vec2((face + boundedUv.x) / uSurfaceCount, boundedUv.y)).rgb;
  float sunlight = directLux(point, normal);
  float lux = baked.x + baked.y + baked.z + sunlight;
  if (uHeat > 0.5 && uMeter < 0.5) return heatColor(lux);
  float warmth = clamp(1.0 - uSun.y, 0.0, 1.0);
  vec3 sunColor = mix(vec3(1.06, 1.0, 0.88), vec3(1.30, 0.96, 0.63), warmth);
  vec3 light = baked.x * vec3(0.92, 0.99, 1.12) + baked.y * vec3(1.02, 1.0, 0.94) + vec3(baked.z) + sunlight * sunColor;
  vec3 tint = vec3(1.02, 1.0, 0.96);
  if (wood) {
    float grain = 0.98 + 0.02 * sin(point.z * 49.0 + sin(point.x * 32.0) * 3.0);
    tint = vec3(1.15, 0.99, 0.72) * grain;
    if (face < 0.5) {
      float plank = fract((point.x + uSize * 0.5) / 0.24);
      tint *= mix(0.83, 1.0, smoothstep(0.0, 0.012, min(plank, 1.0 - plank)));
    }
  }
  return toneMap(tint * light * reflectance / PI + vec3(emission), lux * reflectance / PI + emission);
}

void main() {
  vec4 view = uProjectionInverse * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 ray = normalize((uCamera * vec4(view.xyz / view.w, 0.0)).xyz);
  vec3 safeRay = safeDirection(ray);
  vec3 bounds = vec3(safeRay.x > 0.0 ? uSize * 0.5 : -uSize * 0.5,
    safeRay.y > 0.0 ? uHeight : 0.0, safeRay.z > 0.0 ? uSize * 0.5 : -uSize * 0.5);
  vec3 distances = (bounds - uOrigin) / safeRay;
  float t = min(distances.x, min(distances.y, distances.z));
  int furniture = -1;
  for (int i = 0; i < ${BOX_COUNT}; i++) {
    vec2 hit = boxIntersection(uOrigin, ray, uBoxMin[i], uBoxMax[i]);
    if (hit.x > 0.0 && hit.x < hit.y && hit.x < t) {
      t = hit.x;
      furniture = i;
    }
  }
  vec3 point = uOrigin + ray * t;
  if (furniture >= 0) {
    vec3 boxMin = uBoxMin[furniture];
    vec3 boxMax = uBoxMax[furniture];
    vec3 near = min((boxMin - uOrigin) / safeRay, (boxMax - uOrigin) / safeRay);
    vec3 local = clamp((point - boxMin) / (boxMax - boxMin), 0.0, 1.0);
    vec3 normal;
    vec2 uv;
    float side;
    if (near.y >= near.x && near.y >= near.z) {
      normal = vec3(0.0, ray.y > 0.0 ? -1.0 : 1.0, 0.0);
      side = ray.y > 0.0 ? 0.0 : 1.0;
      uv = local.xz;
    } else if (near.x >= near.z) {
      normal = vec3(ray.x > 0.0 ? -1.0 : 1.0, 0.0, 0.0);
      side = ray.x > 0.0 ? 2.0 : 3.0;
      uv = local.zy;
    } else {
      normal = vec3(0.0, 0.0, ray.z > 0.0 ? -1.0 : 1.0);
      side = ray.z > 0.0 ? 4.0 : 5.0;
      uv = local.xy;
    }
    float emission = 0.0;
    for (int i = 0; i < 2; i++) {
      bool front = i == 0 ? furniture == ${MONITOR_BOX} && side == 5.0 : furniture == ${TV_BOX} && side == 4.0;
      if (front) {
        vec2 edge = uDisplaySize[i] * 0.5 - abs(point.xy - uDisplays[i].xy);
        float distance = min(edge.x, edge.y);
        float width = max(fwidth(distance), 0.00001);
        emission = (i == 0 ? uNits.x : uNits.y) * smoothstep(-width * 0.5, width * 0.5, distance);
      }
    }
    gl_FragColor = vec4(surfaceColor(point, normal, uv, 5.0 + float(furniture) * 6.0 + side,
      uBoxReflectance[furniture], furniture == 0, emission), 1.0);
    return;
  }
  vec3 color;
  float luminance;
  bool wallHit = distances.y > distances.x || distances.y > distances.z;
  bool zWall = distances.z <= distances.x;
  if (wallHit && windowOn(zWall, ray) > 0.5) {
    float coverage = glassCoverage(zWall ? point.xy : point.zy);
    float exterior = skyLuminance(ray) * glazing(zWall ? abs(ray.z) : abs(ray.x));
    float blue = clamp(uDni / 70000.0, 0.0, 1.0);
    vec3 skyColor = ray.y > 0.0 ? mix(vec3(1.0), vec3(0.68, 0.84, 1.12), blue) : vec3(0.76, 0.81, 0.76);
    vec3 light = texture2D(uAtlas, vec2(1.5 / uSurfaceCount, 0.5)).rgb;
    float frameLight = (light.x + light.y + light.z) * 0.25 / PI;
    luminance = mix(frameLight, exterior, coverage);
    color = mix(vec3(0.80, 0.82, 0.79) * frameLight, skyColor * exterior, coverage) / max(luminance, 0.001);
  } else {
    float face;
    vec3 normal;
    vec2 uv;
    float reflectance;
    if (distances.y <= distances.x && distances.y <= distances.z) {
      face = ray.y < 0.0 ? 0.0 : 1.0;
      normal = vec3(0.0, ray.y < 0.0 ? 1.0 : -1.0, 0.0);
      uv = point.xz / uSize + 0.5;
      reflectance = ray.y < 0.0 ? uReflectance.x : uReflectance.y;
    } else if (distances.x <= distances.z) {
      face = ray.x < 0.0 ? 2.0 : 3.0;
      normal = vec3(ray.x < 0.0 ? 1.0 : -1.0, 0.0, 0.0);
      uv = vec2(point.z / uSize + 0.5, point.y / uHeight);
      reflectance = uReflectance.z;
    } else {
      face = 4.0;
      normal = vec3(0.0, 0.0, -1.0);
      uv = vec2(point.x / uSize + 0.5, point.y / uHeight);
      reflectance = uReflectance.z;
    }
    gl_FragColor = vec4(surfaceColor(point, normal, uv, face, reflectance, face < 0.5, 0.0), 1.0);
    return;
  }
  gl_FragColor = vec4(toneMap(color * luminance, luminance), 1.0);
}`;

export class RoomRenderer {
  private renderer: THREE.WebGLRenderer;
  private camera = new THREE.PerspectiveCamera(80, 1, 0.1, 100);
  private scene = new THREE.Scene();
  private material: THREE.ShaderMaterial;
  private texture: THREE.DataTexture;
  private resizeObserver: ResizeObserver;
  private yaw = 0;
  private pitch = -0.25;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private frame = 0;
  private height = 3;
  private size = 6;
  private pending = true;
  private manualExposure = 0;
  private eyeEnabled = false;
  private eyePosition: EyePosition = 'desk';
  private centerAngles = { yaw: 0, pitch: -0.25 };
  private adaptedLog = Math.log2(1000 * 0.18 / 0.82);
  private targetLog = this.adaptedLog;
  private meterDirty = true;
  private seedFromCenter = false;
  private settleRequested = false;
  private previousTime = 0;
  private lastNotification = 0;
  private adaptationError: string | undefined;
  private meterTarget = new THREE.WebGLRenderTarget(METER_SIZE, METER_SIZE, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  private meterCamera = new THREE.PerspectiveCamera(90, 1, 0.1, 100);
  private meterPixels = new Uint8Array(METER_SIZE * METER_SIZE * 4);
  private weights = meterWeights();
  private abort = new AbortController();

  constructor(private container: HTMLElement, private onAdaptation: (reading: AdaptationReading) => void = () => {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-label', 'Room view. Drag or use arrow keys to look around from the center of the room.');
    this.renderer.domElement.tabIndex = 0;
    this.container.append(this.renderer.domElement);
    this.texture = new THREE.DataTexture(new Uint16Array(5 * 4), 5, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.needsUpdate = true;
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, depthTest: false, depthWrite: false,
      uniforms: {
        uCamera: { value: this.camera.matrixWorld }, uProjectionInverse: { value: this.camera.projectionMatrixInverse },
        uOrigin: { value: this.camera.position }, uSun: { value: new THREE.Vector3(0, 1, 0) },
        uPerez: { value: new THREE.Vector4(0, -1, 0, -1) }, uPerezE: { value: 0 },
        uNormalization: { value: 0 }, uGround: { value: 0 }, uDni: { value: 0 },
        uSize: { value: 6 }, uHeight: { value: 3 }, uGlass: { value: 0.65 },
        uObstruction: { value: 0 }, uExposure: { value: 0 }, uHeat: { value: 0 }, uMeter: { value: 0 },
        uResolution: { value: 1 }, uReflectance: { value: new THREE.Vector3(0.25, 0.8, 0.7) },
        uAtlas: { value: this.texture },
        uSurfaceCount: { value: 5 + BOX_COUNT * 6 },
        uBoxMin: { value: Array.from({ length: BOX_COUNT }, () => new THREE.Vector3()) },
        uBoxMax: { value: Array.from({ length: BOX_COUNT }, () => new THREE.Vector3()) },
        uBoxReflectance: { value: new Float32Array(BOX_COUNT) },
        uDisplays: { value: [new THREE.Vector4(), new THREE.Vector4()] },
        uDisplaySize: { value: [new THREE.Vector2(), new THREE.Vector2()] },
        uNits: { value: new THREE.Vector2() },
        uWindows: { value: new THREE.Vector3() },
      },
    });
    const fullscreen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    fullscreen.frustumCulled = false;
    this.scene.add(fullscreen);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    const canvas = this.renderer.domElement;
    const options = { signal: this.abort.signal };
    canvas.addEventListener('pointerdown', event => {
      this.dragging = true;
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('dragging');
    }, options);
    canvas.addEventListener('pointermove', event => {
      if (!this.dragging) return;
      this.yaw -= (event.clientX - this.lastX) * 0.004;
      this.pitch = THREE.MathUtils.clamp(this.pitch - (event.clientY - this.lastY) * 0.004, -1.35, 1.35);
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      this.draw(true);
    }, options);
    const release = () => { this.dragging = false; canvas.classList.remove('dragging'); };
    canvas.addEventListener('pointerup', release, options);
    canvas.addEventListener('pointercancel', release, options);
    canvas.addEventListener('lostpointercapture', release, options);
    canvas.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'ArrowLeft') this.yaw += 0.08;
      if (event.key === 'ArrowRight') this.yaw -= 0.08;
      if (event.key === 'ArrowUp') this.pitch = Math.min(1.35, this.pitch + 0.08);
      if (event.key === 'ArrowDown') this.pitch = Math.max(-1.35, this.pitch - 0.08);
      this.draw(true);
    }, options);
    document.addEventListener('visibilitychange', () => {
      this.previousTime = 0;
      if (!document.hidden) this.draw();
    }, options);
    this.resize();
  }

  private resize() {
    const { width, height } = this.container.getBoundingClientRect();
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.fov = Math.max(80, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(50)) / this.camera.aspect)));
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  update(result: Simulation, settings: Settings) {
    const resized = this.size !== settings.size;
    this.height = settings.height;
    this.size = settings.size;
    this.pending = false;
    this.previousTime = 0;
    if (resized && this.eyeEnabled) this.faceEyeScreen();
    this.texture.dispose();
    const half = Uint16Array.from(result.atlas, value => THREE.DataUtils.toHalfFloat(Math.min(value, 65504)));
    this.texture = new THREE.DataTexture(half, result.resolution * result.surfaceCount, result.resolution, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    const u = this.material.uniforms;
    u.uAtlas.value = this.texture;
    u.uResolution.value = result.resolution;
    u.uSurfaceCount.value = result.surfaceCount;
    const layout = furnitureLayout(settings.size);
    layout.boxes.forEach((box, i) => {
      u.uBoxMin.value[i].fromArray(box.min);
      u.uBoxMax.value[i].fromArray(box.max);
      u.uBoxReflectance.value[i] = box.reflectance;
    });
    layout.displays.forEach((display, i) => {
      u.uDisplays.value[i].set(...display.center, display.normal[2]);
      u.uDisplaySize.value[i].set(display.width, display.height);
    });
    u.uNits.value.set(settings.monitorNits, settings.tvNits);
    u.uWindows.value.set(Number(settings.leftWindow), Number(settings.rightWindow), Number(settings.backWindow));
    u.uSun.value.fromArray(result.sky.sun);
    u.uPerez.value.fromArray(result.sky.coefficients);
    u.uPerezE.value = result.sky.coefficients[4];
    u.uNormalization.value = result.sky.normalization;
    u.uGround.value = result.sky.groundLuminance;
    u.uDni.value = result.sky.directNormal;
    u.uSize.value = settings.size;
    u.uHeight.value = settings.height;
    u.uGlass.value = settings.transmittance;
    u.uObstruction.value = Math.sin(settings.obstruction * Math.PI / 180);
    u.uReflectance.value.set(settings.floorReflectance, settings.ceilingReflectance, settings.wallReflectance);
    this.draw(true);
  }

  setExposure(value: number) { this.manualExposure = value; this.draw(); }
  setHeatmap(enabled: boolean) { this.material.uniforms.uHeat.value = enabled ? 1 : 0; this.draw(); }
  resetView() {
    if (this.eyeEnabled) this.faceEyeScreen();
    else { this.yaw = 0; this.pitch = -0.25; }
    this.draw(true);
  }
  lookAtDesk() {
    if (this.eyeEnabled) this.setEyePosition('desk');
    else this.resetView();
  }
  lookAtTv() {
    if (this.eyeEnabled) this.setEyePosition('tv');
    else { this.yaw = Math.PI; this.pitch = -0.04; this.draw(true); }
  }

  setSimulationPending() {
    this.pending = true;
    this.previousTime = 0;
    this.notifyAdaptation();
  }

  setEyeAdaptation(enabled: boolean) {
    if (enabled === this.eyeEnabled) return;
    this.eyeEnabled = enabled;
    this.adaptationError = undefined;
    this.previousTime = 0;
    if (enabled) {
      this.centerAngles = { yaw: this.yaw, pitch: this.pitch };
      this.seedFromCenter = true;
      this.faceEyeScreen();
    } else {
      this.yaw = this.centerAngles.yaw;
      this.pitch = this.centerAngles.pitch;
      this.seedFromCenter = false;
      this.settleRequested = false;
    }
    this.notifyAdaptation();
    this.draw(true);
  }

  setEyePosition(position: EyePosition) {
    this.eyePosition = position;
    if (this.eyeEnabled) this.faceEyeScreen();
    this.previousTime = 0;
    this.draw(true);
    this.notifyAdaptation();
  }

  settleAdaptation() { this.settleRequested = true; this.draw(); }

  private faceEyeScreen() {
    const view = eyeView(this.eyePosition, this.size);
    this.yaw = view.yaw;
    this.pitch = view.pitch;
  }

  private placeCamera(center = false) {
    if (this.eyeEnabled && !center) this.camera.position.fromArray(eyeView(this.eyePosition, this.size).origin);
    else this.camera.position.set(0, this.height / 2, 0);
    const angles = center ? this.centerAngles : { yaw: this.yaw, pitch: this.pitch };
    this.camera.rotation.set(angles.pitch, angles.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();
  }

  private meterScene() {
    const u = this.material.uniforms;
    const target = this.renderer.getRenderTarget();
    const clearAlpha = this.renderer.getClearAlpha();
    this.meterPixels.fill(0);
    try {
      u.uMeter.value = 1;
      u.uProjectionInverse.value = this.meterCamera.projectionMatrixInverse;
      this.renderer.setClearAlpha(0);
      this.renderer.setRenderTarget(this.meterTarget);
      this.renderer.render(this.scene, this.camera);
      this.renderer.readRenderTargetPixels(this.meterTarget, 0, 0, METER_SIZE, METER_SIZE, this.meterPixels);
      return meterLogLuminance(this.meterPixels, this.weights);
    } finally {
      u.uMeter.value = 0;
      u.uProjectionInverse.value = this.camera.projectionMatrixInverse;
      this.renderer.setRenderTarget(target);
      this.renderer.setClearAlpha(clearAlpha);
    }
  }

  private notifyAdaptation() {
    const exposure = adaptationExposure(this.adaptedLog);
    this.onAdaptation({
      enabled: this.eyeEnabled, ready: !this.pending && (!this.eyeEnabled || (!this.meterDirty && !this.seedFromCenter)), position: this.eyePosition,
      distance: eyeView(this.eyePosition, this.size).distance, target: 2 ** this.targetLog,
      adapted: 2 ** this.adaptedLog, exposure: exposure.ev, limited: exposure.limited,
      settled: Math.abs(this.targetLog - this.adaptedLog) <= ADAPTATION_TOLERANCE,
      error: this.adaptationError,
    });
  }

  private draw(remeter = false) {
    this.meterDirty ||= remeter;
    if (remeter && this.eyeEnabled) this.previousTime = performance.now();
    if (this.frame) return;
    this.frame = requestAnimationFrame(time => {
      this.frame = 0;
      if (document.hidden) return;
      let metered = false;
      if (this.eyeEnabled && !this.pending && !this.adaptationError) {
        try {
          if (this.seedFromCenter) {
            this.placeCamera(true);
            this.adaptedLog = this.meterScene();
            this.seedFromCenter = false;
          }
          this.placeCamera();
          if (this.meterDirty) {
            this.targetLog = this.meterScene();
            this.meterDirty = false;
            metered = true;
          }
        } catch (error) {
          this.adaptationError = error instanceof Error ? error.message : String(error);
          console.error('Eye adaptation unavailable:', error);
        }
        const dt = this.previousTime === 0 ? 0 : (time - this.previousTime) / 1000;
        this.adaptedLog = this.settleRequested ? this.targetLog : adaptationStep(this.adaptedLog, this.targetLog, dt);
        if (Math.abs(this.targetLog - this.adaptedLog) <= ADAPTATION_TOLERANCE) this.adaptedLog = this.targetLog;
        this.settleRequested = false;
        this.previousTime = time;
      }
      this.placeCamera();
      this.material.uniforms.uExposure.value = this.eyeEnabled ? adaptationExposure(this.adaptedLog).ev : this.manualExposure;
      this.renderer.render(this.scene, this.camera);
      const adapting = this.eyeEnabled && !this.pending && !this.adaptationError
        && Math.abs(this.targetLog - this.adaptedLog) > ADAPTATION_TOLERANCE;
      if (metered || !adapting || time - this.lastNotification >= 100) {
        this.notifyAdaptation();
        this.lastNotification = time;
      }
      if (adapting) this.draw();
    });
  }

  dispose() {
    this.abort.abort();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.frame);
    this.texture.dispose();
    this.meterTarget.dispose();
    this.scene.traverse(object => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    this.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

import * as THREE from 'three';
import { FRAME, MULLION } from './physics';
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
uniform float uResolution;
uniform vec3 uReflectance;
uniform sampler2D uAtlas;
const float PI = 3.14159265359;
const float FRAME = ${FRAME.toFixed(5)};
const float MULLION = ${MULLION.toFixed(5)};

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

float directLux(vec3 point, vec3 normal) {
  if (uSun.z >= -0.00001 || uSun.y <= 0.0 || uSun.y < uObstruction) return 0.0;
  float t = (-uSize * 0.5 - point.z) / uSun.z;
  vec3 hit = point + uSun * t;
  if (t <= 0.0) return 0.0;
  return uDni * max(0.0, dot(normal, uSun)) * glazing(-uSun.z) * glassCoverage(hit.xy);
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

void main() {
  vec4 view = uProjectionInverse * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 ray = normalize((uCamera * vec4(view.xyz / view.w, 0.0)).xyz);
  vec3 safeRay = vec3(
    abs(ray.x) < 0.000001 ? (ray.x < 0.0 ? -0.000001 : 0.000001) : ray.x,
    abs(ray.y) < 0.000001 ? (ray.y < 0.0 ? -0.000001 : 0.000001) : ray.y,
    abs(ray.z) < 0.000001 ? (ray.z < 0.0 ? -0.000001 : 0.000001) : ray.z
  );
  vec3 bounds = vec3(safeRay.x > 0.0 ? uSize * 0.5 : -uSize * 0.5,
    safeRay.y > 0.0 ? uHeight : 0.0, safeRay.z > 0.0 ? uSize * 0.5 : -uSize * 0.5);
  vec3 distances = (bounds - uOrigin) / safeRay;
  float t = min(distances.x, min(distances.y, distances.z));
  vec3 point = uOrigin + ray * t;
  vec3 color;
  float luminance;
  if (distances.z <= distances.x && distances.z <= distances.y && ray.z < 0.0) {
    float coverage = glassCoverage(point.xy);
    float exterior = skyLuminance(ray) * glazing(-ray.z);
    float blue = clamp(uDni / 70000.0, 0.0, 1.0);
    vec3 skyColor = ray.y > 0.0 ? mix(vec3(1.0), vec3(0.68, 0.84, 1.12), blue) : vec3(0.76, 0.81, 0.76);
    vec2 light = texture2D(uAtlas, vec2(0.9, 0.5)).rg;
    float frameLight = (light.x + light.y) * 0.25 / PI;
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
    vec2 boundedUv = clamp(uv, 0.5 / uResolution, 1.0 - 0.5 / uResolution);
    vec2 baked = texture2D(uAtlas, vec2((face + boundedUv.x) / 5.0, boundedUv.y)).rg;
    float sunlight = directLux(point, normal);
    float lux = baked.x + baked.y + sunlight;
    if (uHeat > 0.5) {
      gl_FragColor = vec4(heatColor(lux), 1.0);
      return;
    }
    float warmth = clamp(1.0 - uSun.y, 0.0, 1.0);
    vec3 sunColor = mix(vec3(1.06, 1.0, 0.88), vec3(1.30, 0.96, 0.63), warmth);
    color = (baked.x * vec3(0.92, 0.99, 1.12) + baked.y * vec3(1.02, 1.0, 0.94) + sunlight * sunColor) / max(lux, 0.001);
    luminance = lux * reflectance / PI;
    if (face < 0.5) {
      float plank = fract((point.x + uSize * 0.5) / 0.24);
      float seam = smoothstep(0.0, 0.012, min(plank, 1.0 - plank));
      float grain = 0.98 + 0.02 * sin(point.z * 49.0 + sin(point.x * 32.0) * 3.0);
      color *= vec3(1.15, 0.99, 0.72) * mix(0.83, 1.0, seam) * grain;
    } else {
      color *= vec3(1.02, 1.0, 0.96);
    }
  }
  vec3 exposed = max(vec3(0.0), color * luminance) * exp2(uExposure) / 1000.0;
  vec3 mapped = exposed / (1.0 + exposed);
  gl_FragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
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
  private abort = new AbortController();

  constructor(private container: HTMLElement) {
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
        uObstruction: { value: 0 }, uExposure: { value: 0 }, uHeat: { value: 0 },
        uResolution: { value: 1 }, uReflectance: { value: new THREE.Vector3(0.25, 0.8, 0.7) },
        uAtlas: { value: this.texture },
      },
    });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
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
      this.draw();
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
      this.draw();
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
    this.height = settings.height;
    this.texture.dispose();
    const half = Uint16Array.from(result.atlas, value => THREE.DataUtils.toHalfFloat(Math.min(value, 65504)));
    this.texture = new THREE.DataTexture(half, result.resolution * 5, result.resolution, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    const u = this.material.uniforms;
    u.uAtlas.value = this.texture;
    u.uResolution.value = result.resolution;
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
    this.draw();
  }

  setExposure(value: number) { this.material.uniforms.uExposure.value = value; this.draw(); }
  setHeatmap(enabled: boolean) { this.material.uniforms.uHeat.value = enabled ? 1 : 0; this.draw(); }
  resetView() { this.yaw = 0; this.pitch = -0.25; this.draw(); }

  private draw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.camera.position.set(0, this.height / 2, 0);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.updateMatrixWorld();
      this.renderer.render(this.scene, this.camera);
    });
  }

  dispose() {
    this.abort.abort();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.frame);
    this.texture.dispose();
    this.scene.traverse(object => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    this.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

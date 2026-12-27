/*
 * The clock and the dome it paints. One number says what time of day it
 * is, and everything else here follows from it: the sun and moon on their
 * arcs, the sky colours and the fog they bleed into, the stars, the drifting
 * cloud deck, the coloured terrain light uniforms, and the murk that closes
 * over the view when a head goes under. That number is nobody's to reach in
 * and set — the clock is wound through the functions at the top of this file,
 * so a save, a keypress and the frame tick all put it where the sky will agree
 * to put it.
 */

import * as THREE from 'three';
import { DAY_LENGTH_SECONDS, DAY_START, FOG_FAR, FOG_NEAR, lerp, smoothstep } from './config.js';
import { mulberry32 } from './noise.js';
import { camera, fogColor, renderer, scene, skyMaterial, terrainMaterials } from './render.js';

export let dayTime = DAY_START;
export let timeScale = 1;

/**
 * Puts the clock at a time of day, as a fraction of one: whatever is asked for
 * is wrapped into the day it names, so a save that writes 1.75 and a debug key
 * that overshoots midnight both land somewhere the sky recognises.
 */
export function setDayTime(time) { dayTime = ((time % 1) + 1) % 1; }

/** Slides the clock a little way at a time, a keypress at a time. */
export function nudgeDayTime(delta) { dayTime = (dayTime + delta + 1) % 1; }

/**
 * Runs the clock forward by `seconds` of world time. Time being frozen is no
 * reason not to: somebody asked to see what happens later.
 */
export function advanceDayTime(seconds) {
  dayTime = (dayTime + seconds / DAY_LENGTH_SECONDS) % 1;
}

/** How fast the clock runs; 0 stands still, and nothing runs backwards. */
export function setTimeScale(scale) { timeScale = Math.max(0, Number(scale) || 0); }

export let daylight = 1;
let sunHeight = 0;
let twilightNow = 0;
let skyEnhanced = true;
let beaconAuroraRatio = 0;

const SUN_DIR = new THREE.Vector3(0, 1, 0);
const MOON_DIR = new THREE.Vector3(0, -1, 0);

// Curated Atmospheric Frontier sky palette: crisp cobalt zenith, luminous warm-cool
// horizon, rich amber-apricot golden hour, and deep velvety indigo night.
const DAY_ZENITH = new THREE.Color(0x2d6bc4);
const DAY_HORIZON = new THREE.Color(0xbcd9ee);
const SUNSET_ZENITH = new THREE.Color(0x232d5e);
const SUNSET_HORIZON = new THREE.Color(0xf48b4b);
const NIGHT_ZENITH = new THREE.Color(0x040918);
const NIGHT_HORIZON = new THREE.Color(0x0c1934);

// Classic palette preserved faithfully when Graphics is set to Classic.
const CLASSIC_DAY_ZENITH = new THREE.Color(0x4f8fd8);
const CLASSIC_DAY_HORIZON = new THREE.Color(0xc3dbef);
const CLASSIC_SUNSET_ZENITH = new THREE.Color(0x2b3a6b);
const CLASSIC_SUNSET_HORIZON = new THREE.Color(0xff9a5a);
const CLASSIC_NIGHT_ZENITH = new THREE.Color(0x050a1a);
const CLASSIC_NIGHT_HORIZON = new THREE.Color(0x0c1730);

// Coloured terrain light temperatures: warm ivory sun, golden twilight, cool moon.
// Three.js linearises sRGB hex colours into linear working space, so light tints
// stay restrained to preserve true voxel stone and dirt hues under ACES tone mapping.
const SKY_LIGHT_DAY = new THREE.Color(0xfff7e6);
const SKY_LIGHT_SUNSET = new THREE.Color(0xffd2a6);
const SKY_LIGHT_NIGHT = new THREE.Color(0x253864);

const AMBIENT_DAY = new THREE.Color(0x6388ba);
const AMBIENT_SUNSET = new THREE.Color(0x6f5578);
const AMBIENT_NIGHT = new THREE.Color(0x0d1833);

const BLOCK_LIGHT_BASE = new THREE.Color(0xfff0dc);
const SUN_COLOR_DAY = new THREE.Color(0xfff1cc);
const SUN_COLOR_SUNSET = new THREE.Color(0xff7e33);

const skyZenithColor = new THREE.Color();
const skyHorizonColor = new THREE.Color();
const currentSkyLight = new THREE.Color();
const currentAmbient = new THREE.Color();
const currentBlockLight = new THREE.Color(BLOCK_LIGHT_BASE);
const currentSunColor = new THREE.Color(SUN_COLOR_DAY);

/* ---------- Sun & Moon ---------- */

const sunMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uSunset: { value: 0 },
    uEnhanced: { value: 1 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uSunset;
    uniform float uEnhanced;
    varying vec2 vUv;
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      if (uEnhanced < 0.5) {
        if (abs(p.x) > 0.42 || abs(p.y) > 0.42) discard;
        gl_FragColor = vec4(1.0, 0.953, 0.69, 1.0);
        return;
      }
      float d = length(p);
      // Crisp stylized glowing solar disc + soft warm corona halo.
      float core = 1.0 - smoothstep(0.24, 0.29, d);
      float innerHalo = exp(-d * 3.8) * 0.65;
      float outerHalo = exp(-d * 1.9) * (0.22 + 0.26 * uSunset);
      float alpha = clamp(core + innerHalo + outerHalo, 0.0, 1.0);
      if (alpha < 0.008) discard;
      vec3 coreCol = mix(vec3(1.0, 0.98, 0.88), vec3(1.0, 0.82, 0.56), uSunset * 0.75);
      vec3 haloCol = mix(vec3(1.0, 0.86, 0.56), vec3(1.0, 0.46, 0.18), uSunset);
      vec3 col = mix(haloCol, coreCol, clamp(core + innerHalo * 0.5, 0.0, 1.0));
      gl_FragColor = vec4(col, alpha);
    }
  `,
  transparent: true,
  depthWrite: false,
  fog: false
});

const sunMesh = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), sunMaterial);
sunMesh.frustumCulled = false;
sunMesh.renderOrder = -0.9;
scene.add(sunMesh);

const moonMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uEnhanced: { value: 1 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uEnhanced;
    varying vec2 vUv;
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      if (uEnhanced < 0.5) {
        if (abs(p.x) > 0.46 || abs(p.y) > 0.46) discard;
        gl_FragColor = vec4(0.85, 0.90, 1.0, 1.0);
        return;
      }
      float d = length(p);
      float disc = 1.0 - smoothstep(0.32, 0.36, d);
      // Subtle stylized maria craters across the moon face.
      float c1 = smoothstep(0.14, 0.05, length(p - vec2(-0.10, 0.08)));
      float c2 = smoothstep(0.11, 0.04, length(p - vec2(0.11, -0.07)));
      float c3 = smoothstep(0.08, 0.03, length(p - vec2(0.02, 0.14)));
      float shade = 1.0 - (c1 * 0.16 + c2 * 0.14 + c3 * 0.11);
      // Gentle limb darkening and cool silver atmospheric halo.
      float limb = 1.0 - smoothstep(0.12, 0.35, d) * 0.14;
      float halo = exp(-d * 3.4) * 0.34;
      float alpha = clamp(disc + halo, 0.0, 1.0);
      if (alpha < 0.008) discard;
      vec3 discCol = vec3(0.89, 0.94, 1.0) * shade * limb;
      vec3 haloCol = vec3(0.48, 0.66, 0.96);
      vec3 col = mix(haloCol, discCol, disc);
      gl_FragColor = vec4(col, alpha);
    }
  `,
  transparent: true,
  depthWrite: false,
  fog: false
});

const moonMesh = new THREE.Mesh(new THREE.PlaneGeometry(78, 78), moonMaterial);
moonMesh.frustumCulled = false;
moonMesh.renderOrder = -0.9;
scene.add(moonMesh);

/* ---------- Multi-tone twinkling starfield ---------- */

const STAR_COUNT = 640;
const starPositions = new Float32Array(STAR_COUNT * 3);
const starColors = new Float32Array(STAR_COUNT * 3);
const starSizes = new Float32Array(STAR_COUNT);
const starPhases = new Float32Array(STAR_COUNT);
{
  const rand = mulberry32(0x51A2C0DE);
  const tints = [
    [1.0, 0.98, 0.94],
    [0.82, 0.91, 1.0],
    [1.0, 0.88, 0.72],
    [0.74, 0.86, 1.0],
    [0.96, 0.96, 1.0]
  ];
  for (let i = 0; i < STAR_COUNT; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const radius = 560;
    starPositions[i * 3] = Math.cos(theta) * Math.sin(phi) * radius;
    starPositions[i * 3 + 1] = Math.cos(phi) * radius;
    starPositions[i * 3 + 2] = Math.sin(theta) * Math.sin(phi) * radius;
    const tint = tints[(rand() * tints.length) | 0];
    starColors[i * 3] = tint[0];
    starColors[i * 3 + 1] = tint[1];
    starColors[i * 3 + 2] = tint[2];
    const bright = rand();
    starSizes[i] = bright > 0.9 ? 2.8 + rand() * 1.4 : 1.3 + rand() * 1.3;
    starPhases[i] = rand() * Math.PI * 2;
  }
}
const starGeometry = new THREE.BufferGeometry();
starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
starGeometry.setAttribute('aColor', new THREE.BufferAttribute(starColors, 3));
starGeometry.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
starGeometry.setAttribute('aPhase', new THREE.BufferAttribute(starPhases, 1));

const starMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uOpacity: { value: 0 },
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    uEnhanced: { value: 1 }
  },
  vertexShader: `
    attribute vec3 aColor;
    attribute float aSize;
    attribute float aPhase;
    uniform float uTime;
    uniform float uPixelRatio;
    uniform float uEnhanced;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vColor = uEnhanced > 0.5 ? aColor : vec3(1.0);
      float twinkle = uEnhanced > 0.5
        ? 0.68 + 0.32 * sin(uTime * (1.4 + fract(aPhase) * 2.2) + aPhase * 6.0)
        : 1.0;
      float horizonFade = smoothstep(-0.02, 0.16, normalize(position).y);
      vAlpha = twinkle * horizonFade;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = (uEnhanced > 0.5 ? aSize : 1.7) * uPixelRatio;
      gl_Position = projectionMatrix * mvPosition;
    }
  `,
  fragmentShader: `
    uniform float uOpacity;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vec2 c = gl_PointCoord - vec2(0.5);
      float r = length(c);
      if (r > 0.5) discard;
      float soft = 1.0 - smoothstep(0.15, 0.5, r);
      gl_FragColor = vec4(vColor, uOpacity * vAlpha * soft);
    }
  `,
  transparent: true,
  depthWrite: false,
  fog: false
});
const stars = new THREE.Points(starGeometry, starMaterial);
stars.frustumCulled = false;
stars.renderOrder = -0.8;
scene.add(stars);

/* ---------- Drifting stylized voxel cloud deck ---------- */

const CLOUD_COUNT = 96;
const CLOUD_SPAN = 460;
const CLOUD_ALTITUDE = 114;
const cloudSpecs = [];
{
  const rand = mulberry32(0xC10D5EED);
  for (let i = 0; i < CLOUD_COUNT; i++) {
    cloudSpecs.push({
      x: (rand() - 0.5) * CLOUD_SPAN,
      z: (rand() - 0.5) * CLOUD_SPAN,
      y: CLOUD_ALTITUDE + (rand() - 0.5) * 9,
      sx: 18 + rand() * 34,
      sy: 2.6 + rand() * 2.8,
      sz: 12 + rand() * 26
    });
  }
}

const cloudMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTopColor: { value: new THREE.Color(0xffffff) },
    uBottomColor: { value: new THREE.Color(0xb8cbe0) },
    uSunColor: { value: new THREE.Color(0xfff1cc) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunset: { value: 0 },
    uFogColor: { value: fogColor },
    uOpacity: { value: 0.82 }
  },
  vertexShader: `
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    void main() {
      vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      vNormal = normalize(mat3(instanceMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: `
    uniform vec3 uTopColor;
    uniform vec3 uBottomColor;
    uniform vec3 uSunColor;
    uniform vec3 uSunDir;
    uniform float uSunset;
    uniform vec3 uFogColor;
    uniform float uOpacity;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    void main() {
      vec3 N = normalize(vNormal);
      float topMix = smoothstep(-0.3, 0.8, N.y);
      vec3 col = mix(uBottomColor, uTopColor, topMix);
      float sunFace = max(dot(N, normalize(uSunDir)), 0.0);
      col += uSunColor * sunFace * (0.18 + 0.42 * uSunset);
      // Warm underbelly glow at sunrise and sunset.
      float under = max(-N.y, 0.0);
      col += vec3(1.0, 0.46, 0.24) * under * uSunset * 0.34;
      float horizDist = length(vWorldPos.xz - cameraPosition.xz);
      float edgeFade = 1.0 - smoothstep(135.0, 220.0, horizDist);
      if (edgeFade < 0.005) discard;
      col = mix(col, uFogColor, smoothstep(105.0, 215.0, horizDist) * 0.72);
      gl_FragColor = vec4(col, uOpacity * edgeFade);
      #include <colorspace_fragment>
    }
  `,
  transparent: true,
  depthWrite: false,
  fog: false
});

const cloudMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cloudMaterial, CLOUD_COUNT);
cloudMesh.frustumCulled = false;
cloudMesh.renderOrder = -0.5;
const cloudDummy = new THREE.Object3D();
scene.add(cloudMesh);

function updateCloudDeck(time) {
  cloudMesh.visible = skyEnhanced && underwaterBlend < 0.5 && lavaBlend < 0.5;
  if (!cloudMesh.visible) return;
  const cx = camera.position.x;
  const cz = camera.position.z;
  const half = CLOUD_SPAN * 0.5;
  const drift = time * 1.35;
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const c = cloudSpecs[i];
    let rx = ((c.x + drift - cx + half) % CLOUD_SPAN + CLOUD_SPAN) % CLOUD_SPAN - half;
    let rz = ((c.z - cz + half) % CLOUD_SPAN + CLOUD_SPAN) % CLOUD_SPAN - half;
    cloudDummy.position.set(cx + rx, c.y, cz + rz);
    cloudDummy.scale.set(c.sx, c.sy, c.sz);
    cloudDummy.updateMatrix();
    cloudMesh.setMatrixAt(i, cloudDummy.matrix);
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
}

const ambientLight = new THREE.AmbientLight(0xbfd4ff, 0.5);
scene.add(ambientLight);
const sunLight = new THREE.DirectionalLight(0xfff1c8, 1.1);
scene.add(sunLight);
scene.add(sunLight.target);

export function setSkyEnhanced(on) {
  skyEnhanced = !!on;
  const val = skyEnhanced ? 1 : 0;
  sunMaterial.uniforms.uEnhanced.value = val;
  moonMaterial.uniforms.uEnhanced.value = val;
  starMaterial.uniforms.uEnhanced.value = val;
  cloudMesh.visible = skyEnhanced;
  applyDayNight();
}

/** How much of the five-beacon lattice is awake (0..1); deepens the night aurora. */
export function setSkyBeaconRatio(ratio) {
  beaconAuroraRatio = Math.max(0, Math.min(1, Number(ratio) || 0));
  skyMaterial.uniforms.uAurora.value = beaconAuroraRatio;
}

/** Live light temperatures for entities and the held item. */
export function skyLightingState() {
  return {
    skyColor: currentSkyLight,
    ambientColor: currentAmbient,
    blockColor: currentBlockLight,
    sunColor: currentSunColor,
    sunDir: SUN_DIR,
    daylight,
    sunset: twilightNow,
    enhanced: skyEnhanced
  };
}

export function clockHours() {
  return (dayTime * 24 + 6) % 24;
}

export function formatClock() {
  const totalMinutes = Math.floor(clockHours() * 60) % (24 * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

export function isNight() {
  return sunHeight < -0.04;
}

function updateSkyObjects() {
  const radius = 420;

  sunMesh.position.copy(camera.position).addScaledVector(SUN_DIR, radius);
  sunMesh.lookAt(camera.position);
  sunMesh.visible = SUN_DIR.y > -0.14;

  moonMesh.position.copy(camera.position).addScaledVector(MOON_DIR, radius);
  moonMesh.lookAt(camera.position);
  moonMesh.visible = MOON_DIR.y > -0.12;

  stars.position.copy(camera.position);

  sunLight.position.copy(camera.position).addScaledVector(SUN_DIR, 120);
  sunLight.target.position.copy(camera.position);
  sunLight.target.updateMatrixWorld();
}

const CLOUD_TOP_DAY = new THREE.Color(0xfdfbf7);
const CLOUD_TOP_SUNSET = new THREE.Color(0xffc99e);
const CLOUD_TOP_NIGHT = new THREE.Color(0x1b294a);
const CLOUD_BOT_DAY = new THREE.Color(0xb4c9e0);
const CLOUD_BOT_SUNSET = new THREE.Color(0xa66168);
const CLOUD_BOT_NIGHT = new THREE.Color(0x0c152b);

export function applyDayNight() {
  const angle = dayTime * Math.PI * 2;
  SUN_DIR.set(Math.cos(angle), Math.sin(angle), 0.28).normalize();
  MOON_DIR.copy(SUN_DIR).negate();
  sunHeight = SUN_DIR.y;

  daylight = smoothstep(-0.14, 0.22, sunHeight);
  const twilight = Math.exp(-Math.pow(sunHeight / 0.2, 2));
  twilightNow = twilight;

  const dZen = skyEnhanced ? DAY_ZENITH : CLASSIC_DAY_ZENITH;
  const dHor = skyEnhanced ? DAY_HORIZON : CLASSIC_DAY_HORIZON;
  const sZen = skyEnhanced ? SUNSET_ZENITH : CLASSIC_SUNSET_ZENITH;
  const sHor = skyEnhanced ? SUNSET_HORIZON : CLASSIC_SUNSET_HORIZON;
  const nZen = skyEnhanced ? NIGHT_ZENITH : CLASSIC_NIGHT_ZENITH;
  const nHor = skyEnhanced ? NIGHT_HORIZON : CLASSIC_NIGHT_HORIZON;

  skyZenithColor.copy(nZen).lerp(dZen, daylight);
  skyHorizonColor.copy(nHor).lerp(dHor, daylight);
  skyZenithColor.lerp(sZen, twilight * 0.55);
  skyHorizonColor.lerp(sHor, twilight * 0.9);

  skyMaterial.uniforms.uZenith.value.copy(skyZenithColor);
  skyMaterial.uniforms.uHorizon.value.copy(skyHorizonColor);
  skyMaterial.uniforms.uSunDir.value.copy(SUN_DIR);
  skyMaterial.uniforms.uSunset.value = twilight;
  skyMaterial.uniforms.uDaylight.value = daylight;

  currentSkyLight.copy(SKY_LIGHT_NIGHT).lerp(SKY_LIGHT_DAY, daylight).lerp(SKY_LIGHT_SUNSET, twilight * 0.58);
  currentAmbient.copy(AMBIENT_NIGHT).lerp(AMBIENT_DAY, daylight).lerp(AMBIENT_SUNSET, twilight * 0.45);
  currentSunColor.copy(SUN_COLOR_DAY).lerp(SUN_COLOR_SUNSET, twilight * 0.85);
  skyMaterial.uniforms.uSunColor.value.copy(currentSunColor);
  sunMaterial.uniforms.uSunset.value = twilight;

  // Clouds track sky palette seamlessly across sunrise, noon, dusk and midnight.
  cloudMaterial.uniforms.uTopColor.value
    .copy(CLOUD_TOP_NIGHT).lerp(CLOUD_TOP_DAY, daylight).lerp(CLOUD_TOP_SUNSET, twilight * 0.72);
  cloudMaterial.uniforms.uBottomColor.value
    .copy(CLOUD_BOT_NIGHT).lerp(CLOUD_BOT_DAY, daylight).lerp(CLOUD_BOT_SUNSET, twilight * 0.65);
  cloudMaterial.uniforms.uSunColor.value.copy(currentSunColor);
  cloudMaterial.uniforms.uSunDir.value.copy(SUN_DIR);
  cloudMaterial.uniforms.uSunset.value = twilight;
  cloudMaterial.uniforms.uOpacity.value = lerp(0.42, 0.86, daylight);

  fogColor.copy(skyHorizonColor);
  scene.fog.color.copy(fogColor);
  renderer.setClearColor(fogColor, 1);

  const skyUniformDay = 0.06 + 0.94 * daylight;
  for (const material of terrainMaterials) {
    material.uniforms.uDay.value = skyUniformDay;
    material.uniforms.uSkyLightColor.value.copy(currentSkyLight);
    material.uniforms.uAmbientColor.value.copy(currentAmbient);
    material.uniforms.uSunDir.value.copy(SUN_DIR);
    material.uniforms.uSunColor.value.copy(currentSunColor);
    material.uniforms.uSunset.value = twilight;
    material.uniforms.uZenithColor.value.copy(skyZenithColor);
    material.uniforms.uHorizonColor.value.copy(skyHorizonColor);
  }

  ambientLight.intensity = 0.12 + 0.48 * daylight;
  ambientLight.color.setRGB(
    lerp(0.42, 0.85, daylight),
    lerp(0.5, 0.9, daylight),
    lerp(0.75, 1.0, daylight)
  );
  sunLight.intensity = 0.08 + 0.96 * daylight;
  sunLight.color.setRGB(
    1.0,
    lerp(0.55, 0.95, daylight),
    lerp(0.32, 0.82, daylight)
  );

  starMaterial.uniforms.uOpacity.value = (1 - daylight) * 0.92;
  updateSkyObjects();
}

export function updateDayNight(dt) {
  if (timeScale > 0) {
    dayTime = (dayTime + (dt * timeScale) / DAY_LENGTH_SECONDS) % 1;
  }
  applyDayNight();
}

/**
 * The water's living look: the clock the swells and ripples run on, the gentle
 * torch-fire flicker, the drifting cloud layer, and the murk that closes in
 * once the camera goes under. Both keep running behind a paused screen, so the
 * sea seen through the instructions never hangs mid-swell.
 */
let waterTime = 0;
let underwaterBlend = 0;
let waterTintShown = -1;
const UNDERWATER_FOG_COLOR = new THREE.Color(0x0c3d5e);
const underwaterScratch = new THREE.Color();
const waterTintEl = document.getElementById('water-tint');
const UNDERWATER_FOG_NEAR = 0.5;
const UNDERWATER_FOG_FAR = 24;
let lavaBlend = 0;
let lavaTintShown = -1;
const LAVA_FOG_COLOR = new THREE.Color(0xc8410c);
const lavaTintEl = document.getElementById('lava-tint');
const LAVA_FOG_NEAR = 0.1;
const LAVA_FOG_FAR = 2.5;

export function updateWaterLook(dt, headUnderwater, headInLava = false) {
  waterTime += dt;

  const target = headUnderwater ? 1 : 0;
  underwaterBlend += (target - underwaterBlend) * Math.min(1, dt * 5);
  if (Math.abs(target - underwaterBlend) < 0.003) underwaterBlend = target;
  const b = underwaterBlend;

  const lavaTarget = headInLava ? 1 : 0;
  lavaBlend += (lavaTarget - lavaBlend) * Math.min(1, dt * 8);
  if (Math.abs(lavaTarget - lavaBlend) < 0.003) lavaBlend = lavaTarget;
  const l = lavaBlend;

  // Subtle organic firelight flicker for torches, lava and lit furnaces.
  const flicker = 1 + 0.032 * Math.sin(waterTime * 7.3) + 0.018 * Math.sin(waterTime * 16.9 + 1.1);
  currentBlockLight.copy(BLOCK_LIGHT_BASE).multiplyScalar(flicker);

  const fogNear = lerp(lerp(FOG_NEAR, UNDERWATER_FOG_NEAR, b), LAVA_FOG_NEAR, l);
  const fogFar = lerp(lerp(FOG_FAR, UNDERWATER_FOG_FAR, b), LAVA_FOG_FAR, l);
  for (const material of terrainMaterials) {
    material.uniforms.uTime.value = waterTime;
    material.uniforms.uFogNear.value = fogNear;
    material.uniforms.uFogFar.value = fogFar;
    material.uniforms.uUnderwater.value = b;
    material.uniforms.uInLava.value = l;
    material.uniforms.uBlockLightColor.value.copy(currentBlockLight);
  }
  skyMaterial.uniforms.uTime.value = waterTime;
  starMaterial.uniforms.uTime.value = waterTime;

  underwaterScratch.copy(UNDERWATER_FOG_COLOR).multiplyScalar(0.15 + 0.85 * daylight);
  fogColor.copy(skyHorizonColor).lerp(underwaterScratch, b).lerp(LAVA_FOG_COLOR, l);
  scene.fog.color.copy(fogColor);
  scene.fog.near = fogNear;
  scene.fog.far = fogFar;
  renderer.setClearColor(fogColor, 1);

  updateCloudDeck(waterTime);

  const tint = Math.round(b * 30) / 30;
  if (tint !== waterTintShown) {
    waterTintEl.style.opacity = tint * 0.6;
    waterTintShown = tint;
  }
  const lavaTint = Math.round(l * 30) / 30;
  if (lavaTint !== lavaTintShown && lavaTintEl) {
    lavaTintEl.style.opacity = lavaTint;
    lavaTintShown = lavaTint;
  }
}

/*
 * The renderer, the scene, the camera, and the materials that paint terrain with.
 * Built once, at load, before any chunk exists: a WebGL context, a fog colour the
 * sky shader shares, the terrain shader that reads per-vertex light, and the three
 * materials every chunk mesh ends up in — opaque, cutout for leaves, and the
 * translucent one for water.
 */

import * as THREE from 'three';
import { atlasTexture, tileRect } from './atlas.js';
import { BLOCKS } from './blocks.js';
import {
  B, FOG_COLOR, FOG_FAR, FOG_NEAR, HALF_TEXEL, SKY_HORIZON, SKY_ZENITH
} from './config.js';

const TERRAIN_VERTEX_SHADER = `
  attribute float aSky;
  attribute float aBlock;
  attribute float aShade;
  attribute vec3 aNormal;
  attribute vec3 aTint;
  attribute vec2 aExtra;

  uniform float uTime;
  uniform float uEnhanced;

  varying vec2 vUv;
  varying float vSky;
  varying float vBlock;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vNormal;
  varying vec3 vTint;
  varying vec2 vExtra;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vSky = aSky;
    vBlock = aBlock;
    vShade = aShade;
    vNormal = aNormal;
    vTint = aTint;
    vExtra = aExtra;

    vec3 pos = position;
    vec3 worldPos = (modelMatrix * vec4(pos, 1.0)).xyz;

    #ifdef WATER
      // Swells read the world position, not the cell's own corner, so two chunks
      // meeting on an edge lift it the same way at the same instant. It is the
      // same promise the blended corner heights already make: shared edges move as one.
      float swell = sin(worldPos.x * 0.7 + worldPos.z * 0.4 + uTime * 1.15)
                  + 0.5 * sin(worldPos.z * 1.3 - uTime * 0.85)
                  + 0.35 * sin((worldPos.x - worldPos.z) * 2.1 + uTime * 1.9);
      pos.y += swell * 0.016;
      worldPos.y += swell * 0.016;
    #endif

    #ifdef CUTOUT
      // Gentle travelling breeze for foliage, crops and wild flora (aExtra.y > 0).
      // Purely decorative surface flora carries aExtra.y >= 1.5 so Classic mode
      // culls it cleanly without remeshing any chunk.
      float rawWind = aExtra.y;
      bool isDecor = rawWind >= 1.5;
      if (isDecor && uEnhanced < 0.5) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      float windAmt = isDecor ? max(rawWind - 2.0, 0.0) : rawWind;
      if (uEnhanced > 0.5 && windAmt > 0.001) {
        float phase = worldPos.x * 0.42 + worldPos.z * 0.37 + worldPos.y * 0.25;
        float gust = sin(uTime * 1.65 + phase) + 0.45 * sin(uTime * 3.1 - phase * 1.4);
        float sway = gust * 0.048 * windAmt;
        pos.x += sway;
        pos.z += sway * 0.65;
        worldPos.x += sway;
        worldPos.z += sway * 0.65;
      }
    #endif

    vWorldPos = worldPos;
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const TERRAIN_FRAGMENT_SHADER = `
  uniform sampler2D uMap;
  uniform float uDay;
  uniform float uEnhanced;
  uniform vec3 uSkyLightColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uBlockLightColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunset;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uUnderwater;
  uniform float uInLava;
  uniform float uOpacity;
  uniform float uTime;
  #ifdef WATER
    uniform vec4 uWaterTile;
    uniform vec3 uZenithColor;
    uniform vec3 uHorizonColor;
  #endif

  varying vec2 vUv;
  varying float vSky;
  varying float vBlock;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vNormal;
  varying vec3 vTint;
  varying vec2 vExtra;
  varying vec3 vWorldPos;

  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec2 sampleUv = vUv;
    #ifdef WATER
      // Ripples wander in world space, so the shimmer runs across a whole sea
      // instead of restarting at every block seam, and the clamp keeps it inside
      // the water tile so a wave never smears a neighbour's pixels into the surface.
      vec2 ripple = vec2(
        sin(vWorldPos.z * 1.6 + uTime * 1.4)
          + 0.6 * sin(vWorldPos.z * 3.7 - vWorldPos.x * 1.1 - uTime * 2.2),
        cos(vWorldPos.x * 1.5 - uTime * 1.2)
          + 0.6 * cos(vWorldPos.x * 3.3 + vWorldPos.z * 0.9 + uTime * 1.8)
      );
      sampleUv = clamp(
        vUv + ripple * ${(1.5 * HALF_TEXEL).toFixed(6)},
        uWaterTile.xy + vec2(${HALF_TEXEL.toFixed(6)}),
        uWaterTile.zw - vec2(${HALF_TEXEL.toFixed(6)})
      );
    #endif

    vec4 texel = texture2D(uMap, sampleUv);
    #ifdef CUTOUT
      if (texel.a < 0.5) discard;
    #endif

    if (uEnhanced < 0.5) {
      float lit = max(max(vSky * uDay, vBlock), 0.045);
      vec3 color = texel.rgb * vShade * lit;
      float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
      color = mix(color, uFogColor, fogFactor);
      gl_FragColor = vec4(color, texel.a * uOpacity);
      #include <colorspace_fragment>
      return;
    }

    vec3 albedo = texel.rgb * vTint;

    // Subtle macro world-space variation so broad cliffs, sand and meadows read
    // as painterly natural terrain instead of repeating a 1-block grid.
    #ifndef WATER
      float macro = valueNoise2(vWorldPos.xz * 0.14 + vec2(vWorldPos.y * 0.09, -vWorldPos.y * 0.07));
      albedo *= mix(0.95, 1.05, macro);
    #endif

    vec3 N = normalize(vNormal);
    vec3 sunDir = normalize(uSunDir);
    float sunDot = dot(N, sunDir);
    float sunFace = max(sunDot, 0.0);
    float backBounce = max(-sunDot, 0.0);

    // Separate sky light (warm sunlight / cool twilight-moonlight) from warm
    // firelight (torches, lava, lit furnace) and deep indigo cave shadow floor.
    vec3 caveFloor = vec3(0.022, 0.032, 0.056);
    float sunStrength = smoothstep(0.08, 0.55, uDay);
    vec3 skyDirect = uSkyLightColor * (0.76 + sunFace * 0.42 * sunStrength);
    vec3 skyBounce = uAmbientColor * (0.32 + backBounce * 0.18 + max(N.y, 0.0) * 0.16);
    vec3 skyContrib = (skyDirect + skyBounce * (0.55 + 0.45 * uDay)) * vSky;

    // Warm torch & lava light, slightly lifted in dark interiors so firelight feels cozy.
    vec3 blockContrib = uBlockLightColor * vBlock * 1.12;

    // Combine sky and firelight smoothly so torches still warm moonlit or shaded areas.
    vec3 lightRGB = max(skyContrib, caveFloor) + blockContrib * (1.0 - skyContrib * 0.38);
    // Re-shape face shade slightly so dynamic directional shading leads while AO stays crisp.
    float aoShade = mix(0.84, 1.0, clamp(vShade, 0.0, 1.0)) * (0.35 + 0.65 * clamp(vShade, 0.0, 1.0));
    vec3 color = albedo * lightRGB * (aoShade * 1.08);

    // Self-luminous glow for lava, torch flames, lit beacons, lit furnace mouths and runes.
    float emissive = vExtra.x;
    if (emissive > 0.001) {
      color = max(color, albedo * (0.85 + emissive * 0.85));
      color += albedo * emissive * 0.35;
    }

    float outAlpha = texel.a * uOpacity;
    vec3 viewVec = vWorldPos - cameraPosition;
    vec3 viewDir = normalize(viewVec);

    #ifdef WATER
      // Animated surface wave normal for Fresnel sky reflection & sun/moon glints.
      float w1 = cos(vWorldPos.x * 1.45 + vWorldPos.z * 0.85 + uTime * 1.55);
      float w2 = sin(vWorldPos.z * 1.85 - vWorldPos.x * 1.15 - uTime * 1.95);
      float w3 = cos((vWorldPos.x - vWorldPos.z) * 2.9 + uTime * 2.35);
      vec3 waveN = normalize(N + vec3((w1 + 0.45 * w3) * 0.075, 0.0, (w2 - 0.45 * w3) * 0.075));

      float ndotv = clamp(dot(waveN, -viewDir), 0.0, 1.0);
      float fresnel = pow(1.0 - ndotv, 3.2);
      vec3 reflDir = reflect(viewDir, waveN);
      float reflH = clamp(reflDir.y, 0.0, 1.0);
      vec3 skyRefl = mix(uHorizonColor, uZenithColor, pow(reflH, 0.55));

      // Sun specular sparkle by day, soft silver moon glint by night.
      vec3 halfSun = normalize(sunDir - viewDir);
      float sunSpec = pow(max(dot(waveN, halfSun), 0.0), 72.0) * smoothstep(0.05, 0.35, uDay);
      vec3 moonDir = -sunDir;
      vec3 halfMoon = normalize(moonDir - viewDir);
      float moonSpec = pow(max(dot(waveN, halfMoon), 0.0), 48.0) * (1.0 - smoothstep(0.05, 0.35, uDay));

      // Turquoise tint shift and subtle foamy shimmer near shallow edges/crests.
      float foam = smoothstep(0.72, 1.0, abs(w1 * w2)) * 0.14 * max(N.y, 0.0);
      color = mix(color, skyRefl * (0.45 + 0.55 * vSky), fresnel * 0.62 * (1.0 - uUnderwater));
      color += uSunColor * sunSpec * (0.95 + 0.65 * uSunset) * vSky;
      color += vec3(0.62, 0.78, 1.0) * moonSpec * 0.48 * vSky;
      color += vec3(0.82, 0.94, 0.98) * foam * (0.25 + 0.75 * uDay) * vSky;
      outAlpha = clamp(mix(uOpacity * 0.88, 0.96, fresnel * 0.65), 0.55, 0.96);
    #endif

    // Aerial perspective: distance fog + subtle low-altitude valley mist + Mie sun scatter.
    float dryMask = (1.0 - uUnderwater) * (1.0 - uInLava);
    float distFog = smoothstep(uFogNear, uFogFar, vFogDepth);
    float valleyBand = exp(-max(vWorldPos.y - 44.0, 0.0) * 0.065);
    float valleyMist = valleyBand * smoothstep(22.0, uFogFar * 0.92, vFogDepth)
      * (0.18 + 0.28 * uSunset) * dryMask;
    float fogFactor = clamp(distFog + valleyMist * (1.0 - distFog), 0.0, 1.0);

    float sunView = max(dot(viewDir, sunDir), 0.0);
    float mie = pow(sunView, 5.0) * (0.22 + 0.58 * uSunset) * smoothstep(0.05, 0.4, uDay) * dryMask;
    vec3 scatterFog = uFogColor + uSunColor * mie * 0.55;
    color = mix(color, scatterFog, fogFactor);

    // Filmic tone mapping for rich, non-clipped highlights and deep atmospheric contrast.
    color = acesFilm(color * 1.12);

    gl_FragColor = vec4(color, outAlpha);
    #include <colorspace_fragment>
  }
`;

const viewport = document.getElementById('viewport');
export const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(FOG_COLOR, 1);
viewport.appendChild(renderer.domElement);

export const scene = new THREE.Scene();
export const fogColor = new THREE.Color(FOG_COLOR);
scene.fog = new THREE.Fog(fogColor, FOG_NEAR, FOG_FAR);

export const skyMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uZenith: { value: new THREE.Color(SKY_ZENITH) },
    uHorizon: { value: new THREE.Color(SKY_HORIZON) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(0xfff1c8) },
    uSunset: { value: 0 },
    uDaylight: { value: 1 },
    uTime: { value: 0 },
    uAurora: { value: 0 },
    uEnhanced: { value: 1 }
  },
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 uZenith;
    uniform vec3 uHorizon;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform float uSunset;
    uniform float uDaylight;
    uniform float uTime;
    uniform float uAurora;
    uniform float uEnhanced;
    varying vec3 vDir;

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    float hash21(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    float noise2(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }

    void main() {
      vec3 dir = normalize(vDir);
      vec3 sunDir = normalize(uSunDir);
      float h = clamp(dir.y, 0.0, 1.0);

      if (uEnhanced < 0.5) {
        vec3 color = mix(uHorizon, uZenith, pow(h, 0.62));
        float sunAmount = max(dot(dir, sunDir), 0.0);
        color += vec3(1.0, 0.44, 0.13) * uSunset * pow(sunAmount, 6.0) * 0.45;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        return;
      }

      // Multi-band atmospheric dome: horizon haze -> mid-sky -> deep zenith.
      vec3 midSky = mix(uHorizon, uZenith, 0.48);
      vec3 color = mix(uHorizon, midSky, smoothstep(0.0, 0.28, h));
      color = mix(color, uZenith, pow(smoothstep(0.16, 1.0, h), 0.82));

      // Warm horizon scattering toward the sun + soft violet twilight belt opposite it.
      float sunDot = dot(dir, sunDir);
      float sunAmount = max(sunDot, 0.0);
      float horizonBand = exp(-abs(dir.y) * 5.2);
      color += uSunColor * pow(sunAmount, 4.0) * (0.14 + 0.55 * uSunset) * (0.4 + 0.6 * horizonBand);
      color += vec3(1.0, 0.46, 0.18) * pow(sunAmount, 16.0) * (0.2 + 0.65 * uSunset);
      float antiSolar = max(-sunDot, 0.0);
      color += vec3(0.32, 0.16, 0.44) * antiSolar * uSunset * horizonBand * 0.35;

      // Subtle night-time Milky Way ribbon and beacon-awakened high-altitude aurora.
      float nightMask = (1.0 - smoothstep(0.02, 0.32, uDaylight)) * smoothstep(0.06, 0.45, h);
      if (nightMask > 0.001) {
        vec2 skyUv = dir.xz / (dir.y + 0.35);
        float bandAxis = abs(dir.x * 0.68 - dir.z * 0.73 + dir.y * 0.18);
        float milky = exp(-bandAxis * bandAxis * 12.0);
        float dust = noise2(skyUv * 2.8 + vec2(1.7, -3.1)) * 0.6 + noise2(skyUv * 6.5) * 0.4;
        color += vec3(0.14, 0.19, 0.32) * milky * dust * nightMask * 0.65;

        // Aurora curtain intensifies gently as beacons come online (uAurora: 0.18..1.0).
        float aurBand = exp(-pow((dir.y - 0.34) * 5.0, 2.0));
        float waveA = noise2(vec2(dir.x * 3.2 + uTime * 0.045, dir.z * 2.2 - uTime * 0.025));
        float waveB = noise2(vec2(dir.x * 7.0 - uTime * 0.07, dir.y * 4.0 + uTime * 0.03));
        float curtain = smoothstep(0.42, 0.85, waveA * 0.65 + waveB * 0.35) * aurBand;
        vec3 aurColor = mix(vec3(0.12, 0.85, 0.76), vec3(0.48, 0.34, 0.92), clamp(waveB * 1.2, 0.0, 1.0));
        color += aurColor * curtain * nightMask * (0.12 + 0.38 * uAurora);
      }

      // Softly darken below the horizon into the fog colour.
      color = mix(uHorizon * 0.92, color, smoothstep(-0.08, 0.03, dir.y));
      color = acesFilm(color * 1.08);
      gl_FragColor = vec4(color, 1.0);
      #include <colorspace_fragment>
    }
  `,
  side: THREE.BackSide,
  depthWrite: false
});

export const skyDome = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), skyMaterial);
skyDome.frustumCulled = false;
skyDome.renderOrder = -1;
scene.add(skyDome);

export const terrainMaterials = [];

function createTerrainMaterial(options = {}) {
  const defines = (options.cutout ? '#define CUTOUT\n' : '')
    + (options.water ? '#define WATER\n' : '');
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: atlasTexture },
      uDay: { value: 1 },
      uEnhanced: { value: 1 },
      uSkyLightColor: { value: new THREE.Color(0xfff9ee) },
      uAmbientColor: { value: new THREE.Color(0x6d8eb8) },
      uBlockLightColor: { value: new THREE.Color(0xffb562) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xfff1c8) },
      uSunset: { value: 0 },
      uFogColor: { value: fogColor },
      uFogNear: { value: FOG_NEAR },
      uFogFar: { value: FOG_FAR },
      uUnderwater: { value: 0 },
      uInLava: { value: 0 },
      uOpacity: { value: options.opacity ?? 1 },
      uTime: { value: 0 },
      uWaterTile: { value: options.waterTile ?? new THREE.Vector4(0, 0, 1, 1) },
      uZenithColor: { value: new THREE.Color(SKY_ZENITH) },
      uHorizonColor: { value: new THREE.Color(SKY_HORIZON) }
    },
    vertexShader: defines + TERRAIN_VERTEX_SHADER,
    fragmentShader: defines + TERRAIN_FRAGMENT_SHADER,
    transparent: !!options.transparent,
    depthWrite: options.depthWrite !== false,
    side: options.doubleSide ? THREE.DoubleSide : THREE.FrontSide
  });
  terrainMaterials.push(material);
  return material;
}

export const opaqueMaterial = createTerrainMaterial();
export const cutoutMaterial = createTerrainMaterial({ cutout: true, doubleSide: true });
// All water depths share one atlas tile, so one rect bounds the shimmer for every
// surface, skirt and stream the meshers draw with this material.
const waterTileRect = tileRect(BLOCKS[B.WATER].tileSide);
export const waterMaterial = createTerrainMaterial({
  transparent: true,
  opacity: 0.74,
  doubleSide: true,
  depthWrite: false,
  water: true,
  waterTile: new THREE.Vector4(
    waterTileRect.u0, waterTileRect.vBottom, waterTileRect.u1, waterTileRect.vTop
  )
});

/** Switch all terrain and sky shaders live between High (enhanced) and Classic. */
export function setRenderEnhanced(on) {
  const val = on ? 1 : 0;
  skyMaterial.uniforms.uEnhanced.value = val;
  for (const material of terrainMaterials) {
    material.uniforms.uEnhanced.value = val;
  }
}

/* ---------- Shared soft ground contact shadow for mobs, drops and co-op avatars ---------- */

let shadowGeometry = null;
let shadowMaterial = null;

function ensureShadowAssets() {
  if (shadowGeometry) return;
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(6, 10, 20, 0.56)');
  grad.addColorStop(0.55, 'rgba(6, 10, 20, 0.28)');
  grad.addColorStop(1, 'rgba(6, 10, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  shadowGeometry = new THREE.PlaneGeometry(2, 2);
  shadowGeometry.rotateX(-Math.PI / 2);
  shadowMaterial = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  });
}

/** A lightweight radial shadow disc placed beneath grounded entities. */
export function createContactShadow(radius = 0.45) {
  ensureShadowAssets();
  const mesh = new THREE.Mesh(shadowGeometry, shadowMaterial);
  mesh.scale.set(radius, 1, radius);
  mesh.position.y = 0.025;
  mesh.renderOrder = 0.5;
  return mesh;
}

export const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.rotation.order = 'YXZ';

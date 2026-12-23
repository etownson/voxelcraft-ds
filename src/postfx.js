/*
 * Lightweight zero-dependency post-processing for High graphics mode:
 * renders the world to an offscreen multisampled target, extracts luminous
 * highlights (beacons, sun corona, lava, torches, essence orbs) into a
 * quarter-resolution 2-pass Gaussian bloom buffer, and composites them back
 * with a subtle peripheral vignette. Bypassed completely in Classic mode.
 */

import * as THREE from 'three';
import { renderer } from './render.js';

let enabled = true;
let initialized = false;
let sceneTarget = null;
let bloomA = null;
let bloomB = null;
let quadScene = null;
let quadCamera = null;
let quadMesh = null;
let extractMat = null;
let blurMat = null;
let compositeMat = null;
let targetW = 0;
let targetH = 0;

const FULLSCREEN_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const EXTRACT_FRAGMENT = `
  uniform sampler2D tDiffuse;
  varying vec2 vUv;
  void main() {
    vec3 col = texture2D(tDiffuse, vUv).rgb;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = smoothstep(0.92, 1.35, lum);
    vec3 bloom = col * soft;
    gl_FragColor = vec4(bloom, 1.0);
  }
`;

const BLUR_FRAGMENT = `
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel;
  uniform vec2 uDir;
  varying vec2 vUv;
  void main() {
    vec2 stepUv = uTexel * uDir;
    vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
    sum += texture2D(tDiffuse, vUv + stepUv * 1.384615).rgb * 0.316216;
    sum += texture2D(tDiffuse, vUv - stepUv * 1.384615).rgb * 0.316216;
    sum += texture2D(tDiffuse, vUv + stepUv * 3.230769).rgb * 0.070270;
    sum += texture2D(tDiffuse, vUv - stepUv * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const COMPOSITE_FRAGMENT = `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float uBloomStrength;
  varying vec2 vUv;
  void main() {
    vec3 base = texture2D(tScene, vUv).rgb;
    vec3 bloom = texture2D(tBloom, vUv).rgb;
    vec3 col = base + bloom * uBloomStrength;

    // Gentle peripheral vignette that frames vistas without muddying the HUD.
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    float vig = 1.0 - smoothstep(0.65, 2.25, r2) * 0.14;
    col *= vig;

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

function ensureTargets() {
  const dpr = renderer.getPixelRatio();
  const w = Math.max(1, Math.floor(window.innerWidth * dpr));
  const h = Math.max(1, Math.floor(window.innerHeight * dpr));
  if (initialized && w === targetW && h === targetH) return;

  targetW = w;
  targetH = h;
  const bw = Math.max(1, Math.floor(w / 4));
  const bh = Math.max(1, Math.floor(h / 4));

  if (sceneTarget) sceneTarget.dispose();
  if (bloomA) bloomA.dispose();
  if (bloomB) bloomB.dispose();

  const samples = renderer.capabilities.isWebGL2 ? 4 : 0;
  const rtType = renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
  sceneTarget = new THREE.WebGLRenderTarget(w, h, {
    type: rtType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples
  });
  bloomA = new THREE.WebGLRenderTarget(bw, bh, {
    type: rtType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });
  bloomB = new THREE.WebGLRenderTarget(bw, bh, {
    type: rtType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });

  if (!initialized) {
    quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quadScene = new THREE.Scene();
    const geom = new THREE.PlaneGeometry(2, 2);
    extractMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: EXTRACT_FRAGMENT,
      depthTest: false,
      depthWrite: false
    });
    blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1 / bw, 1 / bh) },
        uDir: { value: new THREE.Vector2(1, 0) }
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      depthTest: false,
      depthWrite: false
    });
    compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uBloomStrength: { value: 0.28 }
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false
    });
    quadMesh = new THREE.Mesh(geom, extractMat);
    quadMesh.frustumCulled = false;
    quadScene.add(quadMesh);
    initialized = true;
  } else {
    blurMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
  }
}

export function setPostFxEnabled(on) {
  enabled = !!on;
}

export function resizePostFx() {
  if (!initialized) return;
  targetW = 0;
  targetH = 0;
}

/** Render the world scene with optional subtle bloom and vignette. */
export function renderWorldScene(scene, camera) {
  if (!enabled) {
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    return;
  }

  ensureTargets();
  renderer.setRenderTarget(sceneTarget);
  renderer.clear();
  renderer.render(scene, camera);

  // Extract bright pixels into quarter-res bloomA.
  extractMat.uniforms.tDiffuse.value = sceneTarget.texture;
  quadMesh.material = extractMat;
  renderer.setRenderTarget(bloomA);
  renderer.render(quadScene, quadCamera);

  // Horizontal Gaussian blur bloomA -> bloomB.
  blurMat.uniforms.tDiffuse.value = bloomA.texture;
  blurMat.uniforms.uDir.value.set(1.25, 0);
  quadMesh.material = blurMat;
  renderer.setRenderTarget(bloomB);
  renderer.render(quadScene, quadCamera);

  // Vertical Gaussian blur bloomB -> bloomA.
  blurMat.uniforms.tDiffuse.value = bloomB.texture;
  blurMat.uniforms.uDir.value.set(0, 1.25);
  renderer.setRenderTarget(bloomA);
  renderer.render(quadScene, quadCamera);

  // Composite world + bloom + subtle vignette to screen.
  compositeMat.uniforms.tScene.value = sceneTarget.texture;
  compositeMat.uniforms.tBloom.value = bloomA.texture;
  quadMesh.material = compositeMat;
  renderer.setRenderTarget(null);
  renderer.render(quadScene, quadCamera);
}

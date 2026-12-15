import * as THREE from 'three';
import galaxyUrl from '../../assets/sky/milky-way-eso.webp';
import galaxyKtx from '../../assets/sky/milky-way-eso.ktx2';
import { loadPhotoTex } from './ktx2Tex';

const galaxyFallback = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
galaxyFallback.needsUpdate = true;

export const NIGHT_SKY = {
  tNightGalaxy: new THREE.Uniform<THREE.Texture>(galaxyFallback),
  uNightAmount: new THREE.Uniform(0),
  uNightClarity: new THREE.Uniform(new THREE.Vector2()),
  uNightMoon: new THREE.Uniform(new THREE.Vector3(0, -1, 0)),
  uNightSpin: new THREE.Uniform(0),
  uNightExposure: new THREE.Uniform(10),
};

let galaxyRequested = false;
export function loadNightGalaxy() {
  if (galaxyRequested) return;
  galaxyRequested = true;
  // 45.32：KTX2 壓縮版（4096×2048，顯示記憶體約 44 MB → 11 MB 以下）；KTX2 檔案壓縮時已上下翻轉（等同原本的 flipY）
  loadPhotoTex(galaxyKtx as unknown as string, galaxyUrl, { srgb: true, flipY: true, wrap: THREE.RepeatWrapping }, (texture) => {
    texture.wrapT = THREE.ClampToEdgeWrapping; texture.needsUpdate = true;
    NIGHT_SKY.tNightGalaxy.value = texture;
    galaxyFallback.dispose();
  }, () => { galaxyRequested = false; });
}

export const NIGHT_SKY_GLSL = `
uniform float uNightAmount, uNightSpin, uNightExposure;
uniform vec2 uNightClarity;
uniform vec3 uNightMoon;
uniform sampler2D tNightGalaxy;

vec2 nightHash(vec2 x) {
  vec3 h = fract(vec3(x.xyx) * vec3(0.1031, 0.1030, 0.0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.xx + h.yz) * h.zy);
}
float nightNoise(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(nightHash(i).x, nightHash(i + vec2(1,0)).x, f.x),
             mix(nightHash(i + vec2(0,1)).x, nightHash(i + vec2(1,1)).x, f.x), f.y);
}
float nightStars(vec2 uv, float grid, float chance, float angularPixel) {
  vec2 cell = uv * grid;
  vec2 h = nightHash(floor(cell));
  if (h.x < chance) return 0.0;
  vec2 p = fract(cell) - (0.22 + 0.56 * nightHash(floor(cell) + 13.0));
  float r = mix(0.025, 0.088, h.y * h.y);
  float aa = clamp(angularPixel * grid * 0.16, 0.004, 0.20);
  float spread = max(r, aa * 0.65);
  return (1.0 - smoothstep(spread * 0.22, spread + aa, length(p))) *
    (r * r / (spread * spread)) * mix(0.19, 0.95, pow(h.y, 3.0))
    + 0.085 * (1.0 - smoothstep(spread, spread * 3.8 + aa, length(p))) * h.y;
}
vec3 renderNightSky(vec3 d, float angularPixel) {
  float above = smoothstep(-0.055, 0.11, d.y);
  vec3 sky = mix(vec3(0.045, 0.070, 0.115), vec3(0.021, 0.043, 0.079), sqrt(max(d.y, 0.0)));
  if (d.y < -0.055) return sky;

  if (max(uNightClarity.x, uNightClarity.y) > 0.001) {
    const vec3 pole = vec3(0.0, 0.407, -0.914);
    vec3 stars = d * cos(uNightSpin) + cross(pole, d) * sin(uNightSpin)
      + pole * dot(pole, d) * (1.0 - cos(uNightSpin));
    vec2 uv = vec2(atan(stars.z, stars.x) / 6.2831853 + 0.5, acos(clamp(stars.y, -1.0, 1.0)) / 3.14159265);
    float star = nightStars(uv, 164.0, 0.990, angularPixel);
    sky += above * star * vec3(0.8, 0.87, 1.0) * uNightClarity.x;

    if (uNightClarity.y > 0.001) {
      vec3 galPole = normalize(vec3(0.76, 0.44, 0.54));
      vec3 galCore = normalize(cross(galPole, vec3(0.14, -0.90, -0.40)));
      vec3 galEast = cross(galPole, galCore);
      vec2 galUV = vec2(
        atan(dot(stars, galEast), dot(stars, galCore)) / 6.2831853 + 0.5,
        asin(clamp(dot(stars, galPole), -1.0, 1.0)) / 3.14159265 + 0.5
      );
      // Keep mip selection continuous across the panorama's longitude seam.
      vec2 dx = dFdx(galUV), dy = dFdy(galUV);
      dx.x -= floor(dx.x + 0.5);
      dy.x -= floor(dy.x + 0.5);
      vec3 photo = textureGrad(tNightGalaxy, galUV, dx, dy).rgb;
      sky += above * uNightClarity.y * pow(max(photo - 0.003, 0.0), vec3(0.72)) * 0.625;
    }
  }
  float moonAltitude = smoothstep(-0.018, 0.12, uNightMoon.y);
  float alignment = dot(d, uNightMoon);
  if (moonAltitude > 0.0 && alignment > 0.97) {
    const float radius = 0.0094;
    vec3 axis = normalize(cross(vec3(0.0, 1.0, 0.001), uNightMoon));
    vec2 p = vec2(dot(d, axis), dot(d, cross(uNightMoon, axis))) / radius;
    float r = length(p);
    float aa = min(0.65, max(0.015, angularPixel / radius));
    float disc = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
    float lit = smoothstep(-0.07, 0.18, sqrt(max(0.0, 1.0 - r * r)) + p.x * 0.36);
    float maria = 0.70 + nightNoise(p * 3.8 + 5.3) * 0.23 + nightNoise(p * 13.0) * 0.12;
    sky += moonAltitude * (vec3(0.80, 0.83, 0.90) * disc * lit * maria * 1.45
      + above * vec3(0.12, 0.19, 0.34) * exp(-r * 0.34) * 0.35);
  }
  return sky;
}
`;

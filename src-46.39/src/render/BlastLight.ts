import * as THREE from 'three';

export const BLAST_BRIGHTNESS = 5;

export const BLAST_LIGHT = {
  uBlastPosition: new THREE.Uniform(new THREE.Vector3()),
  uBlastEnergy: new THREE.Uniform(new THREE.Vector2()),
};

export const BLAST_LIGHT_GLSL = `
uniform vec3 uBlastPosition;
uniform vec2 uBlastEnergy;

float blastFalloff(float distanceSquared) {
  return 1.0 / (1.0 + distanceSquared / 380000000.0);
}
vec3 blastRadiance() {
  return vec3(1.0, 0.95, 0.87) * uBlastEnergy.x + vec3(1.0, 0.39, 0.12) * uBlastEnergy.y;
}
vec3 blastSky(vec3 eye, vec3 ray) {
  if (uBlastEnergy.x + uBlastEnergy.y < 0.001) return vec3(0.0);
  vec3 toBlast = uBlastPosition - eye;
  float d2 = dot(toBlast, toBlast);
  float toward = clamp(0.5 + 0.5 * dot(ray, toBlast * inversesqrt(max(1.0, d2))), 0.0, 1.0);
  return blastRadiance() * blastFalloff(d2) * (0.14 + 0.58 * toward * toward + 0.38 * pow(toward, 9.0));
}
vec3 blastWater(vec3 point, vec3 normal, vec3 view) {
  if (uBlastEnergy.x + uBlastEnergy.y < 0.001) return vec3(0.0);
  vec3 toBlast = uBlastPosition - point;
  float d2 = dot(toBlast, toBlast);
  vec3 light = toBlast * inversesqrt(max(1.0, d2));
  float facing = max(dot(normal, light), 0.0);
  float glint = max(dot(reflect(-light, normal), view), 0.0);
  vec3 waterScatter = vec3(0.40, 0.62, 0.75) * (0.79 + facing * 4.2);
  float reflection = (pow(glint, 24.0) * 0.64 + pow(glint, 115.0) * 2.1) * smoothstep(0.0, 0.21, facing);
  return blastRadiance() * blastFalloff(d2) * (waterScatter + reflection);
}
`;

/**
 * 第 45.06 版（使用者：碗狀雲做好之後，地平線那條發亮的光帶可以拿掉）：白天不再疊淡藍色的光帶（原本 25%）。
 * 第 45.08 版（使用者：夜間海平線的雲看起來沒有降到海上）：夜間的暗色帶子也拿掉（它把地平線附近的雲蓋成一條平的暗藍色）。horizonBlend 一律回傳 0
 */
export const HORIZON_GLSL = `
float horizonBand(float elevation, float altitude) {
  float width = mix(0.026, 0.047, smoothstep(0.0, 6500.0, altitude));
  return 1.0 - smoothstep(0.003, width, abs(elevation));
}
float horizonBlend(float elevation, float altitude, float night) {
  float center = horizonBand(elevation, altitude);
  float falloff = 1.0 - smoothstep(0.005, 0.092, abs(elevation));
  return 0.0;
}
vec3 horizonColor(float night) {
  return mix(vec3(0.32, 0.47, 0.65), vec3(0.027, 0.049, 0.084), night);
}
`;

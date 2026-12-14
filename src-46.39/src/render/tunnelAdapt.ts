import * as THREE from 'three';
import { terrainMap } from '../world/terrain';
import { tunnelInside } from '../world/tunnel';
import { NIGHT_SKY } from './NightSky';

/**
 * 45.58（使用者：隧道出口的 HDR 要做好）：眼睛的明暗適應。
 *   鏡頭在觀音山隧道深處時，曝光慢慢提高（最多 AMAX 倍，約 1.2 秒）；隧道燈的亮度同時除以這個倍數，所以隧道裡看起來不變，
 *   但洞口外的天空、山坡被過度曝光成一片白光。飛出洞口後曝光在約 0.8 秒內降回 1：剛出洞的一瞬間刺眼、接著慢慢看清楚。
 *   只有體積雲模式有全畫面的曝光（ExposeToneEffect）；一般雲模式倍數固定 1。
 */
export const AMAX = 3.2;
export const TUN_ADAPT = { k: 1, uInv: { value: 1 } as THREE.IUniform<number> };
export function updateTunnelAdapt(cam: THREE.Vector3, dt: number): number {
  let target = 1;
  if (terrainMap() === 'D03') {
    const t = tunnelInside(cam.x, cam.y, cam.z, true, 1);
    if (t) { const depth = Math.min(t.s, t.len - t.s), u = Math.max(0, Math.min(1, (depth - 15) / 170)); target = 1 + (AMAX - 1) * u * u * (3 - 2 * u); }
    // 45.64（實機截圖：夜間隧道裡和白天一樣亮）：晚上外面本來就暗，眼睛不用再往上適應，隧道燈也調暗（著色器裡乘 uVNight）
    target = 1 + (target - 1) * (1 - 0.85 * Math.max(0, Math.min(1, NIGHT_SKY.uNightAmount.value)));
  }
  const tau = target > TUN_ADAPT.k ? 1.2 : 0.8;
  if (dt > 0) TUN_ADAPT.k += (target - TUN_ADAPT.k) * (1 - Math.exp(-Math.min(dt, 0.25) / tau));
  if (dt > 1 || !isFinite(TUN_ADAPT.k)) TUN_ADAPT.k = target;
  TUN_ADAPT.uInv.value = 1 / TUN_ADAPT.k;
  return TUN_ADAPT.k;
}
export function resetTunnelAdapt() { TUN_ADAPT.k = 1; TUN_ADAPT.uInv.value = 1; }

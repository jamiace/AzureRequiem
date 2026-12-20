/**
 * 平面世界（導演 2026-12-17 18:13「不要用球面做……把所有球面的設計都給我拿掉」、18:14「把球面相關設計全部改掉」）。
 *
 * 遊戲本身一直是平的（海平面 y = 0，+Y 朝上）；但 Takram 的體積雲與大氣是畫在一顆圓的地球上（地心座標、半徑 6,360 km），
 * 原本為了對齊又把場景往下彎（EARTH_CURVE）、雲另外用一顆更小的虛擬地球（碗狀雲）。這裡把它們全部改成同一個平面：
 *   - 高度一律＝遊戲世界的 y（ecefToWorld(p).y），「上」一律是遊戲世界的 +Y（整個世界同一個方向）。
 *   - 雲層進出、碰到地面、雲影頂端：都改成和水平面相交（不再是和球殼相交）。
 *   - 雲的天氣圖座標：照遊戲世界的東西、南北座標線性對應（取原本鏡頭附近的對應比例，雲的大小不變）。
 *   - 大氣：天空顏色、遠處霧化、日光都照「平行平板」的大氣算——高度＝y、天頂角＝視線和 +Y 的夾角、整條視線的上方向不變；
 *     穿透率直接依大氣的密度分布沿直線積分（不再用球面的弦長）；往下看一定會碰到海平面（地面不畫，只算中間的空氣）。
 *   仍沿用的部分：Takram 預先算好的散射查表（某個高度、某個角度看出去的散射光量）照原本產生；平面算法只拿它來查值。
 */
import * as THREE from 'three';

/** 雲、雲影共用（單位公尺，雲的地心座標＝ECEF＋altitudeCorrection） */
export const FLAT_GEOM_GLSL = `
uniform vec2 uFlatUv0;
uniform vec2 uFlatJe;
uniform vec2 uFlatJn;
float gCamH = 0.0;
vec3 flatW(const vec3 p) { return (ecefToWorldMatrix * vec4(p - altitudeCorrection, 1.0)).xyz; }
uniform float uAzBend;      // 47.17（第二關白線；天氣參數 cloudBend）：雲的高度照「離鏡頭的水平距離」往下彎（d²／2R，和真實地球一樣），近處幾乎不變
uniform vec3 uAzCamW;       // 鏡頭的遊戲世界座標（azbend 用）
float flatH(const vec3 p) { vec3 w = flatW(p); vec2 q = w.xz - uAzCamW.xz; return w.y + uAzBend * dot(q, q) / (2.0 * bottomRadius); }
// 47.17（導演 12-19 04:45「33000ft那個你想辦法把它fade掉」；第二關，雲往下彎時）：主雲海最遠那段邊緣淡出。
//   d_h＝雲往下彎後，鏡頭看得到的雲海頂（uAzEdge.x，世界高度）最遠距離＝√(2R×鏡頭高出雲頂的高度)；水平距離在 uAzEdge.y～z 倍 d_h 之間，主雲海（第 0 層）密度平滑降到 0。
//   uAzEdge.z ≤ 0 時不作用；鏡頭在雲頂以下也不作用
#define AZ_GAP_DH 1500.0
#define AZ_FADE uAzFade      // 12-19 ROG 實測版：見 flattenCloudsShader 的淡出
uniform float uAzGapSky;      // 47.17（第二關 33,000 ft；雲往下彎時）：往下、沒碰到場景、又比鏡頭高度的球面地平線平的視線，雲沒蓋滿的部分（1−alpha）
uniform vec4 uAzFade;      // 雲海最遠段顏色淡向同射線空氣：x／y＝d_h 的比例（起,迄）、z＝強度 0～1（天氣漸變）、w＝空氣倍數 k
uniform vec3 uAzGapK;      // ?azgap=3 用：x＝補的空氣倍數 k、y／z＝水平線下幾度開始補／全補（見 flattenCloudsShader）
                              //   主雲海（雲頂以上 1.5 km 內）沒蓋滿的部分（1−alpha）不再透出後面的遠海，改補「鏡頭到這片雲之間」同一條射線的空氣：雲海最遠邊和縫接得起來，又不會比雲海本身亮
uniform vec3 uAzEdge;
float azEdgeFade(const vec3 p) {
  if (uAzEdge.z <= 0.0) return 1.0;
  float dh2 = 2.0 * bottomRadius * max(uAzCamW.y - uAzEdge.x, 0.0);
  if (dh2 <= 0.0) return 1.0;
  vec2 q = flatW(p).xz - uAzCamW.xz;
  return 1.0 - smoothstep(uAzEdge.y, uAzEdge.z, sqrt(dot(q, q) / dh2));
}
vec3 flatUpDir() { return normalize(worldToECEFMatrix[1].xyz); }
vec3 flatAtm(const vec3 p) { return flatUpDir() * (bottomRadius + max(flatH(p), 0.0)); }
vec2 flatUv(const vec3 p) { vec3 w = flatW(p); return uFlatUv0 + uFlatJe * w.x - uFlatJn * w.z; }
// 射線和各高度水平面的交點（取代和球殼的交點）。first＝從上方往下穿過、second＝從下方往上穿過；碰不到是 -1，永遠走不出去是很遠
void flatPlanes(const vec3 o, const vec3 d, const vec4 H, out vec4 first, out vec4 second) {
  float hc = flatW(o).y, du = dot(d, flatUpDir());      // 平面交點用真的世界高度（azbend 的下彎只用在雲的密度高度）
  float s = du >= 0.0 ? max(du, 1e-9) : min(du, -1e-9);
  vec4 t = (H - vec4(hc)) / s;
  vec4 above = vec4(greaterThan(vec4(hc), H));
  vec4 fA = du < 0.0 ? t : vec4(-1.0), sA = du < 0.0 ? vec4(1e6) : vec4(-1.0), sB = du > 0.0 ? min(t, vec4(1e6)) : vec4(1e6);
  first = mix(vec4(-1.0), fA, above);
  second = mix(sB, sA, above);
}
vec4 flatFirst(const vec3 o, const vec3 d, const vec4 H) {
  float hc = flatW(o).y, du = dot(d, flatUpDir());      // 平面交點用真的世界高度（azbend 的下彎只用在雲的密度高度）
  return du < 0.0 ? (H - vec4(hc)) / min(du, -1e-9) : vec4(-1.0);
}
`;

/** 平面大氣（Bruneton 查表＋平行平板幾何）。長度單位＝大氣的長度單位（METER_TO_LENGTH_UNIT）。需要 flatUpDir() */
export const FLAT_ATM_GLSL = `
#define FLAT_LUT_H ${typeof location !== 'undefined' && /[?&]flatlut=h(?:&|$)/.test(location.search) ? 'true' : 'false'}
#define AZ_LIMB_EPS ${(() => { const m = typeof location !== 'undefined' ? /[?&]limbeps=([\d.]+)/.exec(location.search) : null; return m ? (+m[1]).toFixed(4) : '0.0120'; })()}
vec3 gAzLutMS = vec3(0.0);      // 診斷 cldbg=10/11：最近一次 FlatSkyRadianceToPoint 裡多次散射那一部分（亮度單位）
uniform float uAzChord;      // 47.17：1＝散射查表用等長等高的射線與它自己的透射率（只給雲的大氣透視；見 FlatSkyRadianceToPoint、CHORD_ATM）
uniform float uAzPair;      // 47.17：往下的視線，大氣透視的起點與終點用同一條查表射線（見 FlatSkyRadianceToPoint、PAIR_ATM）
uniform float uAzLimb;      // 47.17：1＝往上的天空從球面地平線開始查（見 flatLutMu、LIMB_ATM）
float gAzPairMode = -1.0;      // 12-20：≥0 時蓋過 uAzPair（只在地面／建築的大氣透視那一次呼叫設定，見 flattenAerialShader、AP_GROUND）
float flatLayerInt(const DensityProfileLayer L, const float h0, const float mu, const float d) {
  float k = L.exp_scale * mu * d, e;
  if (abs(k) < 1e-4) e = exp(L.exp_scale * h0) * d * (1.0 + 0.5 * k);
  else e = exp(L.exp_scale * h0) * (exp(k) - 1.0) / (L.exp_scale * mu);
  return L.exp_term * e + L.linear_term * (h0 * d + 0.5 * mu * d * d) + L.constant_term * d;
}
float flatProfileDensity(const DensityProfile P, const float h) {
  float v;
  if (h < P.layers[0].width) v = P.layers[0].exp_term * exp(P.layers[0].exp_scale * h) + P.layers[0].linear_term * h + P.layers[0].constant_term;
  else v = P.layers[1].exp_term * exp(P.layers[1].exp_scale * h) + P.layers[1].linear_term * h + P.layers[1].constant_term;
  return clamp(v, 0.0, 1.0);
}
// 從高度 h0 沿天頂角餘弦 mu 走 d 的光學厚度（平行平板：整條直線上「上」的方向不變）
vec3 flatOpticalDepth(const float h0, const float mu, const float d) {
  vec3 od = ATMOSPHERE.rayleigh_scattering * flatLayerInt(ATMOSPHERE.rayleigh_density.layers[1], h0, mu, d)
          + ATMOSPHERE.mie_extinction * flatLayerInt(ATMOSPHERE.mie_density.layers[1], h0, mu, d);
  float oz = 0.0;
  for (int i = 0; i < 8; ++i) oz += flatProfileDensity(ATMOSPHERE.absorption_density, max(h0 + mu * (float(i) + 0.5) * 0.125 * d, 0.0));
  return od + ATMOSPHERE.absorption_extinction * oz * 0.125 * d;
}
// 查表的角度座標：往下的視線用查表裡「碰到地面」那一半（不超過查表自己的地平線），往上的用另一半
float flatLutMu(const float r, const float mu, const bool g) {
  float R = ATMOSPHERE.bottom_radius;
  float limb = -sqrt(max(0.0, 1.0 - R * R / (r * r)));
  // 47.17（導演 12-18 10:14 第二關雲海上方的地平線白線）：往下的視線貼著地平線時查的是查表裡的球面地平線（上面那行），
  //   往上的天空卻從地平線再往上約 3 度（8,400 ft 時）才開始查，兩邊亮度接不起來＝白線。uAzLimb 開時往上也從同一條球面地平線開始查（天頂不變）
  if (!g && uAzLimb > 0.5) return mix(limb + AZ_LIMB_EPS, 1.0, max(mu, 0.0));
  return g ? min(mu, limb - 0.002) : max(mu, 0.0);
}
// 47.17（導演 12-18 10:14 第二關雲海上方白線；ROG 9e7d0e9 確認）：查表是球面的。平面世界裡貼著地平線的視線，空氣一直停在同一個高度，
//   地平線上下應該是一圈連續、偏白的亮光；球面查表往上那一半在地平線附近卻是「越走越高、空氣越稀」的值，天空那側偏暗偏藍，和雲海接不起來＝白線。
//   uAzFlatSS 開時，在查表結果上加「同一條視線在平面上和在球面上的單次散射差」（兩者用同一套逐段積分，太陽方向的透射率用平面解析式）：
//   陡的視線、短的視線兩者幾乎一樣（差≈0，近處的雲、高處的天空不變），貼地平線的長視線才補上平面多出來的空氣。多次散射照查表
uniform float uAzFlatSS;
vec3 azFlatSSCorr(const float h, const float mu, const float nu, const float mu_s, const float d) {
  AtmosphereParameters A = ATMOSPHERE;
  float R = A.bottom_radius, r = R + h, ms = max(mu_s, 0.02);
  float kR = A.rayleigh_density.layers[1].exp_scale, kM = A.mie_density.layers[1].exp_scale;
  vec3 eR = A.rayleigh_scattering, eM = A.mie_extinction;
  float D = min(d, 2.0e6 * METER_TO_LENGTH_UNIT);      // 最多算 2,000 km（平面上更遠的空氣對亮度已沒有影響）
  vec3 tF = vec3(0.0), tS = vec3(0.0), rF = vec3(0.0), mF = vec3(0.0), rS = vec3(0.0), mS = vec3(0.0);
  float prev = 0.0;
  for (int i = 1; i <= 24; ++i) {
    float t = float(i) / 24.0, sx = D * t * t, ds = sx - prev, sm = 0.5 * (sx + prev);
    prev = sx;
    float hf = max(h + mu * sm, 0.0), hs = max(sqrt(r * r + sm * sm + 2.0 * r * mu * sm) - R, 0.0);
    float aRf = exp(kR * hf), aMf = exp(kM * hf), aRs = exp(kR * hs), aMs = exp(kM * hs);
    vec3 xF = eR * aRf + eM * aMf, xS = eR * aRs + eM * aMs;
    vec3 wF = exp(-(tF + 0.5 * xF * ds) - (eR * (aRf / -kR) + eM * (aMf / -kM)) / ms) * ds;
    vec3 wS = exp(-(tS + 0.5 * xS * ds) - (eR * (aRs / -kR) + eM * (aMs / -kM)) / ms) * ds;
    tF += xF * ds; tS += xS * ds;
    rF += wF * aRf; mF += wF * aMf; rS += wS * aRs; mS += wS * aMs;
  }
  return A.solar_irradiance * ((rF - rS) * A.rayleigh_scattering * RayleighPhaseFunction(nu)
    + (mF - mS) * A.mie_scattering * MiePhaseFunction(A.mie_phase_function_g, nu)) * SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
}
RadianceSpectrum FlatSkyRadianceToPoint(const float h, const vec3 view, const float d, const float shadow_length,
    const vec3 sun_direction, out DimensionlessSpectrum transmittance) {
  AtmosphereParameters atmosphere = ATMOSPHERE;
  vec3 up = flatUpDir();
  float R = atmosphere.bottom_radius;
  float hc = clamp(h, 0.0, atmosphere.top_radius - R - 1e-3);
  float r = R + hc;
  float mu = clamp(dot(view, up), -1.0, 1.0);
  float mu_s = dot(sun_direction, up);
  float nu = dot(view, sun_direction);
  bool g = mu < 0.0;
  // 海平面以下沒有空氣：往下的視線最多算到海平面（和 Takram 原本把終點高度夾在地面一樣）。
  //   深度重建有誤差時終點可能落在海平面下好幾公里，不夾的話解析積分會一路積進越來越濃的「地下空氣」，近處地面變成一片灰（1,000 ft 雲端實測）
  float dd = g ? min(d, hc / max(-mu, 1e-7)) : d;
  transmittance = exp(-flatOpticalDepth(hc, mu, dd));
  float dp = max(dd - shadow_length, 0.0);
  float r_p = clamp(r + dp * mu, R, atmosphere.top_radius);
  float m0 = flatLutMu(r, mu, g), m1 = flatLutMu(r_p, mu, g);
  if (FLAT_LUT_H && g) { m0 = 0.0; m1 = 0.0; g = false; }
  // 47.17（導演 12-19 02:39：第二關「地平線的下面有一條微亮的白線」；雲端實測亮帶在水平線下約 3°＝鏡頭高度的球面地平線角）：
  //   散射＝起點查表值 − 透射率 × 終點查表值，只有兩端是同一條查表射線、透射率也是那一段的時候才對。原本起點角度比球面地平線平時被夾住（m0 固定），
  //   終點卻照實際角度查，兩端不是同一條射線，在換段的角度多出一條亮帶（雲本身受光是平的，亮的是雲前面的空氣散射）；比地平線陡的視線兩端也是平面的點，整片偏亮。
  //   uAzPair 開時，終點改成同一條查表射線（起點、角度 m0）走到同樣距離的位置，相減的透射率也用那一段的（最多走到這條射線碰到查表地面為止）。
  //   雲端第二關機位對照平面逐段積分的單次散射（cldbg 9）：雲海各列誤差約 1%（原本亮帶處多 70%）。只加在雲的材質（天空、海面的大氣透視不變）
  //   uAzPair＝2（雲層往下彎 cloudBend 開著時由程式設定）：雲已照球面往下彎，大氣透視就整條照同一條球面射線算（不夾地平線、往上往下同一套），
  //   起點角度＝實際角度、終點＝那條射線走到同樣距離的位置、透射率（含雲本身被遮掉的量）也用那條射線的。往上碰到彎下去的遠方卷雲時不會在水平線換段
  float azPm = gAzPairMode >= 0.0 ? gAzPairMode : uAzPair;
  DimensionlessSpectrum pairT = transmittance; bool azSph = azPm > 1.5 && uAzChord < 0.5 && !FLAT_LUT_H;
  if (azSph) {
    g = RayIntersectsGround(atmosphere, r, mu);
    float dG = g ? 0.999 * DistanceToBottomAtmosphereBoundary(atmosphere, r, mu) : 1e30;
    float dS = min(dp, dG);
    m0 = mu;
    r_p = clamp(sqrt(dS * dS + 2.0 * r * mu * dS + r * r), R, atmosphere.top_radius);
    m1 = clamp((r * mu + dS) / r_p, -1.0, 1.0);
    pairT = GetTransmittance(atmosphere, transmittance_texture, r, mu, dS, g);
    transmittance = GetTransmittance(atmosphere, transmittance_texture, r, mu, min(d, dG), g);
  }
  bool azPair = azSph || (azPm > 0.5 && g && uAzChord < 0.5);
  if (azPair && !azSph) {
    float dq = min(dp, 0.999 * DistanceToBottomAtmosphereBoundary(atmosphere, r, m0));
    r_p = clamp(sqrt(dq * dq + 2.0 * r * m0 * dq + r * r), R, atmosphere.top_radius);
    m1 = clamp((r * m0 + dq) / r_p, -1.0, 1.0);
    pairT = GetTransmittance(atmosphere, transmittance_texture, r, m0, dq, g);
  }      // 診斷 ?flatlut=h：往下的視線改查往上那一半的水平角（雲端：白線消失但附近變暗）
  // 47.17（導演 12-18 10:14 第二關雲海上方白線；ROG 拆解：白線的顏色 70～98% 是 280～320 km 外雲海前面的空氣散射）：
  //   散射＝起點查表值 − 透射率 × 終點查表值，這個減法只有在兩個查表點是「同一條查表射線」的頭尾、透射率也是那一段的透射率時才對。
  //   上面的做法往下貼地平線時起點查的是球面地平線那條射線（一路斜到海平面的濃空氣），終點卻是另一條，減掉的透射率又是平面 300 km 的（藍光只剩 13%），
  //   幾乎整條到海平面的散射都沒被扣掉＝遠方雲海前多一層亮光。uAzChord 開時改用查表裡長度相同、起點與終點高度相同的那條射線，
  //   減法用那一段自己的透射率（畫面上雲本身被遮掉多少仍用平面的 transmittance）。近處的短視線兩者幾乎一樣
  DimensionlessSpectrum lutT = transmittance, lutTs = transmittance;
  bool azChord = uAzChord > 0.5 && dd > 1e-3;
  if (azChord) {
    float dh = clamp(hc + dd * mu, 0.0, atmosphere.top_radius - R) - hc;
    float mc = clamp(dh / dd + (dh * dh - dd * dd) / (2.0 * r * dd), -1.0, 1.0);
    g = RayIntersectsGround(atmosphere, r, mc);
    r_p = clamp(sqrt(dp * dp + 2.0 * r * mc * dp + r * r), R, atmosphere.top_radius);
    m0 = mc; m1 = clamp((r * mc + dp) / r_p, -1.0, 1.0);
    lutT = GetTransmittance(atmosphere, transmittance_texture, r, mc, dd, g);
    lutTs = GetTransmittance(atmosphere, transmittance_texture, r, mc, dp, g);
  }
  IrradianceSpectrum single_mie_scattering;
  IrradianceSpectrum scattering = GetCombinedScattering(atmosphere, scattering_texture, single_mie_scattering_texture,
      r, m0, mu_s, nu, g, single_mie_scattering);
  IrradianceSpectrum single_mie_scattering_p;
  IrradianceSpectrum scattering_p = GetCombinedScattering(atmosphere, scattering_texture, single_mie_scattering_texture,
      r_p, m1, mu_s, nu, g, single_mie_scattering_p);
  DimensionlessSpectrum shadow_transmittance = transmittance;
  if (shadow_length > 0.0) shadow_transmittance = exp(-flatOpticalDepth(hc, mu, dp));
  DimensionlessSpectrum scat_transmittance = transmittance;
  if (azChord) { shadow_transmittance = lutTs; scat_transmittance = lutT; }
  if (azPair) { shadow_transmittance = pairT; scat_transmittance = pairT; }
#ifdef HAS_HIGHER_ORDER_SCATTERING_TEXTURE
  IrradianceSpectrum higher_order_scattering = GetScattering(atmosphere, higher_order_scattering_texture, r, m0, mu_s, nu, g);
  IrradianceSpectrum single_scattering = scattering - higher_order_scattering;
  IrradianceSpectrum higher_order_scattering_p = GetScattering(atmosphere, higher_order_scattering_texture, r_p, m1, mu_s, nu, g);
  IrradianceSpectrum single_scattering_p = scattering_p - higher_order_scattering_p;
  scattering = single_scattering - shadow_transmittance * single_scattering_p + higher_order_scattering - scat_transmittance * higher_order_scattering_p;
  gAzLutMS = max((higher_order_scattering - scat_transmittance * higher_order_scattering_p) * RayleighPhaseFunction(nu), vec3(0.0)) * SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
#else
  scattering = scattering - shadow_transmittance * scattering_p;
#endif
  single_mie_scattering = single_mie_scattering - shadow_transmittance * single_mie_scattering_p;
#ifdef COMBINED_SCATTERING_TEXTURES
  single_mie_scattering = GetExtrapolatedSingleMieScattering(atmosphere, vec4(scattering, single_mie_scattering.r));
#endif
  single_mie_scattering = single_mie_scattering * smoothstep(0.0, 0.01, mu_s);
  // 和 Takram 的 GetSkyLuminanceToPoint 一樣換成亮度單位
  vec3 azL = (scattering * RayleighPhaseFunction(nu) + single_mie_scattering * MiePhaseFunction(atmosphere.mie_phase_function_g, nu)) * SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
  if (uAzFlatSS > 0.5) azL += azFlatSSCorr(hc, mu, nu, mu_s, dd);      // 47.17
  return max(azL, vec3(0.0));
}
// 天空（視線走到無限遠）：往上照查表；往下一定碰到海平面，算到海平面為止的空氣（地面本身不畫）
RadianceSpectrum FlatSkyRadiance(const float h, const vec3 view, const float shadow_length, const vec3 sun_direction,
    out DimensionlessSpectrum transmittance) {
  vec3 up = flatUpDir();
  float mu = dot(view, up), hc = max(h, 0.0);
  if (mu < 0.0) {
    vec3 T;
    vec3 L = FlatSkyRadianceToPoint(hc, view, hc / max(-mu, 1e-7), shadow_length, sun_direction, T);
    transmittance = vec3(0.0);
    return L;
  }
  vec3 v = view;
  if (uAzLimb > 0.5) {      // 47.17：和 flatLutMu 一樣，天空從球面地平線開始（方位不變）
    float r = ATMOSPHERE.bottom_radius + hc, m = flatLutMu(r, mu, false);
    vec3 hz = view - up * mu; float hl = length(hz);
    if (hl > 1e-6) v = up * m + hz / hl * sqrt(max(0.0, 1.0 - m * m));
  }
  vec3 azSky = GetSkyRadiance(up * (ATMOSPHERE.bottom_radius + hc), v, shadow_length, sun_direction, transmittance);
  if (uAzFlatSS > 0.5) azSky += azFlatSSCorr(hc, mu, dot(view, sun_direction), dot(sun_direction, up), 1e9);      // 47.17：往上的天空也照平面
  return max(azSky, vec3(0.0));
}
`;

function must(src: string, key: string | RegExp, what: string) {
  if (typeof key === 'string' ? !src.includes(key) : !key.test(src)) throw new Error('平面世界：找不到' + what);
}
/** 函式整段換掉（從簽名到配對的大括號） */
function replaceFunctionBody(src: string, signature: string, body: string): string {
  const a = src.indexOf(signature);
  if (a < 0) throw new Error('平面世界：找不到 ' + signature);
  const open = src.indexOf('{', a);
  let depth = 0, i = open;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
  return src.slice(0, open + 1) + '\n' + body + '\n' + src.slice(i);
}
/** 呼叫整段換掉（從 head 起到配對的右括號） */
function replaceCall(src: string, head: string, to: string, from = 0): string {
  const a = src.indexOf(head, from);
  if (a < 0) throw new Error('平面世界：找不到 ' + head);
  let depth = 0, i = src.indexOf('(', a);
  for (; i < src.length; i++) { if (src[i] === '(') depth++; else if (src[i] === ')') { depth--; if (depth === 0) break; } }
  return src.slice(0, a) + to + src.slice(i + 1);
}

/** 只給高度、天氣圖座標共用的替換（雲、雲影、取樣探針都要） */
function flattenCommon(s: string): string {
  s = s.replace(/length\((\w+)\) - bottomRadius/g, 'flatH($1)');
  s = s.split('vec3 surfaceNormal = normalize(position);').join('vec3 surfaceNormal = flatUpDir();');
  s = replaceFunctionBody(s, 'vec2 getGlobeUv(const vec3 position)', '  return flatUv(position);');
  return s;
}

/**
 * 主雲著色器。deparam＝大氣函式的查表參數已被拿掉（雲型 v2 的編譯修正），平面大氣的程式也要照同樣方式改。
 * 要在所有其他修改（核爆、雲影、碗狀雲已移除）之後套。
 */
export function flattenCloudsShader(src: string, deparam: (s: string) => string): string {
  let s = src;
  must(s, 'uniform float bottomRadius;', 'bottomRadius');
  const atAtm = s.indexOf('float getSTBN()');
  if (atAtm < 0) throw new Error('平面世界：找不到 getSTBN');
  s = s.slice(0, atAtm) + FLAT_GEOM_GLSL + deparam(FLAT_ATM_GLSL) + s.slice(atAtm);
  s = flattenCommon(s);
  {      // 47.17 雲海最遠邊緣淡出（見 azEdgeFade；只改雲的材質，雲影不變）。核爆補丁（cloudBlast）先改過取樣那一行，兩種寫法都接
    const ks = ['weather.density *= nkK;', 'WeatherSample weather = sampleWeather(uv, height, mipLevel);'];
    const k = ks.find((x) => s.includes(x));
    if (!k) console.warn('雲海邊緣淡出：找不到 sampleWeather 呼叫'); else s = s.split(k).join(k + ' weather.density.x *= azEdgeFade(position);'); }
  {      // 47.17（第二關 33,000 ft 雲海最遠邊／縫裡背景接不平）：見 uAzGapSky
    const k = '  outputColor = color;\n  outputDepthVelocity = ';      // cloudMarch 會改後半行，只認開頭
    if (!s.includes(k)) console.warn('縫裡背景：找不到雲的輸出');
    else s = s.replace(k, `  // 12-19（導演 04:45「33000ft那個你想辦法把它fade掉」；ROG 實測）：第二關 33,000 ft 雲海最遠邊和遠海之間的暗縫。
  //   不降 alpha（降了後面較暗的遠海會透出來＝27,500 ft 藍縫）：雲海最遠段依「離鏡頭的水平距離 ／ 看得到的雲海頂最遠距離 d_h」
  //   平滑地把顏色混向 k×同一條射線到無限遠的空氣，alpha 一起補到 1，到最遠處雲和空氣同色，縫就看不出來。
  //   沒碰到雲的像素（擦過雲海頂、整條視線都沒算到雲）用視線最低點的水平距離 R·|μ|，不然會留一排點。
  //   ROG 實測（k 0.72、0.45～0.85 d_h）：33,000 ft 縫深 7.0→看不出；27,500 ft 原本第 311 列那條邊也沒了，雲海遠邊淡成霧（第 320 列 +4）
  if (AZ_FADE.y > 0.0 && AZ_FADE.z > 0.0 && uAzBend > 0.5 && dot(rayDirection, flatUpDir()) < 0.0) {
    vec3 azFr = cameraPosition + frontDepth * rayDirection;
    float azDh2 = 2.0 * bottomRadius * max(uAzCamW.y - uAzEdge.x, 0.0);
    float azMuF = dot(rayDirection, flatUpDir());
    bool azDeckF = hitClouds && color.a > 0.0 ? flatW(azFr).y < uAzEdge.x + AZ_GAP_DH : uAzCamW.y - 0.5 * bottomRadius * azMuF * azMuF > uAzEdge.x - AZ_GAP_DH;      // 沒碰到雲的像素：視線最低點在雲頂附近以上＝擦過雲海頂
    if (azDh2 > 0.0 && azDeckF) {
      vec2 azQ = flatW(azFr).xz - uAzCamW.xz;
      float azD2 = hitClouds && color.a > 0.0 ? dot(azQ, azQ) : pow(bottomRadius * azMuF, 2.0);      // 沒碰到雲：用視線最低點的水平距離 R·|μ|
      float azF = AZ_FADE.z * smoothstep(AZ_FADE.x, AZ_FADE.y, sqrt(azD2 / azDh2));
      vec3 azTf; vec3 azAirF = AZ_FADE.w * FlatSkyRadiance(gCamH * METER_TO_LENGTH_UNIT, rayDirection, 0.0, sunDirection, azTf);
      color.rgb = mix(color.rgb, azAirF, azF); color.a = mix(color.a, 1.0, azF);
    }
  }
  if (uAzGapSky > 2.5) {
    // 3（12-19 照 ROG 雲緩衝逐列數字設計）：雲沒蓋滿的地方，縫後露出的遠海在「水平線下約 1.2° 以下」比雲海暗約 3～4 成
    //   （ROG 33,000 ft：第 325～334 列 alpha 0.61～0.94，推回去的遠海亮度 0.07～0.10，雲海 0.13）＝暗縫。27,500 ft 雲海在 1.1° 前就蓋滿，看不到。
    //   水平線下 uAzGapK.y～z 度之間漸進【提案 1.1～1.4°】補：切線角以上補 k×同一條射線到無限遠的空氣（k＝uAzGapK.x【提案 0.75】）；
    //   「下彎雲海頂的切線角」以下（視線最低點 hMin 低於雲頂＝這條視線真的鑽進雲海頂；ROG f0d0b91 實拍縫本身在這裡，雲已蓋 6～9 成）
    //   雲沒算滿是因為擦過雲頂、後面還是雲海：補雲自己的平均顏色（color／alpha；ROG 數字 0.125～0.135，雲海 0.128），切線角以上 300 m 漸進。
    //   比鏡頭高度的球面地平線角 √(2h/R) 更往下的視線本來就看得到海，不補（從 0.8 倍角開始收掉）。
    //   場景：沒碰到，或碰到的地方在 60 km 外【提案】也補。?azgap=4 輸出各條件（診斷）
    float azMu = dot(rayDirection, flatUpDir());
    float azDeg = degrees(asin(clamp(-azMu, 0.0, 1.0)));
    float azCamY = flatW(cameraPosition).y;
    float azG = degrees(sqrt(2.0 * max(azCamY, 1.0) / bottomRadius));
    float azW = smoothstep(uAzGapK.y, uAzGapK.z, azDeg) * (1.0 - smoothstep(0.8 * azG, azG, azDeg));
    float azHMin = azCamY - 0.5 * bottomRadius * azMu * azMu;
    float azIn = 1.0 - smoothstep(0.0, 300.0, azHMin - uAzEdge.x);
    bool azScene = rayDistanceToScene > 0.0 && rayDistanceToScene < 60000.0;
    if (uAzGapSky > 3.5) {      // 診斷 4：r＝角度權重 azW、g＝切線角以下 azIn、b＝場景擋住(1)／碰到場景但在 60 km 外(0.5)／沒碰到(0)；a＝1（雲有算到才有值：沒碰到雲 r 加 2）
      color = vec4(azW + (hitClouds ? 0.0 : 2.0), azIn, azScene ? 1.0 : rayDistanceToScene > 0.0 ? 0.5 : 0.0, 1.0);
    } else if (!azScene && color.a < 1.0 && azMu < 0.0) {      // 沒碰到雲的像素也補（12-19 雲端 ?azgap=4 實測：縫裡有些像素整條視線都沒碰到雲，只補有雲的像素時縫裡只補到約一半＝ROG f0d0b91 的情形）
      vec3 azT3; vec3 azFill = uAzGapK.x * FlatSkyRadiance(gCamH * METER_TO_LENGTH_UNIT, rayDirection, 0.0, sunDirection, azT3);
      azFill = mix(azFill, max(azFill, color.rgb / max(color.a, 0.05)), azIn);
      color.rgb += azW * (1.0 - color.a) * azFill; color.a = mix(color.a, 1.0, azW);
    }
  } else if (uAzGapSky > 0.5 && rayDistanceToScene <= 0.0 && color.a < 1.0 && hitClouds && dot(rayDirection, flatUpDir()) < 0.0) {
    vec3 azFront = cameraPosition + frontDepth * rayDirection;
    if (flatW(azFront).y < uAzEdge.x + AZ_GAP_DH) {      // 只有主雲海（雲頂以上 AZ_GAP_DH 以內；卷雲不補）
      vec3 azT; vec3 azAir = FlatSkyRadianceToPoint(gCamH * METER_TO_LENGTH_UNIT, rayDirection, frontDepth * METER_TO_LENGTH_UNIT, 0.0, sunDirection, azT);
      if (uAzGapSky > 1.5) { vec3 azT2; azAir = FlatSkyRadiance(gCamH * METER_TO_LENGTH_UNIT, rayDirection, 0.0, sunDirection, azT2); }      // 診斷 2：補到無限遠的空氣
      color.rgb += (1.0 - color.a) * azAir; color.a = 1.0;
    }
  }
` + k);
  }
  // 診斷 ?azcap=1（12-18 第二關白線，選項 A，預設關）：鏡頭在雲層裡或雲層上方時，雲也只算到 maxRayDistance（300 km），
  //   和 Takram 鏡頭在雲層下方時原本的做法一樣；更遠的地方照原本的天空／海面畫。沒有淡出
  if (typeof location !== 'undefined' && /[?&]azcap=1(?:&|$)/.test(location.search)) {
    const fa = s.indexOf('vec2 getRayNearFar(');
    const ra = fa < 0 ? -1 : s.indexOf('return nearFar;', fa);
    if (ra < 0) console.warn('azcap：找不到 getRayNearFar');
    else { s = s.slice(0, ra) + 'if (nearFar.y > 0.0) nearFar.y = min(nearFar.y, maxRayDistance);\n  ' + s.slice(ra); console.info('azcap：雲只算到 maxRayDistance'); }
  }
  // 鏡頭高度：Takram 在 CPU 端用球面算的 cameraHeight → 平面高度
  s = s.replace(/uniform float cameraHeight;/, 'uniform float cameraHeight_unused;');
  s = s.replace(/\bcameraHeight\b(?!_unused)/g, 'gCamH');
  must(s, 'vec3 cameraPosition = vCameraPosition + altitudeCorrection;', '鏡頭位置');
  s = s.replace('vec3 cameraPosition = vCameraPosition + altitudeCorrection;', 'vec3 cameraPosition = vCameraPosition + altitudeCorrection;\n  gCamH = flatH(cameraPosition);');
  // 碰到地面、雲層進出
  s = replaceFunctionBody(s, 'bool rayIntersectsGround(const vec3 cameraPosition, const vec3 rayDirection)',
    '  float du = dot(rayDirection, flatUpDir());\n  return flatH(cameraPosition) >= 0.0 ? du < 0.0 : du > 0.0;');
  {
    const a = s.indexOf('IntersectionResult getIntersections(');
    if (a < 0) throw new Error('平面世界：找不到 getIntersections');
    s = replaceCall(s, 'raySphereIntersections(', 'flatPlanes(cameraPosition, rayDirection, vec4(0.0, minHeight, maxHeight, shadowTopHeight), intersections.first, intersections.second)', a);
  }
  // 雲影頂端的距離
  s = replaceFunctionBody(s, 'float getDistanceToShadowTop(const vec3 rayPosition)',
    '  return (shadowTopHeight - flatW(rayPosition).y) / max(dot(sunDirection, flatUpDir()), 1e-4);');      // 雲影圖的深度從平面的雲影頂端量起（azbend 開時也一樣）
  // 薄霧（haze）：指數霧照平面高度算，法線＝整個世界同一個「上」
  if (s.includes('vec3 normalAtOrigin = normalize(rayOrigin);')) {
    const a = s.indexOf('vec3 normalAtOrigin = normalize(rayOrigin);'), b = s.indexOf('vec3 normal = mix(normalAtOrigin, normalAtHorizon, alpha);', a);
    if (b < 0) throw new Error('平面世界：找不到 haze 法線');
    s = s.slice(0, a) + 'vec3 normal = flatUpDir();' + s.slice(b + 'vec3 normal = mix(normalAtOrigin, normalAtHorizon, alpha);'.length);
    must(s, 'float angle = max(dot(normal, rayDirection), 1e-5);', 'haze 角度');
    s = s.replace('float angle = max(dot(normal, rayDirection), 1e-5);', 'float angle = dot(normal, rayDirection); angle = abs(angle) < 1e-5 ? 1e-5 : angle;');
  }
  // 日光、天光、地面反光：在「這個高度的平面大氣」裡查
  s = s.split('GetSunAndSkyScalarIrradiance(position * METER_TO_LENGTH_UNIT,').join('GetSunAndSkyScalarIrradiance(flatAtm(position) * METER_TO_LENGTH_UNIT,');
  s = s.split('(position - surfaceNormal * height) * METER_TO_LENGTH_UNIT').join('flatUpDir() * bottomRadius * METER_TO_LENGTH_UNIT');
  // 雲本身的大氣透視
  {
    const a = s.indexOf('void applyAerialPerspective(');
    if (a < 0) throw new Error('平面世界：找不到 applyAerialPerspective');
    s = replaceCall(s, 'GetSkyRadianceToPoint(', 'FlatSkyRadianceToPoint(gCamH * METER_TO_LENGTH_UNIT, normalize(frontPosition - cameraPosition), length(frontPosition - cameraPosition) * METER_TO_LENGTH_UNIT, shadowLength * METER_TO_LENGTH_UNIT, sunDirection, transmittance)', a);
  }
  // 主光線的取樣範圍：原本用球面的地平線距離封頂 → 平面沒有地平線，用光線最遠距離封頂
  s = s.split('2.0 * sqrt(maxHeight * (2.0 * bottomRadius + maxHeight))').join('maxRayDistance');
  { const tail = s.slice(s.indexOf('vec2 getGlobeUv('));      // 方塊球面對應的函式本身留著（不再被呼叫），從 getGlobeUv 之後檢查
    const left = tail.match(/.*(?:raySphere\w*Intersection\w*\(|bottomRadius \+ vec4|normalize\(position\)|length\(\w+\) - bottomRadius).*/g);
    if (left) console.warn('平面世界：雲著色器裡還有球面的程式碼', left); }
  return s;
}

/** 主雲的頂點著色器：鏡頭所在處的日光、天光（薄霧與簡化光照用）改在「平面上同一高度」查 */
export function flattenCloudsVertex(src: string): string {
  const k = 'sampleSunSkyIrradiance(vCameraPosition + altitudeCorrection);';
  if (!src.includes(k)) throw new Error('平面世界：找不到雲頂點著色器的日光取樣');
  return src.replace(k, 'sampleSunSkyIrradiance(normalize(worldToECEFMatrix[1].xyz) * (bottomRadius + max(cameraPosition.y, 0.0)));');
}

/** 雲影（BSM）著色器 */
export function flattenShadowShader(src: string): string {
  let s = src;
  const at = s.indexOf('float getSTBN()');
  if (at < 0) throw new Error('平面世界：雲影找不到 getSTBN');
  s = s.slice(0, at) + FLAT_GEOM_GLSL + s.slice(at);
  s = flattenCommon(s);
  s = replaceCall(s, 'raySphereFirstIntersection(\n    sunPosition,', 'flatFirst(sunPosition, rayDirection, vec4(shadowTopHeight, shadowBottomHeight, 0.0, 0.0))');
  return s;
}

/** 大氣透視／天空（Takram AerialPerspectiveEffect） */
export function flattenAerialShader(src: string): string {
  let s = src;
  const vary = 'varying vec3 vCameraPosition;\nvarying vec3 vRayDirection;\nvarying vec3 vGeometryAltitudeCorrection;\nvarying vec3 vEllipsoidRadiiSquared;';
  must(s, vary, '大氣的 varying');
  must(s, 'vec3 getSkyRadiance(', '天空函式');
  const helpers = vary + `
float gFlatCamH = 0.0;
vec3 flatUpDir() { return normalize(worldToECEFMatrix[1].xyz); }
uniform float uApGround;      // 12-20 地面／建築的大氣透視：2＝整條照同一條球面射線（見 AP_GROUND）
float flatHA(const vec3 pLen) { return dot((pLen - vGeometryAltitudeCorrection) / METER_TO_LENGTH_UNIT - worldToECEFMatrix[3].xyz, flatUpDir()); }
` + FLAT_ATM_GLSL;
  // 天空函式（sky）在 varying 宣告之前：把 varying 搬到最前面，平面大氣的程式放在天空函式之前
  s = s.replace(vary, '');
  s = s.replace('vec3 getSkyRadiance(', helpers + '\nvec3 getSkyRadiance(');
  // 天空：sky.glsl 的 getSkyRadiance 裡呼叫的 GetSkyRadiance
  s = replaceCall(s, 'vec3 radiance = GetSkyRadiance(', 'vec3 radiance = FlatSkyRadiance(gFlatCamH, rayDirection, shadowLength, sunDirection, transmittance)', s.indexOf('vec3 getSkyRadiance('));
  // 物體：鏡頭到那一點之間的空氣
  s = replaceCall(s, 'vec3 inscatter = GetSkyRadianceToPoint(', 'gAzPairMode = uApGround; vec3 inscatter = FlatSkyRadianceToPoint(gFlatCamH, normalize(positionECEF - vCameraPosition), length(positionECEF - vCameraPosition), shadowLength, sunDirection, transmittance); gAzPairMode = -1.0', s.indexOf('void applyTransmittanceInscatter('));
  // 雲影頂端的距離（地面上的雲影）
  if (s.includes('float getDistanceToShadowTop(const vec3 positionECEF)'))
    s = replaceFunctionBody(s, 'float getDistanceToShadowTop(const vec3 positionECEF)', '  return (shadowTopHeight - flatHA(positionECEF)) / max(dot(sunDirection, flatUpDir()), 1e-4);');
  // 鏡頭高度（平面）：遊戲世界的 y
  must(s, 'void mainImage(const vec4 inputColor, const vec2 uv, out vec4 outputColor) {', 'mainImage');
  s = s.replace('void mainImage(const vec4 inputColor, const vec2 uv, out vec4 outputColor) {', 'void mainImage(const vec4 inputColor, const vec2 uv, out vec4 outputColor) {\n  gFlatCamH = max(inverseViewMatrix[3].y, 0.0) * METER_TO_LENGTH_UNIT;');
  // 低空時的深度誤差修正：原本（Takram correctGeometricError）是把重建出來的位置貼回球面，鏡頭越低貼得越多（geometricErrorCorrectionAmount）。
  //   平面版照同一個比例貼回海平面（垂直往下），法線往上方向靠。不做的話 1,000 ft 低空時近處地面的距離會被算長好幾倍，多蓋一層灰霧（雲端實測）。
  //   CORRECT_GEOMETRIC_ERROR 仍關掉（開著的話頂點著色器會把高度修正縮小，平面高度就對不上），改成在這裡無條件做
  const geo = /#ifdef CORRECT_GEOMETRIC_ERROR\s*correctGeometricError\(positionECEF, normalECEF\);\s*#endif[^\n]*/;
  if (!geo.test(s)) throw new Error('平面世界：找不到幾何誤差修正');
  s = s.replace(geo, `{ float gA = geometricErrorCorrectionAmount; vec3 gU = flatUpDir();
    positionECEF -= gU * (flatHA(positionECEF) * METER_TO_LENGTH_UNIT * gA);
    normalECEF = mix(normalECEF, gU, gA); }`);
  if (!/[?&]farsea=0(?:&|$)/.test(typeof location !== 'undefined' ? location.search : '')) s = addFarSea(s);
  return s;
}

/**
 * 47.12（3.7 回歸對照 D03B／D03A 地平線褐色帶、30,000 ft 雲帶下緣硬邊）：海面接到地平線。
 *   原因：遊戲鏡頭只畫到 130 公里（CameraController 的 far），130 公里外的海面被裁掉。那裡沒有東西，大氣只算「空氣、地面是黑的」，
 *   所以 130 公里處到地平線之間是一條只有空氣顏色的帶子（往下約 atan(高度 / 130 km)：10,000 ft 約 1.3°、30,000 ft 約 4°）。
 *   球面時地平線本來就在 130 公里左右（10,000 ft 約 197 km），中間只剩一兩個像素；平面之後地平線在無限遠，帶子就露出來了。
 *   做法：往下看、沒有畫到任何東西、而且視線碰到海平面的距離超過鏡頭可畫範圍的這些像素，當作更遠的海面：
 *   海面顏色照遊戲海面著色器在遠處的算法（霧色為主，夜裡乘暗），再照這一點真正的距離算空氣（和畫到的物體同一個函式）。
 *   47.12：原本（4e45ca7）是讀同一直行可畫範圍 95% 處畫面上的像素，碰到島、山、飛機時會往上拉成灰白直條（47.11 D01 8,200 ft 退步），改成不讀畫面。
 *   ?farsea=0 回原本（不補）。
 */
function addFarSea(src: string): string {
  let s = src;
  const head = 'void mainImage(const vec4 inputColor, const vec2 uv, out vec4 outputColor) {';
  const sky = /if \(depth >= 1\.0 - 1e-8\) \{\s*#ifdef SKY/;
  if (!s.includes(head) || !sky.test(s) || !s.includes('void applyTransmittanceInscatter(')) { console.warn('平面世界：找不到天空分支，遠方海面不接到地平線'); return src; }
  const blast = s.includes('vec3 blastSky(') ? 'radiance += blastSky(inverseViewMatrix[3].xyz, ray) * 0.32 / uNightExposure;' : '';
  const night = s.includes('uniform float uNightAmount') ? 'mix(1.0, 0.255, uNightAmount)' : '1.0';
  const fn = `
uniform vec3 uFarSeaHz;
#define FAR_SEA_NIGHT ${night}
// 遠方海面（見 flatWorld.ts addFarSea）
vec3 gFarSeaDy;      // 這個像素到下一列像素的視線差（在 mainImage 開頭、分支之外先算，導數才有定義）
// 視線碰到海平面時離鏡頭的「前後深度」（和鏡頭可畫範圍 far 同一種量法）；碰不到海平面回傳很大的數
float flatSeaViewDepth(const vec3 rayDirection, const float camY) {
  vec3 r = normalize(transpose(mat3(worldToECEFMatrix)) * rayDirection);
  if (r.y > -1e-7) return 1e30;
  return min(camY / -r.y, 1e9) * dot(r, -inverseViewMatrix[2].xyz);
}
bool flatFarSea(const vec2 uv, const vec3 rayDirection, const float shadowLength, out vec3 radiance) {
  vec3 ray = normalize(transpose(mat3(worldToECEFMatrix)) * rayDirection);
  float camY = inverseViewMatrix[3].y;
  if (ray.y > -1e-7 || camY <= 0.0) return false;
  // 可畫範圍用每幀更新的投影矩陣算（後製效果的 cameraFar 只在建立時抄一次，自由視角改 far 之後不會跟著變）
  float pfar = projectionMatrix[3][2] / (projectionMatrix[2][2] + 1.0);
  float t = min(camY / -ray.y, 1e9);
  // 要補的像素：①視線碰到海平面的地方在可畫範圍外；②海面網格被可畫範圍裁掉的最後那一列——這一列自己的中心還在範圍內，
  //   但上下相鄰的像素有一個已經在範圍外，海面三角形在這一列畫不到（47.12 ROG：D01 8,200 ft 地平線下 1 px 亮線）。
  //   不再用「距離超過可畫範圍 95%」這種門檻：一百公里外深度精度只剩幾十公里，那一段真的島也會被當成沒畫到而被蓋掉。
  //   其餘在範圍內、深度又是「沒畫到」的像素（深度精度不足的遠島、遠山）照原本畫面，不補。
  if (t * dot(ray, -inverseViewMatrix[2].xyz) < pfar
    && max(flatSeaViewDepth(rayDirection + gFarSeaDy, camY), flatSeaViewDepth(rayDirection - gFarSeaDy, camY)) < pfar) return false;
  // 海面本身的顏色：照遊戲海面著色器（WorldView buildWater）在遠處的算法。海面在 0.75 × 霧化距離（最大的晴天 110 km → 82.5 km）以外，
  //   已經是 90% 霧色＋10% 海面自己的顏色，夜裡再整體乘暗。這裡那 10% 也用霧色代替（130 km 處兩邊最多差那 10% 裡海面和霧色的差）。
  //   不讀畫面上的像素，所以島、山、飛機不會被往上拉成直條
  radiance = pow(uFarSeaHz, vec3(2.2)) * FAR_SEA_NIGHT * sceneRadianceScale;
  vec3 positionECEF = (worldToECEFMatrix * vec4(inverseViewMatrix[3].xyz + ray * t, 1.0)).xyz * METER_TO_LENGTH_UNIT + vGeometryAltitudeCorrection;
  applyTransmittanceInscatter(positionECEF, shadowLength, radiance);
  ${blast}
  return true;
}
`;
  s = s.replace(head, '#if defined(TRANSMITTANCE) || defined(INSCATTER)\n' + fn + '#endif\n' + head + '\n#if defined(TRANSMITTANCE) || defined(INSCATTER)\n  gFarSeaDy = dFdy(vRayDirection);\n#endif\n');
  s = s.replace(sky, (m) => m.replace('{', `{
    #if defined(TRANSMITTANCE) || defined(INSCATTER)
    { vec3 fsL; if (flatFarSea(uv, normalize(vRayDirection), shadowLength, fsL)) { outputColor = vec4(fsL, 1.0);
      #ifdef HAS_OVERLAY
      outputColor.rgb = outputColor.rgb * (1.0 - overlay.a) + overlay.rgb;
      #endif
      return; } }
    #endif
`));
  return s;
}

/** 雲的天氣圖座標：原本是方塊球面對應，平面版在遊戲原點取同樣的位置與局部比例（雲的大小、位置在原點附近不變） */
function cubeSphereUv(n: THREE.Vector3): [number, number] {
  const f = new THREE.Vector3(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z));
  const mx = Math.max(f.x, f.y, f.z), c = n.clone().divideScalar(mx);
  let m: [number, number];
  if (f.y > f.x && f.y > f.z) m = c.y > 0 ? [-n.x, n.z] : [n.x, n.z];
  else if (f.x > f.y && f.x > f.z) m = c.x > 0 ? [n.y, n.z] : [-n.y, n.z];
  else m = c.z > 0 ? [n.x, n.y] : [n.x, -n.y];
  const m2 = [m[0] * m[0], m[1] * m[1]];
  const q = -2 * m2[0] + 2 * m2[1] - 3, q2 = q * q;
  const ux = Math.sqrt(Math.max(0, 1.5 + m2[0] - m2[1] - 0.5 * Math.sqrt(Math.max(0, -24 * m2[0] + q2)))) * (m[0] > 0 ? 1 : -1);
  const uy = Math.sqrt(6 / (3 - ux * ux)) * m[1];
  return [ux * 0.5 + 0.5, uy * 0.5 + 0.5];
}
/** 47.17：往上的天空從球面地平線開始查，和往下貼地平線的視線接起來（天氣參數 limbSky；第二關白線）。雲與天空／大氣透視共用同一個 */
export const LIMB_ATM = { uAzLimb: { value: 0 } };
/** 47.17：雲的大氣透視改用一致的查表射線（天氣參數 chordAtm，只有陰雨天開；第二關雲海上方白線）。只加在雲的材質（天空、海面的大氣透視不變） */
export const CHORD_ATM = { uAzChord: { value: 0 } };
/** 47.17：平面單次散射補正（天氣參數 flatSS，只有陰雨天開；第二關雲海上方白線）。雲、天空、大氣透視共用同一個 */
export const FLATSS_ATM = { uAzFlatSS: { value: 0 } };
/** 47.17（導演 12-19 02:39 第二關地平線下方微亮白線）：雲的大氣透視，往下的視線起點與終點用同一條查表射線（天氣參數 apPair，只有陰雨天開；?azpair=0 關）。只加在雲的材質 */
export const PAIR_ATM = { uAzPair: { value: 0 } };
/** 47.17（導演 12-18 第二關雲海上方白線）：雲層照離鏡頭的水平距離往下彎（天氣參數 cloudBend，只有陰雨天開；?azbend=0 關掉）。uAzCamW 每格更新 */
export const BEND_GEOM = { uAzBend: { value: 0 }, uAzCamW: { value: new THREE.Vector3() }, uAzEdge: { value: new THREE.Vector3() }, uAzGapSky: { value: 0 }, uAzFade: { value: new THREE.Vector4() }, uAzGapK: { value: new THREE.Vector3(0.75, 1.1, 1.4) } };
/**
 * 12-20（導演截圖：第三關約 3,000 ft 平飛看山，山坡上一條和 HUD 0° 同一列的橫線，上亮下暗）：
 *   地面／建築的大氣透視原本沒有 uAzPair，往下的視線起點被夾到球面地平線、往上的不夾，剛好在水平視線換到查表的另一半＝跳一階。
 *   2＝和第二關雲一樣（PAIR_ATM 的 2），起點用實際角度、終點與透射率都在同一條球面射線上，水平線上下連續。
 *   導演 12-20 17:51：第一、二關島比飛機高時同樣有這條線，也要修 → 三關都開；只有雲預覽器（沒有地形）維持 0。?apground=0／1／2 強制（對照用）。
 */
export const AP_GROUND = { uApGround: { value: 0 } };
export function setApGround(mission: string) {
  const q = typeof location !== 'undefined' ? /[?&]apground=([012])(?:&|$)/.exec(location.search) : null;
  AP_GROUND.uApGround.value = q ? +q[1] : mission ? 2 : 0;
}
export const FLAT_UNIFORMS = { uFlatUv0: { value: new THREE.Vector2() }, uFlatJe: { value: new THREE.Vector2() }, uFlatJn: { value: new THREE.Vector2() }, ...LIMB_ATM, ...CHORD_ATM, ...FLATSS_ATM, ...PAIR_ATM, ...BEND_GEOM };
/** toECEF：遊戲世界 → 地心座標（VolumetricSky 的 toECEF） */
export function setFlatUv(toECEF: THREE.Matrix4) {
  const o = new THREE.Vector3().setFromMatrixPosition(toECEF);
  const e = new THREE.Vector3(1, 0, 0).transformDirection(toECEF), n = new THREE.Vector3(0, 0, -1).transformDirection(toECEF);
  const at = (de: number, dn: number) => cubeSphereUv(o.clone().addScaledVector(e, de).addScaledVector(n, dn).normalize());
  const u0 = at(0, 0), ue = at(1000, 0), un = at(0, 1000);
  FLAT_UNIFORMS.uFlatUv0.value.set(u0[0], u0[1]);
  FLAT_UNIFORMS.uFlatJe.value.set((ue[0] - u0[0]) / 1000, (ue[1] - u0[1]) / 1000);
  FLAT_UNIFORMS.uFlatJn.value.set((un[0] - u0[0]) / 1000, (un[1] - u0[1]) / 1000);
}

/**
 * 診斷 ?cldbg=N（預設關；第二關雲海上方白線，整合 thread 12-18 要求把雲緩衝的顏色拆開看）。雲緩衝直接輸出下面的量（alpha＝1）：
 *   1 雲本身受光（大氣透視之前，已乘覆蓋率）　2 鏡頭到雲之間空氣散射加上的量（inscatter×alpha）　3 雲本身受光×透射率（大氣透視後雲自己剩下的）
 *   4 鏡頭到雲的透射率　5 薄霧混入的量（haze.rgb×haze.a）　6 r＝雲距離／300 km、g＝雲取樣點高度／10 km、b＝alpha
 *   7 完整流程但雲只受太陽光（天光＝0）　8 完整流程但雲只受天光（太陽＝0）
 *   9 平面真值：沿平面直線逐段積分的單次散射，到雲（×alpha）；沒雲的像素算到無限遠　10 查表算的散射裡單次散射那部分（×alpha）　11 查表的多次散射部分（×alpha）
 *   12 現在天空／雲海下方用的大氣值（FlatSkyRadiance，這條視線不管雲）　13 平面真值單次散射，這條視線不管雲、算到無限遠（往下到海平面）
 *   1～5、7、8 和平常的雲緩衝同一個單位（可直接和 0.133／0.096 比）。找不到要改的地方會在主控台警告，畫面照原本
 */
export function patchCloudDebug(src: string, mode: number): string {
  let s = src, miss: string[] = [];
  const sub = (re: RegExp, fn: (m: string) => string, what: string, all = false) => {
    const re2 = all ? new RegExp(re.source, 'g') : re;
    if (!re.test(s)) { miss.push(what); return; }
    s = s.replace(re2, fn);
  };
  const glob = `vec3 gAzDbgMS = vec3(0.0);
vec4 gAzDbgRaw = vec4(0.0); vec3 gAzDbgIns = vec3(0.0); vec3 gAzDbgT = vec3(1.0); vec4 gAzDbgHaze = vec4(0.0); float gAzDbgD = -1.0; float gAzDbgH = 0.0;
#define AZ_DBG_SUN ${mode === 8 ? '0.0' : '1.0'}
#define AZ_DBG_SKY ${mode === 7 ? '0.0' : '1.0'}
`;
  if (!(mode >= 1 && mode <= 13)) return src;
  const at = s.search(/(vec4|void)\s+marchClouds\s*\(/);
  if (at < 0 || !s.includes('void applyAerialPerspective(')) { console.warn('雲除錯：找不到 marchClouds／applyAerialPerspective'); return src; }
  s = s.slice(0, at) + glob + s.slice(at);
  sub(/color\.rgb\s*=\s*color\.rgb\s*\*\s*transmittance\s*\+\s*inscatter\s*\*\s*color\.a\s*;/, (m) =>
    `gAzDbgRaw = color; gAzDbgIns = inscatter * color.a; gAzDbgT = transmittance; gAzDbgD = length(frontPosition - cameraPosition); gAzDbgH = flatH(frontPosition); gAzDbgMS = gAzLutMS * color.a;\n  ${m}`, '大氣透視');
  sub(/color\.rgb\s*=\s*mix\(\s*color\.rgb\s*,\s*haze\.rgb\s*,\s*haze\.a\s*\)\s*;/, (m) => `gAzDbgHaze = haze;\n  ${m}`, '薄霧');
  sub(/vec3\s+radiance\s*=\s*sunIrradiance\b/, () => 'vec3 radiance = AZ_DBG_SUN * sunIrradiance', '太陽光', true);
  sub(/radiance\s*\+=\s*skyIrradiance\b/, () => 'radiance += AZ_DBG_SKY * skyIrradiance', '天光', true);
  const out: Record<number, string> = {
    1: 'vec4(gAzDbgRaw.rgb, 1.0)', 2: 'vec4(gAzDbgIns, 1.0)', 3: 'vec4(gAzDbgRaw.rgb * gAzDbgT, 1.0)', 4: 'vec4(gAzDbgT, 1.0)',
    5: 'vec4(gAzDbgHaze.rgb * gAzDbgHaze.a, 1.0)', 6: 'vec4(gAzDbgD / 300000.0, gAzDbgH / 10000.0, color.a, 1.0)',
  };
  if (mode >= 9) {
    // 9～13：比較用的「平面大氣真值」＝沿平面直線逐段積分的單次散射（太陽透射率查表、鏡頭到該點的透射率用平面解析式），和查表算出來的分開看
    const dep = !/GetTransmittanceToSun\(\s*const AtmosphereParameters atmosphere,\s*const TransmittanceTexture/.test(s);
    const tsun = dep ? 'GetTransmittanceToSun(A, R + hx, mus)' : 'GetTransmittanceToSun(A, transmittance_texture, R + hx, mus)';
    const fn = `
vec3 azNumSS(const float hM, const vec3 view, const float dM) {
  AtmosphereParameters A = ATMOSPHERE;
  float R = A.bottom_radius, h = max(hM, 0.0) * METER_TO_LENGTH_UNIT, d = dM * METER_TO_LENGTH_UNIT;
  vec3 up = flatUpDir();
  float mu = dot(view, up), mus = dot(sunDirection, up), nu = dot(view, sunDirection);
  if (mu < 0.0) d = min(d, h / max(-mu, 1e-7));
  vec3 ray = vec3(0.0), mie = vec3(0.0);
  float prev = 0.0;
  for (int i = 1; i <= 256; ++i) {
    float t = float(i) / 256.0, sx = d * t * t, ds = sx - prev, sm = 0.5 * (sx + prev);
    prev = sx;
    float hx = max(h + mu * sm, 0.0);
    if (hx > A.top_radius - R) break;
    vec3 w = exp(-flatOpticalDepth(h, mu, sm)) * ${tsun} * ds;
    ray += w * flatProfileDensity(A.rayleigh_density, hx);
    mie += w * flatProfileDensity(A.mie_density, hx);
  }
  return A.solar_irradiance * (ray * A.rayleigh_scattering * RayleighPhaseFunction(nu) + mie * A.mie_scattering * MiePhaseFunction(A.mie_phase_function_g, nu)) * SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
}
`;
    const mi = s.search(/void\s+main\s*\(\s*\)/);
    if (mi < 0) miss.push('main'); else s = s.slice(0, mi) + fn + s.slice(mi);
    const o2: Record<number, string> = {
      9: 'vec4(gAzDbgD > 0.0 ? azNumSS(gCamH, rayDirection, gAzDbgD) * gAzDbgRaw.a : azNumSS(gCamH, rayDirection, 4.0e6), 1.0)',
      10: 'vec4(gAzDbgIns - gAzDbgMS, 1.0)', 11: 'vec4(gAzDbgMS, 1.0)',
      12: 'vec4(azSkyNow, 1.0)', 13: 'vec4(azNumSS(gCamH, rayDirection, 4.0e6), 1.0)',
    };
    const pre = mode === 12 ? 'vec3 azSkyT; vec3 azSkyNow = FlatSkyRadiance(gCamH * METER_TO_LENGTH_UNIT, rayDirection, 0.0, sunDirection, azSkyT);\n  ' : '';
    sub(/outputColor\s*=\s*color\s*;/, () => `${pre}outputColor = ${o2[mode]};`, '輸出');
  }
  else if (out[mode]) sub(/outputColor\s*=\s*color\s*;/, () => `outputColor = ${out[mode]};`, '輸出');
  if (miss.length) console.warn('雲除錯 cldbg=' + mode + '：找不到 ' + miss.join('、'));
  else console.info('雲除錯 cldbg=' + mode + ' 已套用');
  return s;
}

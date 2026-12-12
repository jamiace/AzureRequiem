import * as THREE from 'three';
/**
 * 自訂著色器（粒子、尾焰、雨絲、航跡、天空球）直接輸出「顯示用」的顏色。
 * 畫進線性的緩衝區時（體積雲的後製管線、海面的鏡像反射）要先還原成線性，最後才不會被重複加亮：
 * 這個值設成 1 時，補過程式的著色器會輸出線性色彩。
 */
export const LINEAR_OUT = { value: 0 };

/** 體積雲模式的特效雲遮擋與遠方霧化（第 41.12 版，見 VolumetricSky.ts 的說明） */
export const FX_CLOUD = {
  tCloudOv: { value: null as THREE.Texture | null },
  /** 第 41.60 版：雲的距離圖（r = 這個像素的雲離鏡頭多遠，公尺）：特效依實際距離判斷在雲的前面還是後面 */
  tCloudDV: { value: null as THREE.Texture | null },
  uCloudRes: { value: new THREE.Vector2(1, 1) },
  uCloudBand: { value: new THREE.Vector2(1e6, 1e6 + 1) },
  uCloudOn: { value: 0 },
  uCloudDepthReady: { value: 0 },
  /** 46.82：粒子雲遮擋用 5 點平均的雲前緣距離（window.__azrFix.occ） */
  uFxOccStable: { value: 1 },
  uFxRayScale: { value: new THREE.Vector2(1, 1) },
  uHazeCol: { value: new THREE.Color(0xb4d0e8) },
  uHazeRange: { value: new THREE.Vector2(14000, 110000) },
};

/**
 * 第 44.43 版（使用者回報：ANZU 背景有雲時邊緣馬賽克；從雲下往上看也要有正確的前後遮蔽）：
 *   ANZU 不再進體積雲的後製管線（雲是低解析度＋時間累積重建，以場景深度決定雲畫到哪裡，巨大機體的輪廓在低解析度裡一格一格，
 *   輪廓外一圈的雲被機體的深度截斷 → 鋸齒狀的暗邊）。改成：雲照「沒有 ANZU」的樣子完整算好，ANZU 之後用自己的材質以全解析度清楚畫上去，
 *   每個像素依雲的距離圖判斷「這個像素的雲在 ANZU 前面還是後面」：在前面的部分照雲的濃度蓋上（取剛剛畫好的雲畫面），在後面的不蓋。
 *   uCrispOn 只在那一次繪製時是 1（倒影、遮罩等其他繪製不受影響）
 */
export const CRISP = { uCrispOn: { value: 0 }, tCrispBg: { value: null as THREE.Texture | null } };
export function patchCrispMaterial(m: any) {
  if (!m || m.userData.crisp) return;
  m.userData.crisp = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh: any, r: any) => {
    if (prev) prev.call(m, sh, r);
    sh.uniforms.uCrispOn = CRISP.uCrispOn; sh.uniforms.tCrispBg = CRISP.tCrispBg;
    sh.uniforms.tCloudOv = FX_CLOUD.tCloudOv; sh.uniforms.tCloudDV = FX_CLOUD.tCloudDV; sh.uniforms.uCloudRes = FX_CLOUD.uCloudRes; sh.uniforms.uCloudDepthReady = FX_CLOUD.uCloudDepthReady;
    sh.fragmentShader = 'uniform float uCrispOn; uniform sampler2D tCrispBg; uniform sampler2D tCloudOv; uniform sampler2D tCloudDV; uniform vec2 uCloudRes; uniform float uCloudDepthReady;\n' +
      sh.fragmentShader.replace(/}\s*$/, `
  if (uCrispOn > 0.5) {
    vec2 crUv = gl_FragCoord.xy / uCloudRes;
    float crCov = clamp(texture2D(tCloudOv, crUv).a, 0.0, 1.0);
    float crC = 0.0;
    if (crCov > 0.0 && uCloudDepthReady > 0.5) {
      float crFront = texture2D(tCloudDV, crUv).r * 1000.0;
      float crD = length(vViewPosition);
      if (crFront > 1.0) crC = crCov * smoothstep(crFront * 0.97 - 60.0, crFront * 1.08 + 220.0, crD);
    }
    gl_FragColor.rgb = mix(gl_FragColor.rgb, texture2D(tCrispBg, crUv).rgb, crC);
  }
}`);
  };
  const pk = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : () => '';
  m.customProgramCacheKey = () => pk() + '|crisp';
  m.needsUpdate = true;
}

/**
 * 雲影（第 41.25 版）：雲的影子落在地面、樹與海面上。
 *   體積雲模式（uCsMode = 1）：直接讀體積雲（Takram three-clouds）自己算的陰影圖——從太陽方向看過去、每一點被雲擋掉多少光，
 *     分成近、遠兩張（依離鏡頭的距離選用）。影子的位置、形狀、濃淡和移動都和天上的雲一致。
 *     地面是在雲之前畫的，所以用的是上一格的陰影圖與對應的矩陣（兩者一起晚一格，位置仍然對得上）。
 *   一般立體雲模式（uCsMode = 2）：雲團建立時從正上方烘焙成一張覆蓋圖，沿太陽方向投影到地面。
 */
export const CLOUD_SH = {
  tCsMap: { value: null as THREE.Texture | null },
  tCsArr: { value: null as THREE.Texture | null },
  uCsMode: { value: 0 },
  uCsMat: { value: [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()] },
  uCsInt: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
  /** 主鏡頭的 view 矩陣（選近／遠陰影圖用；倒影那一次繪製也要用主鏡頭的） */
  uCsView: { value: new THREE.Matrix4() },
  /** x = 陰影圖數量、y = 鏡頭 near、z = 陰影最遠距離、w = 陰影頂面高度（公尺） */
  uCsP: { value: new THREE.Vector4(0, 1, 1, 0) },
  /** 一般立體雲：雲層高度（公尺） */
  uCsH: { value: 3000 },
  uCsSun: { value: new THREE.Vector3(0, 1, 0) },
  /** 影子最深處擋掉多少陽光（0 = 關閉） */
  uCsK: { value: 0 },
  uCsDbg: { value: 0 },      // 第 45.24 版：畫面測試用（1 = 地面、海面直接畫出雲影係數）
  /** 一般立體雲的覆蓋圖範圍：x0、z0、1/寬、1/深 */
  uCsRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  /** 第 41.56 版：一般立體雲模式的核爆雲洞（x、z、半徑、強度）：洞底下沒有雲影（體積雲模式的陰影圖本身就有洞） */
  uCsNk: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 第 41.57 版：核爆燒焦的地面（x、z、半徑、強度）與餘燼的火光（強度、時間） */
  uNkBurn: { value: new THREE.Vector4(0, 0, 0, 0) },
  uNkEmb: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 第 41.76 版：第二顆核彈的焦痕（同時有兩顆以上時） */
  uNkBurn2: { value: new THREE.Vector4(0, 0, 0, 0) },
  uNkEmb2: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 45.97：核爆彈坑（x、z、坑半徑、深度；0 = 沒有坑），和 uNkBurn／uNkBurn2 同順序（見 world/nukeCrater.ts） */
  uNkCr: { value: new THREE.Vector4(0, 0, 0, 0) },
  uNkCr2: { value: new THREE.Vector4(0, 0, 0, 0) },
};
export const CLOUD_SH_GLSL = `
precision highp sampler2DArray;
uniform sampler2D tCsMap; uniform sampler2DArray tCsArr; uniform float uCsMode; uniform mat4 uCsMat[4]; uniform vec2 uCsInt[4]; uniform mat4 uCsView;
uniform float uCsDbg; uniform vec4 uCsP; uniform float uCsH; uniform vec3 uCsSun; uniform float uCsK; uniform vec4 uCsRect; uniform vec4 uCsNk; uniform vec4 uNkBurn; uniform vec4 uNkEmb; uniform vec4 uNkBurn2; uniform vec4 uNkEmb2; uniform vec4 uNkCr; uniform vec4 uNkCr2;
float nbH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float nbN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(nbH(i), nbH(i + vec2(1,0)), f.x), mix(nbH(i + vec2(0,1)), nbH(i + vec2(1,1)), f.x), f.y); }
vec2 nbH2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
/** 裂紋：到最近兩個細胞中心的距離差（0 = 正好在裂縫上） */
float nbCrack(vec2 p){
  vec2 i = floor(p), f = fract(p); float f1 = 8.0, f2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); float d = length(g + nbH2(i + g) - f);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return f2 - f1;
}
/**
 * 45.97（使用者：核爆後的地面要像樣——參考現實與遊戲的表現重做）：核爆地面疤痕。由內往外：
 *   坑底（q < 0.85，q = 到爆心距離 ÷ 坑半徑）：沙土熔成的玻璃（Trinity 的 trinitite：暗綠到黑），剛爆時是一片熔岩：
 *     暗色的結殼板塊之間是發亮的熔岩縫，越冷縫越細、越暗，最後只剩黑綠色的玻璃面
 *   坑緣（q 0.85～1.3）：被掀起、翻出來的土塊——一塊塊沿圓周拉長的地塊，深淺不一，塊與塊之間是黑色的裂縫
 *   放射狀地裂：從坑緣往外裂到約 1.5～2.6 倍坑半徑，長短不一；剛爆時縫裡也發紅光
 *   噴出物（q 1～3）：翻出來的較淺色土石，放射狀條紋（和地形的放射隆起同一個公式）
 *   全毀區（約 0.24 R ≈ 1.6 km）：灰色的灰燼＋黑色煤灰斑塊（城市燒成灰）。45.97：反照率 0.27 → 0.15（ROG 正午俯視像漂白的白紙）；坑底玻璃改成偏黑的中性色（正午俯視原本偏青藍，像一池水）
 *   重燒區（約 0.5 R ≈ 3.4 km）：深褐黑的炭化地面、殘火；外緣一圈較深的衝擊環
 *   焦黑區（約 0.85 R ≈ 5.8 km）：褐色斑駁的焦痕、放射條紋
 *   外緣（到約 1.0 R）：草木被烤黃（乘在原本的顏色上）
 * 顏色用「絕對的反照率 × 這一點收到的光」取代原本的顏色（原本是乘暗：倒塌的建築已經是黑的，再乘也看不出分層，遠看只剩大氣的藍）
 * 沒有彈坑（高空爆炸）時，只有灰燼、焦土各層，沒有熔岩與坑。
 */
vec3 nbAlb = vec3(0.0); float nbCov = 0.0; vec3 nbMul = vec3(1.0);
vec3 nukeScar1(vec3 wp, vec4 B, vec4 E, vec4 C) {
  nbCov = 0.0; nbMul = vec3(1.0); nbAlb = vec3(0.0);
  if (B.w <= 0.0) return vec3(0.0);
  float R = B.z; vec2 rel = wp.xz - B.xy; float d = length(rel);
  if (d > R * 1.15) return vec3(0.0);
  float ang = d > 1.0 ? atan(rel.y, rel.x) : 0.0;      // 第 41.73 版：atan(0,0) 在手機上是 NaN
  float u = d / R;
  float w1 = nbN(wp.xz / 700.0) - 0.5, w2 = nbN(wp.xz / 1300.0 + 11.0) - 0.5, w3 = nbN(wp.xz / 420.0 + 23.0) - 0.5;
  float streak = nbN(vec2(ang * 9.0, d / 3200.0)) * 0.6 + nbN(vec2(ang * 31.0, d / 1500.0 + 7.0)) * 0.4;
  vec2 rp = mat2(0.8, -0.6, 0.6, 0.8) * wp.xz;      // 轉個角度，雜訊的格子不會和世界座標對齊（之前斑塊邊緣有方格鋸齒）
  float blot = nbN(rp / 160.0 + 3.0) * 0.5 + nbN(wp.xz / 61.0 + 9.0) * 0.3 + nbN(rp / 23.0 + 17.0) * 0.2;
  float grain = nbN(wp.xz / 9.0) * 0.5 + nbN(rp / 23.0 + 5.0) * 0.5;
  vec3 glow = vec3(0.0);
  // 外緣：烤黃
  float frin = 1.0 - smoothstep(0.92, 1.10, u + w2 * 0.10);
  vec3 mul = mix(vec3(1.0), vec3(1.0, 0.86, 0.6), frin * (0.3 + 0.45 * smoothstep(0.45, 0.8, blot)));
  // 焦黑區：褐色斑駁
  float scor = 1.0 - smoothstep(0.76, 0.92, u + w1 * 0.12 + w3 * 0.05);
  vec3 alb = vec3(0.16, 0.11, 0.07) * (0.7 + 0.6 * blot) * (0.85 + 0.3 * streak);
  float cov = scor * clamp(0.4 + 0.45 * smoothstep(0.35, 0.7, blot) + 0.2 * (streak - 0.5), 0.0, 1.0);
  // 重燒區：炭化的深褐黑
  float heavy = 1.0 - smoothstep(0.44, 0.56, u + w2 * 0.10);
  alb = mix(alb, vec3(0.07, 0.05, 0.035) * (0.7 + 0.6 * blot) * (0.85 + 0.3 * streak), heavy);
  cov = mix(cov, 0.85 + 0.15 * blot, heavy);
  float ringU = 0.5 + w2 * 0.10, ring = exp(-pow((u - ringU) / 0.02, 2.0)) * (0.7 + 0.3 * streak);
  alb = mix(alb, vec3(0.035, 0.03, 0.025), ring * 0.8); cov = max(cov, ring * 0.9);
  // 全毀區：灰白灰燼＋煤灰斑
  float ash = 1.0 - smoothstep(0.20, 0.27, u + w1 * 0.06);
  vec3 ashC = mix(vec3(0.155, 0.145, 0.13), vec3(0.04, 0.036, 0.032), smoothstep(0.42, 0.64, blot)) * (0.85 + 0.3 * grain);
  alb = mix(alb, ashC, ash); cov = mix(cov, 1.0, ash);
  // 殘火：重燒區、全毀區
  float e = nbN(wp.xz / 45.0 + vec2(E.y * 0.15, 0.0)) * 0.6 + nbN(wp.xz / 13.0) * 0.4;
  glow += vec3(1.0, 0.3, 0.05) * smoothstep(0.7, 0.92, e) * max(heavy * 0.5, ash) * E.x * 1.25 * (0.75 + 0.25 * sin(E.y * 5.0 + e * 40.0));
  if (C.w > 0.0) {
    float sa = 0.05 * sin(3.0 * ang + 1.3) + 0.035 * sin(7.0 * ang + 0.4) + 0.02 * sin(13.0 * ang + 2.1);
    float q = d / (C.z * (1.0 + sa));
    float hot = E.z;
    // 噴出物：放射條紋（淺色翻土）
    float ejK = smoothstep(0.95, 1.08, q) * (1.0 - smoothstep(1.8, 3.2, q + w3 * 0.6));
    float ray = pow(0.5 + 0.5 * sin(23.0 * ang + 3.0 * sin(5.0 * ang)), 4.0), ray2 = nbN(vec2(ang * 60.0, d / 260.0));
    vec3 ejC = mix(vec3(0.06, 0.052, 0.045), vec3(0.25, 0.21, 0.165), clamp(ray * 0.75 + ray2 * 0.55 - 0.2, 0.0, 1.0)) * (0.85 + 0.3 * grain);
    alb = mix(alb, ejC, ejK * 0.9); cov = max(cov, ejK);
    // 坑緣：掀起的土塊（沿圓周拉長）＋塊間黑縫
    float rimK = smoothstep(0.8, 0.9, q) * (1.0 - smoothstep(1.15, 1.42, q + w3 * 0.25));
    vec2 pq = vec2(ang * C.z / 38.0, d / 26.0);
    float pc = nbCrack(pq), pid = nbN(floor(pq) * 0.73 + 0.5);
    vec3 rimC = mix(vec3(0.08, 0.06, 0.045), vec3(0.26, 0.2, 0.15), pid) * (0.25 + 0.75 * smoothstep(0.02, 0.12, pc));
    alb = mix(alb, rimC, rimK); cov = max(cov, rimK);
    // 坑壁（q 0.6～0.9）：往坑底的放射溝痕
    float wallK = smoothstep(0.55, 0.8, q) * (1.0 - smoothstep(0.85, 0.95, q));
    alb = mix(alb, vec3(0.05, 0.045, 0.04) * (0.6 + 0.8 * nbN(vec2(ang * 70.0, d / 40.0))), wallK);
    // 放射狀地裂：每一條長度不同
    float fa = ang * 22.0 / 6.2832 + (nbN(vec2(d / 170.0, ang * 4.0)) - 0.5) * 0.5;
    float fid = floor(fa + 0.5), fx = abs(fa - fid);
    float flen = 1.4 + 1.2 * fract(sin(fid * 12.9898) * 43758.5453);
    float fw = 0.035 * (1.0 - smoothstep(1.0, flen, q)) * (0.6 + 0.4 * nbN(vec2(d / 60.0, fid)));
    float fK = (1.0 - smoothstep(fw * 0.4, fw, fx * (C.z * q) / C.z)) * smoothstep(0.88, 0.98, q) * (1.0 - smoothstep(flen - 0.25, flen, q));
    alb *= 1.0 - 0.88 * fK; cov = max(cov, fK);
    glow += vec3(1.0, 0.25, 0.04) * fK * hot * hot * 1.4;
    // 坑底：熔成玻璃；剛爆時是熔岩湖（暗色結殼板塊＋發亮的縫），越冷縫越細
    float floorK = 1.0 - smoothstep(0.82, 0.92, q);
    vec3 glass = mix(vec3(0.028, 0.03, 0.026), vec3(0.06, 0.062, 0.045), nbN(wp.xz / 22.0)) * (0.8 + 0.4 * grain);
    alb = mix(alb, glass, floorK); cov = max(cov, floorK);
    if (hot > 0.0 && floorK > 0.0) {
      vec2 lq = wp.xz / 85.0; lq += (vec2(nbN(lq * 1.7), nbN(lq * 1.7 + 19.0)) - 0.5) * 0.8;
      vec2 lq2 = wp.xz / 32.0 + 31.0; lq2 += (vec2(nbN(lq2 * 2.3 + 3.0), nbN(lq2 * 2.3 + 41.0)) - 0.5) * 0.9;
      float c1 = nbCrack(lq), c2 = nbCrack(lq2);
      float wid = 0.04 + 0.32 * hot * hot;      // 剛爆時縫很寬（幾乎整片是熔岩），冷卻後變細
      float line = max(1.0 - smoothstep(0.0, wid, c1), (1.0 - smoothstep(0.0, wid * 0.6, c2)) * 0.6);
      float core = 1.0 - smoothstep(0.0, 0.55, q);      // 坑中央最熱
      float pulse = 0.78 + 0.22 * sin(E.y * 0.9 + nbN(wp.xz / 160.0) * 12.0);
      vec3 lava = mix(vec3(1.0, 0.12, 0.02), mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.86, 0.45), core * hot), line) * line * (0.6 + 1.8 * hot);
      lava += vec3(1.0, 0.18, 0.03) * (1.0 - smoothstep(0.0, 0.3, c1)) * 0.25 * hot;      // 縫旁邊被烤紅的結殼
      glow += lava * floorK * pulse * (0.3 + 0.7 * hot) * 1.5;
    }
  }
  nbAlb = alb; nbCov = clamp(cov, 0.0, 1.0) * B.w; nbMul = mix(vec3(1.0), mul, B.w);
  return glow * B.w;
}
/** 套用到這一點：col = 原本的顏色、irr = 這一點收到的光（已除以 π，乘反照率就是輸出） */
vec3 nukeApply(vec3 wp, vec3 col, vec3 irr) {
  if (uNkBurn.w > 0.0) { vec3 g = nukeScar1(wp, uNkBurn, uNkEmb, uNkCr); col = mix(col * nbMul, nbAlb * irr, nbCov) + g; }
  if (uNkBurn2.w > 0.0) { vec3 g = nukeScar1(wp, uNkBurn2, uNkEmb2, uNkCr2); col = mix(col * nbMul, nbAlb * irr, nbCov) + g; }
  return col;
}
float csRead(vec3 wp, int ci, float dTop) {
  vec4 clip = uCsMat[ci] * vec4(wp, 1.0);
  vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return -1.0;      // 第 45.24 版：範圍外回傳 -1，由呼叫端改用下一層
  vec2 tx = 1.6 / vec2(textureSize(tCsArr, 0).xy);      // 第 41.30 版：取樣範圍加大（0.75 → 1.6 個像素）：陰影圖每幀跟著鏡頭移動，邊緣太銳利時在地面上閃
  float od = 0.0;
  for (int i = 0; i < 4; i++) {      // 四個取樣：影子的邊緣柔和一點
    vec2 o = vec2(i == 0 || i == 3 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0) * tx;
    vec4 sh = texture(tCsArr, vec3(uv + o, float(ci)));      // r：雲的前緣距離、g：平均消光、b：最大光學厚度
    od += min(sh.b, sh.g * max(0.0, dTop - sh.r * 1000.0));      // 第 41.84 版：陰影圖的距離改存公里
  }
  return od * 0.25;
}
/** 第 45.24 版：除錯（uCsDbg = 2）：r = 是否落在陰影圖內、g = 讀到的光學厚度、b = 陰影圖 r 通道（雲前緣距離，公里 / 20） */
vec3 csDebug(vec3 wp) {
  if (uCsMode < 0.5 || uCsMode > 1.5) return vec3(1.0, 0.0, 1.0);
  float sy = max(uCsSun.y, 0.3), dTop = (uCsP.w - wp.y) / sy;
  float depth = ((uCsView * vec4(wp, 1.0)).z + uCsP.y) / (uCsP.y - uCsP.z);
  int n = int(uCsP.x + 0.5), ci = n - 1;
  for (int i = 0; i < 4; i++) if (i < n && depth >= uCsInt[i].x && depth < uCsInt[i].y) { ci = i; break; }
  vec4 clip = uCsMat[ci] * vec4(wp, 1.0);
  vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
  float inR = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? 0.0 : 1.0;
  vec4 sh = texture(tCsArr, vec3(clamp(uv, 0.0, 1.0), float(ci)));
  return vec3(inR * (0.5 + 0.5 * float(ci) / 3.0), clamp(max(csRead(wp, ci, dTop), 0.0), 0.0, 1.0), clamp(sh.r / 20.0, 0.0, 1.0) + (sh.g > 0.0 ? 0.0 : 0.0));
}
/** 這一點照得到多少陽光（1 = 沒有雲擋住） */
float cloudShadow(vec3 wp) {
  if (uCsK < 0.001 || uCsMode < 0.5) return 1.0;
  // 第 41.28 版：黃昏（太陽很低）時雲影被拉成很長的條紋，而且陰影圖斜投影的解析度不夠，一直閃。
  //   真實的低角度陽光穿過的大氣很厚，雲影本來就很淡、很模糊：太陽高度 17° 以下影子逐漸變淡，4° 以下沒有；投影長度也有上限
  float lowK = smoothstep(0.07, 0.3, uCsSun.y);
  if (lowK < 0.001) return 1.0;
  float sy = max(uCsSun.y, 0.3);
  if (uCsMode < 1.5) {
    float dTop = (uCsP.w - wp.y) / sy;
    if (dTop <= 0.0) return 1.0;                                // 已經在雲層上面
    float depth = ((uCsView * vec4(wp, 1.0)).z + uCsP.y) / (uCsP.y - uCsP.z);
    if (depth >= 1.0) return 1.0;
    int n = int(uCsP.x + 0.5), ci = n - 1;
    for (int i = 0; i < 4; i++) if (i < n && depth >= uCsInt[i].x && depth < uCsInt[i].y) { ci = i; break; }
    float od = csRead(wp, ci, dTop);
    // 第 45.24 版：這一層的陰影圖沒涵蓋到這一點（鏡頭附近、朝太陽看的斜下方）：改讀下一層。原本直接當作沒有雲，
    //   海面上會出現一條直的斜邊，邊外整片全亮、雲影裡的反光也跟著冒出來
    for (int k = 0; k < 3; k++) if (od < 0.0 && ci < n - 1) { ci++; od = csRead(wp, ci, dTop); }
    od = max(od, 0.0);
    // 兩張陰影圖交界：往下一張漸變，不會有一條線
    float e = uCsInt[ci].y, bw = 0.12 * e;
    if (ci < n - 1 && depth > e - bw) { float o2 = csRead(wp, ci + 1, dTop); if (o2 >= 0.0) od = mix(od, o2, (depth - (e - bw)) / bw); }
    float fade = 1.0 - smoothstep(0.8, 1.0, depth);
    return 1.0 - uCsK * lowK * (1.0 - exp(-od)) * fade;
  }
  float t = (uCsH - wp.y) / sy;
  if (t <= 0.0) return 1.0;
  vec2 uv = ((wp + uCsSun * t).xz - uCsRect.xy) * uCsRect.zw;
  float d = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? 0.0 : texture(tCsMap, uv).r;
  if (uCsNk.w > 0.0) { float dn = length((wp + uCsSun * t).xz - uCsNk.xy); d *= mix(1.0, smoothstep(uCsNk.z * 0.9, uCsNk.z * 1.05, dn), uCsNk.w); }
  return 1.0 - uCsK * lowK * d;
}
`;

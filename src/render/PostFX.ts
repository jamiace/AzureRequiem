import { gpuPass } from './GpuCapture';
import { hideSoft, showAll } from './fxOrder';
import * as THREE from 'three';
import { damp } from '../core/math';
import { COMMON } from '../data/common';
import { FX_CLOUD } from './linear';

/**
 * 後製：加速／後燃器時的畫面邊緣徑向模糊與少量速度線。
 * 做法：場景照常畫到畫面上（材質的色調對應、sRGB 輸出、反鋸齒都維持原樣），
 * 需要效果時再把畫面複製成一張貼圖，用它畫一個全螢幕的模糊。強度為 0 時完全不經過後製。
 * 場景怎麼畫由呼叫端決定（一般直接繪製，或是體積雲的後製管線），這裡只處理最後的速度效果。
 */
export class PostFX {
  private fb: THREE.FramebufferTexture | null = null;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  strength = 0;
  private time = 0;
  private size = new THREE.Vector2();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uStrength: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1.78 }, uDensity: { value: 0.14 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uFlow: { value: 1 }, uW: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uW2: { value: Array.from({ length: 8 }, () => new THREE.Vector4(1, -1, 0, 0)) }, uW3: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uWN: { value: 0 }, uMask: { value: new THREE.Vector4(0, 0, 0, 0) }, uH: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uHW: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uHN: { value: 0 }, tCloak: { value: null }, uCloak: { value: 0 }, tCkFront: { value: null }, uCkFrontOn: { value: 0 }, uCkTx: { value: new THREE.Vector2(1 / 960, 1 / 540) }, uGrade: { value: new THREE.Vector4(1, 1, 1, 0) }, uCgS: { value: new THREE.Vector4(1, 1, 1, 1) }, uCgH: { value: new THREE.Vector4(1, 1, 1, 1) }, uCgV: { value: new THREE.Vector4(0, 0, 0, 0) }, uCgP: { value: 0 }, tFg: { value: null }, uFgOn: { value: 0 }, tCloudDV: FX_CLOUD.tCloudDV, tCloudOv: FX_CLOUD.tCloudOv, uPostCloud: { value: 0 }, uCkD: { value: 1e9 }, uWD: { value: new Array(8).fill(1e9) }, uHD: { value: Array.from({ length: 8 }, () => new THREE.Vector2(1e9, 1e9)) } },
      depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uStrength; uniform float uTime; uniform float uAspect; uniform float uDensity; uniform vec2 uCenter; uniform float uFlow; varying vec2 vUv;
        uniform vec4 uGrade; uniform vec4 uCgS; uniform vec4 uCgH; uniform vec4 uCgV; uniform float uCgP; uniform vec4 uW[8]; uniform vec4 uW2[8]; uniform vec4 uW3[8]; uniform int uWN; uniform vec4 uMask; uniform vec4 uH[8]; uniform vec4 uHW[8]; uniform int uHN; uniform sampler2D tCloak; uniform float uCloak; uniform vec2 uCkTx; uniform sampler2D tCkFront; uniform float uCkFrontOn;
        uniform sampler2D tFg; uniform float uFgOn; uniform float uWD[8]; uniform vec2 uHD[8]; uniform sampler2D tCloudDV; uniform sampler2D tCloudOv; uniform float uPostCloud; uniform float uCkD;
        float hash(float n){ return fract(sin(n) * 43758.5453); }
        // 第 42.11 版：前景遮擋——tFg 存的是比效果近的物體（飛機、Stingray 機體）到鏡頭的距離（公尺，0 = 沒有東西）。
        //   效果（震波、熱擾動）在那個像素比遮擋物遠，就不扭曲：誰在前面，誰就不被折射蓋過
        float fgOcc(vec2 uv, float d){
          float o = 1.0;
          if (uFgOn > 0.5) { float f = texture2D(tFg, uv).r; if (f > 0.0 && f < d) o = 0.0; }
          // 第 42.12 版（審查）：體積雲模式——這個像素的雲比效果近，就依雲的濃度擋掉（雲的距離圖以公里存）
          // 第 42.14 版（審查）：原本共用體積雲的開關，但它在體積雲畫完就被歸零，這個判斷從來沒有執行；改用自己的開關，並和特效一樣做漸變
          if (uPostCloud > 0.5) { float fr = texture2D(tCloudDV, uv).r * 1000.0; if (fr > 1.0) o *= 1.0 - clamp(texture2D(tCloudOv, uv).a, 0.0, 1.0) * smoothstep(fr * 0.9 - 150.0, fr * 1.12 + 250.0, d); }
          return o;
        }
        // 第 44.43 版：迷彩只用雲的前後判斷（飛機、特效改由前景不透明度圖 tCkFront 處理；前景距離圖 tFg 只在有震波／熱擾動時才有，而且光束外暈整片都算進去）
        float cloudOcc(vec2 uv, float d){
          float o = 1.0;
          if (uPostCloud > 0.5) { float fr = texture2D(tCloudDV, uv).r * 1000.0; if (fr > 1.0) o *= 1.0 - clamp(texture2D(tCloudOv, uv).a, 0.0, 1.0) * smoothstep(fr * 0.9 - 150.0, fr * 1.12 + 250.0, d); }
          return o;
        }
        void main(){

          // 第 41.28 版：震波的畫面折射。每個震波 = 畫面上的中心（xy）、目前的半徑（z，以畫面高度為 1）、強度（w）。
          //   一圈往外擴散的「空氣被擠壓」的殼：殼的外側把背景往外推、內側往內拉，看起來像透過一層透明的氣浪看過去
          vec2 uv0 = vUv;
          // 第 41.28 版：自機（畫面前景）不被震波扭曲——後製拿不到深度，用自機在畫面上的範圍（橢圓）擋掉
          float wMask = 1.0;      // 第 42.12 版（審查）：改用前景距離圖判斷前後（tFg），這個橢圓不再使用——它會連自機前方的爆炸也一起擋掉
          for (int i = 0; i < 8; i++) {
            if (i >= uWN) break;
            vec4 w = uW[i], w2 = uW2[i];
            // 第 41.83 版：w2.x = 橫向／縱向半徑比（核爆的球殼依實際透視投影成橢圓，不是畫面上的正圓）；
            //   w2.y = 地面線（畫面 y，< 0 = 沒有）：地面線以下的殼被地面切掉；w2.z = 輪廓不規則的程度
            vec2 d = vec2((vUv.x - w.x) * uAspect / max(w2.x, 0.05), vUv.y - w.y);
            float ang = length(d) > 1e-5 ? atan(d.y, d.x) : 0.0;
            // 輪廓起伏：殼的半徑沿圓周忽大忽小（核爆的球殼掃過不平的空氣、雲層），隨時間變化
            float wob = 1.0 + w2.z * (0.06 * sin(ang * 3.0 + uTime * 0.7 + float(i)) + 0.045 * sin(ang * 7.0 - uTime * 1.3) + 0.03 * sin(ang * 13.0 + uTime * 2.1));
            float r = length(d), th = clamp(w.z * 0.2, 0.008, 0.07);      // 殼的厚度（第 41.28 版：變薄，只是一圈）
            float x = (r - w.z * wob) / (th * 0.49);
            float prof = x * exp(-x * x * 1.4);                   // 殼的剖面：前緣往外、後緣往內（S 形）
            vec2 n = d / max(r, 1e-4);
            float rip = 0.75 + 0.25 * sin(ang * 9.0 + w.z * 40.0) * sin(ang * 5.0 - w.z * 23.0);      // 殼不是完美的圓：沿圓周強弱不均，像擾動的空氣
            rip = mix(rip, 0.45 + 0.55 * sin(ang * 6.0 + uTime * 0.9 + w.z * 9.0) * sin(ang * 11.0 - uTime * 1.7) + 0.35, min(w2.z, 1.0));
            // 地面線：畫面上一條直線（uW3 = 線上一點 xy、指向地面上方那一側的法向量 zw；機身傾斜、往下看時線也跟著斜）
            float cut = w2.y < 0.0 ? 1.0 : smoothstep(-0.012, 0.02, dot(vec2((vUv.x - uW3[i].x) * uAspect, vUv.y - uW3[i].y), uW3[i].zw));
            // 第 41.83 版：位移量加上軟性上限（約畫面高的 5%）：核爆的強度 ×10 會把很遠的像素拉過來，變成一團團彩色的拖影
            float oc = fgOcc(vUv, uWD[i]);
            float disp = prof * rip * cut * w.w * min(th, 0.045) * 7.2 * wMask * oc;
            disp = 0.4 * disp / (1.0 + abs(disp) / 0.05);
            disp *= fgOcc(vUv - vec2(n.x * w2.x / uAspect, n.y) * disp, uWD[i]);      // 第 42.14 版（審查）：被拉過來的來源像素也要在震波後面
            uv0 -= vec2(n.x * w2.x / uAspect, n.y) * disp;      // 位移量：第 41.35 版依使用者要求再加強為 3 倍（2.4 → 7.2）；自機遮罩仍會擋掉
            // 殼內側殘留的細碎熱擾動（越往後越淡）
            float inner = (1.0 - smoothstep(0.0, w.z, r)) * w.w * 0.0018 * wMask * cut * oc;
            uv0 += vec2(sin(vUv.y * 180.0 + uTime * 30.0), cos(vUv.x * 160.0 - uTime * 26.0)) * inner;
          }
          // 第 41.36 版：戰術雷射光束的熱擾動（光柱發熱、周圍空氣扭曲），只在機鼻前方 2,000 ft 內。
          //   uH[i] = 光束這一段在畫面上的兩端（xy = 機鼻端、zw = 遠端），uHW[i] = 兩端的半寬（以畫面高度為 1）、強度、這一段的長度（公尺）。
          //   不是一圈一圈，而是沿著光柱、離光柱越近越強的細碎晃動，紋路往外、往前流動，像熱氣
          for (int i = 0; i < 8; i++) {
            if (i >= uHN) break;
            vec2 A = vec2(uH[i].x * uAspect, uH[i].y), B = vec2(uH[i].z * uAspect, uH[i].w), P = vec2(vUv.x * uAspect, vUv.y);
            vec2 ab = B - A; float l2 = max(dot(ab, ab), 1e-8);
            float t = clamp(dot(P - A, ab) / l2, 0.0, 1.0);
            vec2 dv = P - (A + ab * t);
            float w = mix(uHW[i].x, uHW[i].y, t), q = length(dv) / w;
            if (q > 3.2) continue;
            vec2 ax = ab / sqrt(l2), nn = vec2(-ax.y, ax.x);
            float sgn = dot(dv, nn) >= 0.0 ? 1.0 : -1.0;
            float sm = t * uHW[i].w;                                  // 沿光束的距離（公尺）
            bool plume = uHW[i].z < 0.0;                              // 第 41.36 版：後燃器噴嘴後方的熱氣（uHW.z 為負）
            float pw = abs(uHW[i].z);
            float fall = plume ? exp(-q * q * 0.7) : smoothstep(0.12, 0.75, q) * exp(-q * q * 0.55);      // 光柱本身幾乎不動，周圍的空氣晃得最明顯；尾焰的熱氣整片都晃
            float ends = plume ? smoothstep(0.0, 0.015, t) * (1.0 - smoothstep(0.25, 1.0, t))
                               : smoothstep(0.0, 0.025, t) * (1.0 - smoothstep(0.55, 1.0, t));      // 雷射：機鼻那端很快出現，2,000 ft 那端漸漸消失
            float n1 = sin(sm * 0.42 - uTime * 9.0 + q * 4.3 * sgn) * sin(sm * 0.13 + uTime * 3.7 - q * 2.1);
            float n2 = sin(sm * 0.29 + uTime * 6.3 - q * 3.7) * cos(sm * 0.071 - uTime * 2.6 + q * 1.3);
            float n3 = sin(q * 7.0 - uTime * 14.0 + sm * 0.05);       // 往外擴散的熱氣紋
            vec2 disp = nn * sgn * (n1 * 0.7 + n3 * 0.45) + ax * n2 * 0.25;
            if (plume) {      // 尾焰：用畫面座標的細碎亂流（不是以光束為中心的一圈圈），不停變化、慢慢往外飄
              vec2 u = P / w;
              float a1 = sin(u.x * 3.1 + uTime * 13.0 + sin(u.y * 2.3 - uTime * 5.0)) * sin(u.y * 3.7 - uTime * 11.0);
              float a2 = sin(u.y * 2.9 + uTime * 9.0 + sin(u.x * 1.9 + uTime * 7.0)) * sin(u.x * 4.3 + uTime * 15.0);
              disp = vec2(a1, a2) * 0.8;
            }
            float amp = min(w * (plume ? 0.2 : 0.16), plume ? 0.006 : 0.009) * fall * ends * pw * (plume ? 1.0 : wMask);      // 第 41.37 版：尾焰熱氣不套自機遮罩，從噴嘴口就開始（機後視角看得到）
            float hd = 1.0 / mix(1.0 / uHD[i].x, 1.0 / uHD[i].y, t);      // 第 42.14 版（審查）：透視下的距離（倒數線性內插）
            amp *= fgOcc(vUv, hd);
            vec2 dsp = vec2(disp.x / uAspect, disp.y) * amp;
            amp *= fgOcc(vUv + dsp, hd);      // 被拉過來的那個像素也不能比熱擾動近（不會把前面亮的雲拖進來）
            // 47.02（導演：「f22後燃器內部會閃爍」；實測 ?azrtest=abflick：關掉這段熱擾動，噴口區閃爍 5.06 → 1.47）：
            //   熱氣從噴嘴口就開始，距離判斷又扣掉半寬，從後方看時整個噴口內部（環紋、葉片）都在熱氣「前面」而被扭曲，細紋每幀左右晃 → 看起來在閃。
            //   尾焰熱氣改成不扭曲飛機本身（前景距離圖有東西的像素，自己或被拉過來的那個都算）：熱氣只晃尾焰後面的背景
            if (plume && uFgOn > 0.5 && (texture2D(tFg, vUv).r > 0.0 || texture2D(tFg, vUv + dsp).r > 0.0)) amp = 0.0;
            uv0 += vec2(disp.x / uAspect, disp.y) * amp;
          }
          // 第 42.1 版：光學迷彩——Stingray 隱形時，整架的外型由「被擠壓的空氣」構成：
          //   tCloak 是另外畫的一張遮罩（rg = 表面法線在畫面上的方向、b = 掠射程度、a = 有沒有機體），
          //   機體蓋到的像素把背景沿法線方向推開（輪廓邊緣最強），裡面有緩慢流動的波紋——看得到形狀，看不到機體本身
          float ckRim = 0.0, ckRimF = 1.0;
          if (uCloak > 0.0) {
            vec4 ck = texture2D(tCloak, vUv);
            // 第 44.43 版（使用者回報：迷彩透明時輪廓鋸齒明顯）：遮罩改成多重取樣（邊緣的 a = 覆蓋比例，rgb 也跟著被乘上覆蓋比例，要除回來），
            //   再用周圍 8 點把覆蓋比例柔化成約 3 個畫面像素寬的過渡——推移量從 0 平順長到全強，輪廓不再是一格一格的階梯
            float ckA = ck.a * 4.0;
            for (int j = 0; j < 8; j++) {
              float an = float(j) * 0.7853982;
              ckA += texture2D(tCloak, vUv + vec2(cos(an), sin(an)) * uCkTx * 1.25).a;
            }
            ckA /= 12.0;
            if (ckA > 0.01 && ck.a > 0.004) {
              ck.rgb /= max(ck.a, 0.004); ck.a = smoothstep(0.0, 1.0, ckA);
              vec2 cn = ck.rg * 2.0 - 1.0;
              // 機體正面幾乎不動（只有很淡、緩慢的波紋），輪廓與稜線（掠射角大的地方）把背景明顯推開 → 看得出是一架飛機的形狀，而不是一團亂晃
              float wob = sin(vUv.y * 60.0 + uTime * 1.6 + cn.x * 4.0) * cos(vUv.x * 46.0 - uTime * 1.2 + cn.y * 3.0);
              float e3 = ck.b * ck.b * ck.b;
              float gate = uCloak * ck.a * wMask * cloudOcc(vUv, uCkD);      // 第 42.12 版：雲在 Stingray 前面時被雲擋住      // 自機不被扭曲
              // 第 42.16 版（審查）：(1) 輪廓的推移從 0.085 降到 0.05——太大時同一條背景線（例如機體後面的雷射）會被取到兩次，出現兩條；
              //   (2) 機體正面原本只沿「畫面上的法線方向」推，正對鏡頭時法線幾乎是 0，後面的東西只平移幾個像素、看起來沒被扭曲。
              //   加上一個不靠法線、緩慢流動的低頻波紋（約 0.7% 畫面寬），透過整個機身看到的東西都會晃
              float amt = (0.006 + 0.05 * e3 + 0.003 * wob) * gate;
              vec2 wv = vec2(sin(vUv.y * 21.0 + uTime * 1.3 + cn.x * 2.0) * cos(vUv.x * 9.0 - uTime * 0.7),
                             cos(vUv.x * 17.0 - uTime * 1.1 + cn.y * 2.0) * sin(vUv.y * 11.0 + uTime * 0.9));
              vec2 ckPre = uv0;
              vec2 ckS = uv0 + vec2(cn.x / uAspect, cn.y) * amt + vec2(wv.x / uAspect, wv.y) * 0.007 * gate * (1.0 - 0.6 * e3);
              // 第 42.16 版（使用者回報：雷射仍然參與迷彩折射）：被推過來的來源像素如果落在光束上（遮罩 b=1、a=0 的標記），就不推——
              //   光束不能被機體的折射「複製」到別的地方；四周多取四點，避免半解析度遮罩漏掉很細的光束
              // 第 44.43 版：光束不再寫進遮罩（改由前景不透明度圖處理），原本這裡找光束標記的五點取樣拿掉（多重取樣的輪廓邊緣會被誤認成標記）
              uv0 = ckS;
              // 第 44.43 版：前景（ANZU 前面的特效、飛彈、飛機）蓋住多少，就少扭曲多少；被推過來的來源像素是前景也一樣（不把前景的東西拖進迷彩裡）
              if (uCkFrontOn > 0.5) {
                float fo = max(texture2D(tCkFront, vUv).r, texture2D(tCkFront, uv0).r);
                uv0 = mix(uv0, ckPre, clamp(fo, 0.0, 1.0));
                ckRimF = 1.0 - clamp(fo, 0.0, 1.0);
              }
              ckRim = e3 * ck.a * uCloak * ckRimF;
            }
          }
          vec2 vUv = uv0;
          // uCenter = 飛機前進方向在畫面上的位置（消失點）。速度線與模糊都以它為中心，所以線條和飛行方向平行，不是和鏡頭方向平行
          vec2 c = vUv - uCenter; vec2 ca = vec2(c.x * uAspect, c.y); float rr = length(ca);
          float rmin = max(0.0, length(vec2((uCenter.x - 0.5) * uAspect, uCenter.y - 0.5)) - 0.6);     // 消失點在畫面外時，把半徑往內平移，線條仍會橫越畫面
          float r = rr - rmin;
          float edge = smoothstep(0.22, 0.85, r);                 // 越靠近邊緣越模糊，消失點附近保持清晰
          vec2 dir = c * (r / max(rr, 0.0001)) * (0.12 * uStrength * edge);
          vec3 col = vec3(0.0);
          for (int i = 0; i < 10; i++) col += texture2D(tDiffuse, vUv - dir * (float(i) / 9.0)).rgb;
          col /= 10.0;
          // 速度線：由中央向外放射的細亮線，隨時間向外流動
          float fq = 40.0 * (1.0 + rmin * 1.6);                   // 消失點越遠，角度切得越細，線的粗細才會一致
          float a = atan(ca.y, ca.x), seg = floor(a * fq);
          float n = hash(seg * 12.9898), ph = fract(uTime * (1.6 + n * 1.4) + n * 7.0);
          if (uFlow < 0.0) ph = 1.0 - ph;                         // 往後看時，線條朝消失點收斂
          float on = step(1.0 - uDensity, hash(seg * 3.17 + floor(uTime * (1.6 + n * 1.4) + n * 7.0) * 1.31));
          float head = 0.28 + ph * 0.75, tail = head - 0.16 - 0.1 * n;
          float along = smoothstep(tail, head - 0.02, r) * (1.0 - smoothstep(head - 0.02, head, r));
          float thin = 1.0 - smoothstep(0.12, 0.32, abs(fract(a * fq) - 0.5));
          // 速度線以半透明混色疊上去（不是加亮），不透明度上限 50%，顏色是淡藍灰，不會出現純白的線
          float la = min(0.5, on * along * thin * 0.9 * uStrength * smoothstep(0.25, 0.5, r));
          col = mix(col, vec3(0.74, 0.84, 0.94), la);
          col += vec3(0.16, 0.20, 0.24) * ckRim;      // 輪廓上一點點冷色的亮邊（空氣被壓密的折光）
          if (uCgV.z > 0.0) {
            vec3 cg = col; float cL = dot(cg, vec3(0.2126, 0.7152, 0.0722));
            cg = mix(vec3(cL), cg, uCgH.a);
            cg *= mix(uCgS.rgb, uCgH.rgb, smoothstep(0.02, 0.6, cL));
            cg = max((cg - 0.42) * uCgS.a + 0.42, 0.0);
            col = mix(col, cg, uCgV.z);
          }
          if (uGrade.a > 0.0) {      // 第 41.57 版：核爆的高溫感：整個畫面染成橘紅、對比拉高
            float L = dot(col, vec3(0.3, 0.55, 0.15));
            vec3 warm = pow(col, vec3(1.35)) * uGrade.rgb + vec3(0.1, 0.03, 0.0) * smoothstep(0.35, 1.0, L);
            col = mix(col, warm, uGrade.a);
          }
          { vec2 vq = vUv - 0.5; vq.x *= uAspect * 0.62; float vd = dot(vq, vq);
            float vg = smoothstep(0.06, 0.42, vd);
            col *= 1.0 - vg * uCgV.x;
            float rp = smoothstep(0.08, 0.40, vd) * uCgV.y;
            col = mix(col, col * vec3(0.55, 0.12, 0.10) + vec3(0.30, 0.015, 0.01), rp);
            col += vec3(1.0, 0.86, 0.66) * uCgV.w;
            // 白霧亮度跟著畫面（夜裡是灰藍色的霧，不是一片白）。第 45.24 版：這行的註解原本寫在大括號前面，把後面的 } } 吃掉，整個後製著色器編譯失敗（45.22～45.23）
            if (uCgP > 0.0) { float cl = dot(col, vec3(0.3, 0.55, 0.15)); col = mix(col, vec3(0.95, 0.97, 1.0) * (cl * 1.3 + 0.03), uCgP * (0.35 + 0.65 * (1.0 - vg))); }
          }
          gl_FragColor = vec4(col, 1.0);      // 畫面上的顏色已經是 sRGB：原樣輸出，不再轉換
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }
  private _p = new THREE.Vector3(); private _q = new THREE.Vector3(); private _r = new THREE.Vector3();
  private travelK = 1; private travelT = 0;
  private _f = new THREE.Vector3();
  /** 設定速度線的消失點：dir = 玩家飛機的前進方向（世界座標的單位向量）；null = 畫面中央 */
  setTravel(camera: THREE.Camera, pos: THREE.Vector3 | null, dir: THREE.Vector3 | null) {
    const u = this.mat.uniforms;
    if (!dir || !pos || !(dir.lengthSq() > 1e-8)) { u.uCenter.value.set(0.5, 0.5); u.uFlow.value = 1; return; }      // 第 44.86 版：0 向量不算（消失點會變成 NaN）
    camera.getWorldDirection(this._f);
    const ahead = this._f.dot(dir) >= 0;      // 前進方向在鏡頭前方；否則改用正後方那一點，線條反向流動
    // 46.01（使用者：開後燃器轉鏡頭時，速度線突然冒出一大堆）：鏡頭轉到側面時，消失點跑到畫面外很遠（最多 4 個畫面寬），
    //   整個畫面都落在速度線、邊緣模糊的範圍裡，線也被切得更密 → 一大片線。改成：視線和前進方向夾角 45° 起漸弱、70° 以上沒有；
    //   轉過 90° 換成往後看的那一刻也不會突然跳出來（強度平滑跟上，約 0.15 秒）
    { const cz = Math.abs(this._f.dot(dir)), tk = Math.max(0, Math.min(1, (cz - 0.34) / (0.71 - 0.34))), t = tk * tk * (3 - 2 * tk);
      const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - this.travelT) / 1000)); this.travelT = now;
      this.travelK += (t - this.travelK) * Math.min(1, dt / 0.15); }
    this._p.copy(camera.position).addScaledVector(dir, ahead ? 2000 : -2000).project(camera);
    let x = this._p.x * 0.5, y = this._p.y * 0.5;
    if (!isFinite(x) || !isFinite(y)) { u.uCenter.value.set(0.5, 0.5); u.uFlow.value = 1; return; }
    const d = Math.hypot(x, y);
    if (d > 4) { x *= 4 / d; y *= 4 / d; }      // 幾乎垂直於視線時，消失點在很遠的畫面外：限制距離，線條近似平行
    u.uCenter.value.set(0.5 + x, 0.5 + y); u.uFlow.value = ahead ? 1 : -1;
  }
  private grade = 0;
  /** 第 41.57 版：核爆的畫面色調（k = 0～1） */
  /** 第 45.20 版：電影調色（天氣、時刻）＋暗角＋飛彈來襲紅色脈動＋爆炸閃光。golden = 晨昏金光、night = 夜晚、storm = 陰雨 */
  private cgOn = 0; private vig = 0; private flash = 0; private punch = 0;
  setLook(on: boolean, golden: number, night: number, storm: number, vignette: number, red: number, flash: number, punch = 0) {
    this.mat.uniforms.uCgP.value = Math.min(0.85, punch); this.punch = punch;
    const u = this.mat.uniforms, S = u.uCgS.value as THREE.Vector4, H = u.uCgH.value as THREE.Vector4, V = u.uCgV.value as THREE.Vector4;
    const L = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i] - x) * t);
    // 陰影色、對比 / 亮部色、飽和度（白天 → 晨昏 → 陰雨 → 夜晚依序混合）
    let s = [0.96, 1.0, 1.05, 1.14], h = [1.05, 1.01, 0.94, 1.16];
    s = L(s, [0.86, 0.86, 1.10, 1.22], golden); h = L(h, [1.30, 1.00, 0.66, 1.28], golden);
    s = L(s, [0.90, 0.98, 1.05, 1.24], storm); h = L(h, [0.94, 1.00, 1.05, 0.66], storm);
    s = L(s, [0.76, 0.90, 1.20, 1.12], night); h = L(h, [0.90, 0.98, 1.12, 0.80], night);
    S.set(s[0], s[1], s[2], s[3]); H.set(h[0], h[1], h[2], h[3]);
    this.cgOn = on ? 1 : 0; this.vig = on ? vignette : 0; this.flash = flash;
    V.set(this.vig, red, this.cgOn, flash);
  }
  setGrade(k: number, r = 1.5, g = 0.66, b = 0.3) { this.grade = k; (this.mat.uniforms.uGrade.value as THREE.Vector4).set(r, g, b, Math.min(0.9, k)); }      // 第 45.29 版：色調可指定（Hastur 的視覺干擾用黃色）
  setSize(w: number, h: number) { this.mat.uniforms.uAspect.value = w / Math.max(1, h); }
  /** 第 41.28 版：震波（畫面折射）。依世界位置投影到畫面，半徑依距離換算；在鏡頭後面、太遠、太小的略過 */
  private waveN = 0;
  /** 第 41.28 版：自機在畫面上的範圍（中心與半徑，世界座標的球）；null = 不遮 */
  setMask(camera: THREE.PerspectiveCamera, center: THREE.Vector3 | null, radius: number) {
    const m = this.mat.uniforms.uMask.value as THREE.Vector4;
    if (!center) { m.set(0, 0, 0, 0); return; }
    const d = camera.position.distanceTo(center);
    this._p.copy(center).project(camera);
    if (this._p.z > 1 || d < 1) { m.set(0, 0, 0, 0); return; }
    const ry = (radius / (d * Math.tan((camera.fov * Math.PI) / 360))) * 0.5;      // 以畫面高度為 1
    m.set(0.5 + this._p.x * 0.5, 0.5 + this._p.y * 0.5, ry / camera.aspect, ry);
  }
  private heatN = 0;
  private _va = new THREE.Vector3(); private _vb = new THREE.Vector3(); private _vd = new THREE.Vector3();
  /**
   * 第 41.36 版：熱擾動。每一段 = 起點 s 往終點 e 的一段（最長 maxLen 公尺）、半寬 halfW 公尺、強度 power 0～1。
   *   kind 0 = 戰術雷射光束（機鼻前方 2,000 ft 內，周圍空氣扭曲）；1 = 後燃器噴嘴後方的熱氣
   */
  beginHeat() { this.heatN = 0; }
  endHeat() { this.mat.uniforms.uHN.value = this.heatN; }
  addHeat(camera: THREE.PerspectiveCamera, s: THREE.Vector3, e: THREE.Vector3, maxLen: number, halfW: number, power: number, kind: number) {
    if (this.heatN >= 8 || power <= 0.02) return;
    const H = this.mat.uniforms.uH.value as THREE.Vector4[], HW = this.mat.uniforms.uHW.value as THREE.Vector4[];
    const tanH = Math.tan((camera.fov * Math.PI) / 360), near = 1.5;      // 不用鏡頭的近平面（5 公尺）：機尾正後方的尾焰熱氣離鏡頭很近
    const d = this._vd.subVectors(e, s), full = d.length();
    if (full < 0.5) return;
    const L = Math.min(maxLen, full); d.multiplyScalar(1 / full);
    // 轉到鏡頭座標，鏡頭後方的部分裁掉
    const A = this._va.copy(s).applyMatrix4(camera.matrixWorldInverse), B = this._vb.copy(s).addScaledVector(d, L).applyMatrix4(camera.matrixWorldInverse);
    if (A.z > -near && B.z > -near) return;
    let L2 = L;
    if (A.z > -near) { const f = (A.z + near) / (A.z - B.z); A.lerp(B, f); }
    else if (B.z > -near) { const f = (A.z + near) / (A.z - B.z); B.sub(A).multiplyScalar(f).add(A); L2 = L * f; }
    const wa = Math.min(0.15, Math.max(0.003, (halfW / (-A.z * tanH)) * 0.5)), wb = Math.min(0.15, Math.max(0.003, (halfW / (-B.z * tanH)) * 0.5));
    const dA = A.length(), dB = B.length();
    A.applyMatrix4(camera.projectionMatrix); B.applyMatrix4(camera.projectionMatrix);
    if (Math.min(A.x, B.x) > 1.3 || Math.max(A.x, B.x) < -1.3 || Math.min(A.y, B.y) > 1.3 || Math.max(A.y, B.y) < -1.3) return;      // 整段在畫面外
    H[this.heatN].set(0.5 + A.x * 0.5, 0.5 + A.y * 0.5, 0.5 + B.x * 0.5, 0.5 + B.y * 0.5);
    HW[this.heatN].set(wa, wb, kind === 1 ? -Math.min(1, power) : Math.min(1, power), L2);
    (this.mat.uniforms.uHD.value as THREE.Vector2[])[this.heatN].set(Math.max(1, dA - halfW), Math.max(1, dB - halfW));
    this.heatN++;
  }
  setWaves(camera: THREE.PerspectiveCamera, waves: { p: THREE.Vector3; t: number; size: number; life?: number; r0?: number; rv?: number; amp?: number; R?: number; k?: number; gy?: number; nonExplosion?: boolean }[]) {
    const U = this.mat.uniforms.uW.value as THREE.Vector4[], WD = this.mat.uniforms.uWD.value as number[];
    let n = 0;
    const tanH = Math.tan((camera.fov * Math.PI) / 360);
    for (const w of waves) {
      if (n >= 8) break;
      if (w.t < 0) continue;      // 第 41.45 版：延遲出現的震波（音爆的第二道激波）還沒開始
      const dist = camera.position.distanceTo(w.p);
      this._p.copy(w.p).project(camera);
      if (this._p.z > 1 || dist < 5) continue;
      const e = 1 - Math.pow(1 - w.t, 3);                       // 一開始擴散得快、之後變慢
      const R = w.R !== undefined ? w.R : w.rv ? (w.r0 || 0) + w.rv * w.t * (w.life || 1) : w.size * (15 + 95 * e) * 0.8;      // 公尺（EML 的環：照白環的擴散速度）
      // 第 41.36 版：遠處的爆炸在畫面上很小，原本小於 0.4% 畫面高就略過、殼的厚度與位移也跟著變得看不見。
      //   改成畫面上至少擴散到約 7% 畫面高（照時間進度放大），遠處的爆炸也看得到一圈氣浪
      const rs = Math.max((R / (dist * tanH)) * 0.5, w.rv || w.R !== undefined ? 0.004 : 0.07 * e + 0.006);      // 以畫面高度為 1
      if (rs > 1.2) continue;
      const strength = w.k ?? Math.pow(1 - w.t, 1.5) * Math.min(1, w.t * 12) * 0.9 * (w.amp ?? 1);
      const k = strength * (w.nonExplosion ? 1 : 0.5);      // 第 41.56 版：核爆的衝擊波直接給半徑與強度
      const U2 = this.mat.uniforms.uW2.value as THREE.Vector4[];
      if (w.R !== undefined && w.gy !== undefined) {
        // 第 41.83 版：核爆的球殼：實際投影出畫面上的橫、縱半徑（透視下靠邊、靠近時是橢圓），地面以下切掉
        const cx = this._p.x, cy = this._p.y;
        this._q.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(R).add(w.p).project(camera); const ry = Math.abs(this._q.y - cy) * 0.5;
        this._q.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(R).add(w.p).project(camera); const rx = Math.abs(this._q.x - cx) * 0.5 * camera.aspect;
        if (!(ry > 0.002) || ry > 1.5) continue;
        // 地面線：爆心正下方的地面點，和它沿著鏡頭右方（水平）偏一點的另一點，投影到畫面上連成一條線；法向量指向爆心那一側
        const U3 = this.mat.uniforms.uW3.value as THREE.Vector4[];
        let cutOn = -1;
        if (w.p.y - w.gy < R) {
          this._r.setFromMatrixColumn(camera.matrixWorld, 0); this._r.y = 0;
          if (this._r.lengthSq() < 1e-6) this._r.set(1, 0, 0); this._r.normalize().multiplyScalar(Math.max(50, R * 0.5));
          this._q.set(w.p.x, w.gy, w.p.z).project(camera); const ax = this._q.x, ay = this._q.y, az = this._q.z;
          this._q.set(w.p.x + this._r.x, w.gy, w.p.z + this._r.z).project(camera);
          if (az < 1 && this._q.z < 1) {
            let nx = -(this._q.y - ay), ny = (this._q.x - ax) * camera.aspect; const L = Math.hypot(nx, ny);
            if (L > 1e-6) {
              nx /= L; ny /= L;
              if (((cx - ax) * camera.aspect) * nx + (cy - ay) * ny < 0) { nx = -nx; ny = -ny; }      // 爆心那一側是「地面上方」
              U3[n].set(0.5 + ax * 0.5, 0.5 + ay * 0.5, nx, ny); cutOn = 1;
            }
          }
        }
        U2[n].set(Math.min(3, Math.max(0.3, rx / ry)), cutOn, 1, 0);
        WD[n] = Math.max(2, dist - R);
        U[n++].set(0.5 + cx * 0.5, 0.5 + cy * 0.5, ry, k);
        continue;
      }
      U2[n].set(1, -1, 0, 0);
      WD[n] = Math.max(2, dist - R);
      U[n++].set(0.5 + this._p.x * 0.5, 0.5 + this._p.y * 0.5, rs, k);
    }
    this.waveN = n; this.mat.uniforms.uWN.value = n;
  }
  /**
   * draw：把場景畫到畫面上的函式（預設直接繪製）。之後若有速度效果，再複製畫面做模糊。
   */
  private cloak = 0;
  /** 光學迷彩的折射遮罩（StingrayView.renderMask 畫的）；k = 強度，0 或 tex = null 表示關閉 */
  setCloak(tex: THREE.Texture | null, k: number, dist = 1e9, front: THREE.Texture | null = null) {
    this.mat.uniforms.tCkFront.value = front; this.mat.uniforms.uCkFrontOn.value = front ? 1 : 0;
    this.mat.uniforms.uCkD.value = dist;
    this.cloak = tex ? k : 0;
    this.mat.uniforms.tCloak.value = tex; this.mat.uniforms.uCloak.value = this.cloak;
    const im: any = tex && (tex as any).image; if (im && im.width > 0) this.mat.uniforms.uCkTx.value.set(1 / im.width, 1 / im.height);
  }
  /** 第 42.11 版：前景遮擋物（飛機模型群組、Stingray 機體）。父節點必須是單位矩陣（GameView.root／場景本身），搬進另一個場景畫時世界位置不變 */
  private occ: THREE.Object3D[] = [];
  setOccluders(list: THREE.Object3D[], fx: THREE.Mesh[] = []) { this.occ = list; this.fxOcc = fx; }
  /** 第 42.15 版：半透明特效（雷射、震盪束、曳光彈）也當遮擋物：照各自的頂點著色器（看板式的光束），片段輸出到鏡頭的距離 */
  private fxOcc: THREE.Mesh[] = [];
  private _soft: any[] = [];
  private fxDist = new WeakMap<THREE.Material, THREE.Material>();
  private uNF = { value: new THREE.Vector2(1, 1e5) };
  private uTanFov = { value: new THREE.Vector2(1, 1) };
  private uFgRes = { value: new THREE.Vector2(1, 1) };
  private distOf(m: THREE.Material): THREE.Material {
    let d = this.fxDist.get(m);
    if (!d) {
      const sm = m as THREE.ShaderMaterial;
      if (sm.isShaderMaterial) {
        // 第 42.16 版（審查）：(1) 只有光束看得見的亮芯才算遮擋（整個看板四邊形比光束寬很多，外圍光暈不該擋住後面的震波與熱擾動）；
        //   (2) 輸出「到鏡頭的直線距離」而不是視線方向的深度，和其他前景距離、震波、熱擾動的距離同一種量（偏離畫面中央時不會變近）
        d = new THREE.ShaderMaterial({ uniforms: { ...sm.uniforms, uNF: this.uNF, uTanFov: this.uTanFov, uFgRes: this.uFgRes }, defines: { ...(sm.defines || {}) }, vertexShader: sm.vertexShader, side: sm.side,
          fragmentShader: sm.fragmentShader.replace(/void\s+main\s*\(\s*(void)?\s*\)/, 'void azrFxMain()') + `
            uniform vec2 uNF; uniform vec2 uTanFov; uniform vec2 uFgRes;
            void main(){ azrFxMain(); if (max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)) < 0.35) discard;
              float z = gl_FragCoord.z * 2.0 - 1.0; float zv = 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x));
              vec2 ndc = gl_FragCoord.xy / uFgRes * 2.0 - 1.0; gl_FragColor = vec4(zv * length(vec3(ndc * uTanFov, 1.0)), 0.0, 0.0, 1.0); }` });
        d.transparent = false; d.blending = THREE.NoBlending; d.depthWrite = true; d.depthTest = true;
      } else d = this.fgMat;      // 一般材質（實際的幾何，例如震盪束的圓柱）：直接用距離材質
      this.fxDist.set(m, d);
    }
    return d;
  }
  private fgRT: THREE.WebGLRenderTarget | null = null;
  private fgScene = new THREE.Scene();
  private fgMat = new THREE.ShaderMaterial({
    vertexShader: 'varying float vD; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = length(mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'varying float vD; void main(){ gl_FragColor = vec4(vD, 0.0, 0.0, 1.0); }', side: THREE.DoubleSide,
  });
  private fgBounds = new THREE.Vector4();
  private foregroundBounds(): THREE.Vector4 {
    const bounds = this.fgBounds.set(1, 1, 0, 0);
    const u = this.mat.uniforms;
    const aspect = u.uAspect.value as number;
    const include = (x: number, y: number, rx: number, ry: number) => {
      bounds.x = Math.min(bounds.x, x - rx);
      bounds.y = Math.min(bounds.y, y - ry);
      bounds.z = Math.max(bounds.z, x + rx);
      bounds.w = Math.max(bounds.w, y + ry);
    };
    for (let i = 0; i < this.waveN; i++) {
      const wave = u.uW.value[i], shape = u.uW2.value[i];
      // Eight Gaussian widths cover the visible wave and the displaced source samples.
      const reach = wave.z * (1 + 0.135 * shape.z) + 3.92 * Math.min(0.07, Math.max(0.008, wave.z * 0.2)) + 0.02;
      include(wave.x, wave.y, reach * shape.x / aspect, reach);
    }
    for (let i = 0; i < this.heatN; i++) {
      const line = u.uH.value[i], widths = u.uHW.value[i];
      const reach = 3.2 * Math.max(widths.x, widths.y) + 0.025;
      include(line.x, line.y, reach / aspect, reach);
      include(line.z, line.w, reach / aspect, reach);
    }
    return bounds;
  }
  private _fc = new THREE.Color();
  private fgMoved: [THREE.Object3D, THREE.Object3D][] = [];
  private fgRoots: THREE.Object3D[] = [];
  warmForeground = false;
  private renderFg(camera: THREE.Camera) {
    const r = this.renderer, u = this.mat.uniforms;
    u.uFgOn.value = 0;
    if (!this.occ.length && !this.fxOcc.length) return;
    r.getDrawingBufferSize(this.size);
    const w = Math.max(64, Math.floor(this.size.x / 2)), h = Math.max(64, Math.floor(this.size.y / 2));
    if (!this.fgRT || this.fgRT.width !== w || this.fgRT.height !== h) {
      if (this.fgRT) this.fgRT.dispose();
      this.fgRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
      this.fgRT.texture.generateMipmaps = false;
    }
    const moved = this.fgMoved, roots = this.fgRoots;
    moved.length = roots.length = 0;
    for (const o of this.occ) {
      if (!o.visible || !o.parent) continue;
      const pe = o.parent.matrixWorld.elements; if (pe[12] !== 0 || pe[13] !== 0 || pe[14] !== 0 || pe[0] !== 1 || pe[5] !== 1 || pe[10] !== 1) continue;
      moved.push([o, o.parent]); roots.push(o); this.fgScene.add(o);
    }
    if (!moved.length && !this.fxOcc.length) return;
    const prevRT = r.getRenderTarget(), a0 = r.getClearAlpha(), ac = r.autoClear, lm = camera.layers.mask;
    r.getClearColor(this._fc);
    const bounds = this.foregroundBounds();
    const left = Math.max(0, Math.floor(bounds.x * w) - 2), bottom = Math.max(0, Math.floor(bounds.y * h) - 2);
    const right = Math.min(w, Math.ceil(bounds.z * w) + 2), top = Math.min(h, Math.ceil(bounds.w * h) + 2);
    r.setRenderTarget(this.fgRT); r.setClearColor(0x000000, 0); r.clear();
    this.fgRT.scissor.set(left, bottom, Math.max(0, right - left), Math.max(0, top - bottom));
    this.fgRT.scissorTest = true;
    r.setRenderTarget(this.fgRT);
    r.autoClear = false; camera.layers.set(0);
    this.fgScene.overrideMaterial = this.fgMat;
    hideSoft(roots, this._soft);
    r.render(this.fgScene, camera);
    showAll(this._soft);
    for (const [o, p] of moved) p.add(o);
    if (this.fxOcc.length) {
      const pc = camera as THREE.PerspectiveCamera; this.uNF.value.set(pc.near, pc.far); { const t = Math.tan(pc.fov * Math.PI / 360) / (pc.zoom || 1); this.uTanFov.value.set(t * pc.aspect, t); this.uFgRes.value.set(w, h); }
      this.fgScene.overrideMaterial = null; r.autoClear = false; camera.layers.enableAll();
      const fm: [THREE.Mesh, THREE.Object3D, THREE.Material | THREE.Material[]][] = [];
      for (const o of this.fxOcc) {
        if (!o || !o.visible || !o.parent) continue;
        const pe = o.parent.matrixWorld.elements; if (pe[12] !== 0 || pe[13] !== 0 || pe[14] !== 0 || pe[0] !== 1 || pe[5] !== 1 || pe[10] !== 1) continue;
        fm.push([o, o.parent, o.material]); o.material = Array.isArray(o.material) ? o.material.map((m) => this.distOf(m)) : this.distOf(o.material); this.fgScene.add(o);
      }
      if (fm.length) r.render(this.fgScene, camera);
      for (const [o, p, m] of fm) { o.material = m; p.add(o); }
      camera.layers.set(0);
    }
    this.fgRT.scissorTest = false;
    camera.layers.mask = lm; r.autoClear = ac; r.setClearColor(this._fc, a0); r.setRenderTarget(prevRT);
    u.tFg.value = this.fgRT.texture; u.uFgOn.value = 1;
  }
  /** 第 42.15 版：作弊「停止所有物件」 */
  frozen = false;
  /** 第 42.14 版：體積雲模式（主程式每幀設定） */
  volOn = false;
  render(scene: THREE.Scene, camera: THREE.Camera, dt: number, target: number, draw?: () => void) {
    const r = this.renderer;
    if (this.warmForeground || this.waveN > 0 || this.heatN > 0) gpuPass(r, "foregroundOcclusion", () => this.renderFg(camera)); else this.mat.uniforms.uFgOn.value = 0;
    this.strength = damp(this.strength, target, target > this.strength ? 2.2 : 3, dt);
    if (!this.frozen) this.time += dt;      // 第 42.15 版：作弊「停止所有物件」時畫面折射、熱擾動也停住
    if (draw) draw(); else { r.setRenderTarget(null); gpuPass(r, "classicScene", () => r.render(scene, camera)); }
    this.mat.uniforms.uPostCloud.value = this.volOn && FX_CLOUD.tCloudOv.value && FX_CLOUD.tCloudDV.value ? 1 : 0;      // 第 42.14 版：雲的距離圖只在體積雲模式、這一幀畫完之後才有效
    if (this.strength < 0.02 && this.waveN === 0 && this.heatN === 0 && this.grade < 0.003 && this.cloak <= 0 && this.cgOn <= 0 && this.mat.uniforms.uCgV.value.y <= 0.002 && this.flash <= 0.002 && this.punch <= 0.002) return;
    r.getDrawingBufferSize(this.size);
    const w = Math.max(4, Math.floor(this.size.x)), h = Math.max(4, Math.floor(this.size.y));
    if (!this.fb || this.fb.image.width !== w || this.fb.image.height !== h) {
      if (this.fb) this.fb.dispose();
      this.fb = new THREE.FramebufferTexture(w, h);
      this.fb.minFilter = this.fb.magFilter = THREE.LinearFilter; this.fb.generateMipmaps = false;
      this.mat.uniforms.tDiffuse.value = this.fb;
    }
    r.setRenderTarget(null);
    // 12-18（ROG ?glerr=1：預覽器每次複製都 INVALID_VALUE，顯示卡上當時作用中的貼圖單元 5 綁的是 1×1 的貼圖）：three r170 的 copyFramebufferToTexture
    //   先 setTexture2D(貼圖, 0)，但這張貼圖上一幀已經當 tDiffuse 綁在單元 0，快取認為不用重綁，就連「切到單元 0」也省掉了，複製跑到別的單元上的貼圖。先切到單元 0 再複製
    r.state.activeTexture(r.getContext().TEXTURE0);
    gpuPass(r, "postFramebufferCopy", () => r.copyFramebufferToTexture(this.fb!));
    this.mat.uniforms.uStrength.value = this.strength * this.travelK; this.mat.uniforms.uTime.value = this.time; this.mat.uniforms.uDensity.value = COMMON.speedLines;
    const ac = r.autoClear; r.autoClear = false;
    gpuPass(r, "postEffects", () => r.render(this.scene, this.cam));
    r.autoClear = ac;
  }
}

/** 修補 three-clouds 0.7.6 的主光線步進。雲影和太陽方向的取樣各有自己的迴圈。 */
export function patchPrimaryCloudMarch(shader: string): string {
  const start = shader.indexOf('vec4 marchClouds(');
  const end = shader.indexOf('frontDepth =', start);
  if (start < 0 || end < 0) throw new Error('找不到體積雲主光線步進');

  const source = shader.slice(start, end);
  const setup = /float stepSize = minStepSize[^;]*;[\s\S]*?vec3 position = rayDistance \* rayDirection \+ rayOrigin;/;
  const skip = /      stepSize \*= perspectiveStepScale;\r?\n      rayDistance \+= mix\(stepSize, maxStepSize, min\(1\.0, mipLevel\)\);\r?\n/g;
  const advance = /    \/\/ Take a shorter step because we've already hit the clouds\.\r?\n    stepSize \*= perspectiveStepScale;\r?\n    rayDistance \+= stepSize;\r?\n/;
  const signature = /(const vec2 rayNearFar,)(\r?\n  const float cosTheta,)/;
  const call = /(color = marchClouds\(\s*rayOrigin,\s*rayDirection,\s*rayNearFar,)(\s*cosTheta,)/;
  if (!setup.test(source) || Array.from(source.matchAll(skip)).length !== 2 || !advance.test(source) ||
      !signature.test(source) || !call.test(shader)) {
    throw new Error('體積雲主光線步進與 three-clouds 0.7.6 的預期結構不符');
  }

  const march = source.replace(signature, '$1\n  const float samplingSpan,$2')
    .replace('out float frontDepth,', 'out float frontDepth, out float nearbyOpticalDepth,')
    .replace(setup, `float steps = float(max(maxIterationCount, 1));
  // 海面、地形只能截短視線，不能改掉前方的取樣分布。
  float span = max(maxRayDistance, samplingSpan);
  float initialStep = min(minStepSize + (perspectiveStepScale - 1.0) * rayNearFar.x, maxStepSize);
  float linearSpan = min(span, initialStep * steps);
  float distantSpan = span - linearSpan;
  nearbyOpticalDepth = 0.0;
  float covered = 0.0;
  for (int i = 0; i < maxIterationCount; ++i) {
    if (covered >= maxRayDistance) break;
    float u = float(i + 1) / steps;
    float nextCovered = min(maxRayDistance, linearSpan * u + distantSpan * u * u * u);
    float stepSize = nextCovered - covered;
    float rayDistance = covered + stepSize * jitter;
    covered = nextCovered;
    vec3 position = rayDistance * rayDirection + rayOrigin;`)
    .replace('{ float nearFade', `{
      float nearSpan = clamp(185.0 - rayNearFar.x - covered + stepSize, 0.0, stepSize);
      nearbyOpticalDepth += media.extinction * nearSpan;
      float nearFade`)
    .replace(skip, '')
    .replace(advance, '');
  if (!march.includes('nearbyOpticalDepth +=') || !march.includes('out float nearbyOpticalDepth')) {
    throw new Error('Missing primary cloud mist integration anchors');
  }
  // 第 43.29 版（效能，結果不變）：多重散射近似每個有雲的取樣點都要算 MULTI_SCATTERING_OCTAVES（8）個八度，
  //   每個八度 2 次 Henyey-Greenstein（各一次 pow）＋1 次 exp。相位函數只跟這條光線的 cosθ 有關，整條光線共用，
  //   所以在光線開始前算好每個八度的權重；exp(-τ·0.5^i) 從最小的八度開始，往上每次平方（exp(-τ·0.5^(i-1)) = exp(-τ·0.5^i)²）。
  //   數學上和原本完全相同：每個取樣點從 16 次 pow＋8 次 exp 變成 1 次 exp＋7 次乘法
  const MS = `
float msWeight[MULTI_SCATTERING_OCTAVES];
void msInit(const float cosTheta) {
  float a = 1.0;
  for (int i = 0; i < MULTI_SCATTERING_OCTAVES; ++i) { msWeight[i] = a * phaseFunction(cosTheta, a); a *= 0.5; }
}
float msApprox(const float opticalDepth) {
  float e = exp(-opticalDepth * exp2(-float(MULTI_SCATTERING_OCTAVES - 1)));
  float s = msWeight[MULTI_SCATTERING_OCTAVES - 1] * e;
  for (int i = MULTI_SCATTERING_OCTAVES - 2; i >= 0; --i) { e *= e; s += msWeight[i] * e; }
  return s;
}
`;
  const call0 = 'sunIrradiance * approximateMultipleScattering(opticalDepth, cosTheta)';
  if (!march.includes(call0)) throw new Error('找不到多重散射的呼叫');
  const brace = march.indexOf('{');
  const march2 = march.slice(0, brace + 1) + '\n  msInit(cosTheta);' + march.slice(brace + 1);
  const marchFinal = MS + march2.replace(call0, 'sunIrradiance * msApprox(opticalDepth)');
  return (shader.slice(0, start) + marchFinal + shader.slice(end))
    .replace('out vec3 outputDepthVelocity;', 'out vec4 outputDepthVelocity;')
    .split('outputDepthVelocity = vec3(0.0);').join('outputDepthVelocity = vec4(0.0);')
    .replace('vec3 depthVelocity =', 'float nearbyOpticalDepth = 0.0;\n  vec3 depthVelocity =')
    .replace(/(\s+marchedFrontDepth,)(\s+sampleCount)/, '$1 nearbyOpticalDepth,$2')
    .replace('outputDepthVelocity = depthVelocity;', 'outputDepthVelocity = vec4(depthVelocity, 1.0 - exp(-nearbyOpticalDepth));')
    .replace(call, `$1
      // 用雲層外緣安排步進。地平線下方的射線最多只走到地球表面，所以不必為穿過地球保留步數。
      min((cameraHeight < minHeight ? min(intersections.second.z, maxRayDistance) : intersections.second.z) - rayNearFar.x,
          2.0 * sqrt(maxHeight * (2.0 * bottomRadius + maxHeight))),$2`);
}

/** 從 s[open] 的 '(' 起找到對應的 ')'，回傳引數字串陣列與結尾位置 */
function parseCall(s: string, open: number): { args: string[]; end: number } {
  let depth = 0, last = open + 1; const args: string[] = [];
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) { args.push(s.slice(last, i).trim()); return { args, end: i + 1 }; } }
    else if (c === ',' && depth === 1) { args.push(s.slice(last, i).trim()); last = i + 1; }
  }
  throw new Error('括號不成對');
}

/**
 * 12-17（雲第一次畫出來時卡 34～37 秒，Chrome 約 40 秒就會重啟顯示卡）：Windows 的 D3D 編譯器會把每個函式呼叫整段展開。
 *   雲的主光線步進裡呼叫了三次 marchOpticalDepth（往太陽、往核爆、往月亮），每一次都把整個天氣取樣＋雲密度取樣（雲著色器最大的兩段）
 *   各展開一份，加上主步進本身共四份。這裡把三次合成一個小迴圈、只呼叫一次（迴圈次數用 uniform uOdN＝3，編譯器不能把它展開回三份），
 *   展開的份數從四份變兩份。每個方向的步數、方向、結果完全照原本，畫面不變；核爆、月光沒開時照原本跳過。?odm=0 回原本寫法比較。
 *   要在 cloudBlast（改步數）之後套；只改主雲著色器。回傳 null 表示找不到預期的結構（不套用）。
 */
export function mergeOpticalDepthMarches(shader: string): string | null {
  const start = shader.indexOf('vec4 marchClouds(');
  const stop = start < 0 ? -1 : shader.indexOf('frontDepth =', start);
  if (start < 0 || stop < 0) return null;
  let body = shader.slice(start, stop);
  type Call = { stmt0: number; stmt1: number; lhs: string; args: string[] };
  const calls: Call[] = [];
  const re = /float (\w+) = marchOpticalDepth\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const p = parseCall(body, m.index + m[0].length - 1);
    if (body[p.end] !== ';' || p.args.length !== 6 || p.args[0] !== 'position') return null;
    calls.push({ stmt0: m.index, stmt1: p.end + 1, lhs: m[1], args: p.args });
  }
  const sun = calls.find((c) => c.args[1] === 'sunDirection'), blast = calls.find((c) => c.args[1] === 'blastDir'), moon = calls.find((c) => c.args[1] === 'uMoonDirE');
  if (calls.length !== 3 || !sun || !blast || !moon || sun.lhs !== 'opticalDepth') return null;
  const bk = 'vec3 blastDir = transpose(mat3(ecefToWorldMatrix)) * toBlast * inversesqrt(max(1.0, d2));';
  if (!body.includes('if (uBlastEnergy.x + uBlastEnergy.y > 0.001) {') || !body.includes('if (uMoonCol.b > 0.0001) {') || !body.includes(bk)) return null;
  if (!(sun.stmt0 < blast.stmt0 && blast.stmt0 < moon.stmt0)) return null;
  const merged = `float ${sun.lhs} = 0.0; float gOdBlast = 0.0, gOdMoon = 0.0;
      {
        bool odB = uBlastEnergy.x + uBlastEnergy.y > 0.001, odM = uMoonCol.b > 0.0001;
        vec3 odBD = vec3(0.0);
        if (odB) { vec3 toBlast = uBlastPosition - ecefToWorld(position); float d2 = dot(toBlast, toBlast); ${bk.replace('vec3 blastDir', 'odBD')} }
        for (int k = 0; k < uOdN; ++k) {
          if ((k == 1 && !odB) || (k == 2 && !odM)) continue;
          vec3 odDir = k == 0 ? ${sun.args[1]} : k == 1 ? odBD : ${moon.args[1]};
          int odCount = k == 0 ? (${sun.args[2]}) : k == 1 ? (${blast.args[2]}) : (${moon.args[2]});
          float odDist = 0.0;
          float odVal = marchOpticalDepth(position, odDir, odCount, ${sun.args[3]}, ${sun.args[4]}, odDist);
          if (k == 0) { ${sun.lhs} = odVal; ${sun.args[5]} = odDist; } else if (k == 1) gOdBlast = odVal; else gOdMoon = odVal;
        }
      }`;
  // 由後往前換，位置才不會跑掉
  body = body.slice(0, moon.stmt0) + `float ${moon.lhs} = gOdMoon;` + body.slice(moon.stmt1);
  body = body.slice(0, blast.stmt0) + `float ${blast.lhs} = gOdBlast;` + body.slice(blast.stmt1);
  body = body.slice(0, sun.stmt0) + merged + body.slice(sun.stmt1);
  const out = shader.slice(0, start) + 'uniform int uOdN;\n' + body + shader.slice(stop);
  return (out.match(/marchOpticalDepth\(/g) || []).length === (shader.match(/marchOpticalDepth\(/g) || []).length - 2 ? out : null;
}

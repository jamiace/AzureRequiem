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

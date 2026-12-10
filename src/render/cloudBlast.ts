/** 近中遠雲、朝太陽的密度取樣及雲影使用同一個逆向位移。受光和積分仍使用實際世界位置。 */
export function patchCloudBlast(shader: string): string {
  const sample = 'WeatherSample weather = sampleWeather(uv, height, mipLevel);';
  const position = /(vec3 position = rayDistance \* rayDirection \+ rayOrigin;)(?=\s*(?:vec2 uv = getGlobeUv\(position\);\s*)?float height = length\(position\) - bottomRadius;)/g;
  const height = 'float height = length(position) - bottomRadius;';
  if (!shader.includes(sample) || !position.test(shader) || !shader.includes('vec2 uv = getGlobeUv(position);') ||
      !shader.includes('MediaSample media = sampleMedia(weather, position, uv,')) {
    throw new Error('找不到核爆雲層密度取樣位置');
  }
  const warp = `uniform vec4 uNk; uniform vec4 uNkB; uniform vec4 uNk2; uniform vec4 uNkB2;
// 42.96: density scale applied by the restore fade at the latest sample (1 = not faded).
float nkFadeW = 1.0;
float nukeWarp1(vec2 worldXZ, inout vec3 position, vec4 uNk, vec4 uNkB, inout float remaining) {
  if (uNkB.x <= 0.0) return 1.0;
  vec2 delta = worldXZ - uNk.xy;
  float radiusSquared = dot(delta, delta);
  if (!(radiusSquared < uNk.w * uNk.w)) return 1.0;
  float r = sqrt(radiusSquared);
  remaining = max(remaining, uNkB.x * (1.0 - smoothstep(uNk.w * 0.9, uNk.w, r)));
  float holeRadius = uNk.z;
  float rimWidth = max(uNk.w - holeRadius, 100.0);
  float rim = clamp((r - holeRadius) / rimWidth, 0.0, 1.0);
  float retreat = holeRadius * (1.0 - smoothstep(0.0, 1.0, rim));
  float relief = smoothstep(0.0, 0.15, rim) * (1.0 - smoothstep(0.32, 0.88, rim));
  float lift = min(850.0, holeRadius * 0.075) * relief;
  vec2 radial = r > 1e-3 ? delta / r : vec2(0.0);
  vec3 displaced = vec3(-radial.x * min(retreat, r), -lift, -radial.y * min(retreat, r));
  if (!any(isnan(displaced)) && !any(isinf(displaced))) position += transpose(mat3(ecefToWorldMatrix)) * displaced;
  float hole = smoothstep(holeRadius * 0.88, holeRadius * 1.07 + 1.0, r);
  return mix(1.0, hole, smoothstep(0.0, 600.0, holeRadius)) * (1.0 + uNkB.y * relief);
}
float nukeWarp(inout vec3 position, out float restore) {
  restore = 0.0;
  if (uNkB.x <= 0.0 && uNkB2.x <= 0.0) return 1.0;
  vec2 worldXZ = (ecefToWorldMatrix * vec4(position - altitudeCorrection, 1.0)).xz;
  float remaining = 0.0;
  float k = nukeWarp1(worldXZ, position, uNk, uNkB, remaining);
  k *= nukeWarp1(worldXZ, position, uNk2, uNkB2, remaining);
  if (remaining > 0.0) restore = 1.0 - remaining;
  return k;
}
WeatherSample sampleWeather(`;
  // 42.96: cheaper hole recovery with the same blend as 42.95.
  //   42.95 read the weather map and the 3D cloud shape at both the pushed-out and the original position on every
  //   step inside the outer ring (R2 = 1.8 R + 1.5 km, about 38 km), through three sampleMedia call sites under
  //   per-pixel branches. A GPU warp runs every branch any of its pixels needs, so recovery cost about 3x the open hole
  //   on an RTX 3070 Laptop.
  //   - Hole interior (warp factor 0): the pushed-out field is empty, so only the original field is read, scaled by
  //     restore. Same result as 42.95 with one read instead of two.
  //   - Ring (both fields can exist): both are still read and blended by restore exactly as in 42.95, but through one
  //     shared sampleMedia call in a two-pass loop. (A one-field-per-step pick was tried and rejected: when one weight
  //     is small it shows as grain in the ring early in recovery.)
  const out = shader.replace('WeatherSample sampleWeather(', warp)
    .replace(position, `$1
    vec3 nkPos = position; float nkRestore; float nkK = nukeWarp(nkPos, nkRestore);
    float nkScale = 1.0;
    bool nkBoth = false;
    if (nkRestore > 0.0) {
      if (nkK <= 0.0 || nkRestore >= 1.0) {
        nkScale = nkK <= 0.0 ? nkRestore : 1.0;
        nkPos = position; nkK = 1.0;
      } else nkBoth = true;
    }`)
    .split('vec2 uv = getGlobeUv(position);').join('vec2 uv = getGlobeUv(nkPos);')
    .split(height).join(height + '\n    float nkHeight = (uNkB.x > 0.0 || uNkB2.x > 0.0) ? length(nkPos) - bottomRadius : height;')
    .split('insideLayerIntervals(height)').join('insideLayerIntervals(nkHeight) && (!nkBoth || insideLayerIntervals(height))')
    .split(sample).join(`WeatherSample weather = sampleWeather(uv, nkHeight, mipLevel);
    weather.density *= nkK;
    WeatherSample nkWeather2 = weather;
    vec2 nkUv2 = uv;
    if (nkBoth) {
      nkUv2 = getGlobeUv(position);
      nkWeather2 = sampleWeather(nkUv2, height, mipLevel);
    }`)
    .split('greaterThan(weather.density, vec4(minDensity))').join('greaterThan(max(weather.density, nkWeather2.density), vec4(minDensity))')
    .replace(/MediaSample media = sampleMedia\(weather, position, uv, mipLevel, jitter(, sampleCount)?\);/g, `MediaSample media = MediaSample(0.0, vec4(0.0), 0.0, 0.0);
    // The fade scales the sampled media, not the weather density: scaling the weather density would thin the cloud
    //   edges through the shape remap instead of fading the cloud in place.
    nkFadeW = nkScale;
    {
      vec4 nkWeights = vec4(0.0);
      int nkPasses = nkBoth ? 2 : 1;
      for (int nkI = 0; nkI < 2; ++nkI) {
        if (nkI >= nkPasses) break;
        WeatherSample nkWs = weather;      // WebGL: no ?: on structs
        if (nkI == 1) nkWs = nkWeather2;
        if (!any(greaterThan(nkWs.density, vec4(0.0)))) continue;
        float nkWt = nkBoth ? (nkI == 0 ? 1.0 - nkRestore : nkRestore) : nkScale;
        MediaSample nkM = sampleMedia(nkWs, nkI == 0 ? nkPos : position, nkI == 0 ? uv : nkUv2, mipLevel, jitter$1);
        float nkE = nkM.extinction * nkWt;
        // sampleMedia's weight is density / densitySum and is NaN when the shape remap zeroes the density;
        //   NaN * 0 is still NaN, so only add weights that carry extinction (as 42.95 did).
        if (nkE > 0.0) nkWeights += nkM.weight * nkE;
        media.extinction += nkE;
        media.scattering += nkM.scattering * nkWt;
      }
      media.weight = nkWeights / max(media.extinction, 1e-8);
    }`);
  return patchFadedLighting(out);
}
/**
 * 42.96: during hole recovery the original clouds fade in as density x restore. While that weight is below one half
 *   these samples are faint, but each one still ran the full 4-step sun march and 3-step nuke-light march, and being
 *   nearly transparent they never end the ray early. This made the start of recovery cost about 4x the open hole.
 *   Faint faded samples now march 1 step toward the sun and the blast; unfaded clouds keep the full march.
 *   Only the primary cloud shader has these loops; other shaders pass through unchanged.
 */
function patchFadedLighting(shader: string): string {
  const start = shader.indexOf('vec4 marchClouds(');
  const blast = 'min(maxIterationCountToSun, 3)';
  // The shadow shader has its own marchClouds without lighting; only the primary shader carries the blast-light march.
  if (start < 0 || !shader.includes(blast)) return shader;
  const gate = 'if (media.extinction > minExtinction) {';
  const at = shader.indexOf(gate, start);
  const sun = /(marchOpticalDepth\(\s*position,\s*sunDirection,\s*)maxIterationCountToSun(,)/;
  if (at < 0 || !sun.test(shader.slice(start))) throw new Error('找不到雲的受光取樣位置');
  let out = shader.slice(0, at) + 'float nkLit = nkFadeW;\n    ' + shader.slice(at);
  const head = out.slice(0, start), body = out.slice(start);
  out = head + body.replace(sun, '$1(nkLit < 0.5 ? min(maxIterationCountToSun, 1) : maxIterationCountToSun)$2')
    .replace(blast, 'min(nkLit < 0.5 ? 1 : maxIterationCountToSun, 3)');
  return out;
}

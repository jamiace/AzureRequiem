/**
 * 第 44.04 版（使用者：Chrome 的記憶體快照拍到 22% 就把遊戲弄當了）：遊戲自己的「記憶體統計」。
 *   從遊戲物件（window.__game）出發，沿著屬性一路往下走，把看得到的大型資料加總：
 *   型別陣列／ArrayBuffer（位元組數）、AudioBuffer（取樣數 × 聲道 × 4）、一般陣列（每格約 8 位元組）、字串（每字 2 位元組）、Map／Set。
 *   每一塊資料只算一次（算在第一次走到它的路徑上）。結果：各路徑（前三層）的總量、最大的 60 塊、各種類的總量。
 *   這不是完整的記憶體快照（只看得到從遊戲物件走得到的東西，也不含物件本身的額外開銷），但不會像快照那樣把頁面撐爆。
 */
export interface CensusItem { path: string; bytes: number; kind: string }

export function memCensus(root: any, extraRoots: Record<string, any> = {}, maxNodes = 4_000_000) {
  const seen = new WeakSet<object>();
  const byPrefix = new Map<string, number>(), byKind = new Map<string, number>();
  const big: CensusItem[] = [];
  let nodes = 0, total = 0;
  const add = (path: string, bytes: number, kind: string) => {
    if (bytes <= 0) return;
    total += bytes;
    const pre = path.split('.').slice(0, 3).join('.');
    byPrefix.set(pre, (byPrefix.get(pre) || 0) + bytes);
    byKind.set(kind, (byKind.get(kind) || 0) + bytes);
    if (bytes >= 256 * 1024) big.push({ path, bytes, kind });
  };
  const stack: [any, string, number][] = [[root, 'game', 0]];
  for (const k in extraRoots) stack.push([extraRoots[k], k, 0]);
  const AB = typeof AudioBuffer !== 'undefined' ? AudioBuffer : null;
  while (stack.length && nodes < maxNodes) {
    const [o, path, depth] = stack.pop()!;
    if (o === null || o === undefined) continue;
    const t = typeof o;
    if (t === 'string') { if (o.length > 4096) add(path, o.length * 2, 'string'); continue; }
    if (t !== 'object' && t !== 'function') continue;
    if (seen.has(o)) continue;
    seen.add(o); nodes++;
    if (ArrayBuffer.isView(o)) { add(path, (o as ArrayBufferView).byteLength, (o as any).constructor?.name || 'TypedArray'); if ((o as any).buffer && !seen.has((o as any).buffer)) seen.add((o as any).buffer); continue; }
    if (o instanceof ArrayBuffer) { add(path, o.byteLength, 'ArrayBuffer'); continue; }
    if (AB && o instanceof AB) { add(path, o.length * o.numberOfChannels * 4, 'AudioBuffer'); continue; }
    if (typeof HTMLImageElement !== 'undefined' && o instanceof HTMLImageElement) { add(path, (o.naturalWidth || 0) * (o.naturalHeight || 0) * 4, 'Image(解碼後估計)'); continue; }
    if (typeof HTMLCanvasElement !== 'undefined' && o instanceof HTMLCanvasElement) { add(path, o.width * o.height * 4, 'Canvas'); continue; }
    if (typeof ImageBitmap !== 'undefined' && o instanceof ImageBitmap) { add(path, o.width * o.height * 4, 'ImageBitmap'); continue; }
    if (typeof Node !== 'undefined' && o instanceof Node) continue;      // 網頁元素不往下走
    if (o === window || (typeof WebGL2RenderingContext !== 'undefined' && o instanceof WebGL2RenderingContext)) continue;
    if (depth > 18) continue;
    if (Array.isArray(o)) {
      add(path, o.length * 8, 'Array');
      const n = o.length;
      for (let i = 0; i < n; i++) { const v = o[i]; if (v && typeof v === 'object') stack.push([v, path + '[]', depth + 1]); else if (typeof v === 'string' && v.length > 4096) add(path + '[]', v.length * 2, 'string'); }
      continue;
    }
    if (o instanceof Map) {
      add(path, o.size * 40, 'Map');
      for (const [k, v] of o) { if (v && typeof v === 'object') stack.push([v, path + '{}', depth + 1]); else if (typeof v === 'string') add(path + '{}', v.length * 2, 'string'); if (k && typeof k === 'object') stack.push([k, path + '{k}', depth + 1]); }
      continue;
    }
    if (o instanceof Set) { add(path, o.size * 24, 'Set'); for (const v of o) if (v && typeof v === 'object') stack.push([v, path + '{}', depth + 1]); continue; }
    let keys: string[];
    try { keys = Object.keys(o); } catch { continue; }
    for (const k of keys) {
      let v: any; try { v = o[k]; } catch { continue; }
      if (v && (typeof v === 'object' || typeof v === 'function')) stack.push([v, path + '.' + k, depth + 1]);
      else if (typeof v === 'string' && v.length > 4096) add(path + '.' + k, v.length * 2, 'string');
    }
  }
  const MB = (b: number) => Math.round(b / 1048576 * 10) / 10;
  const mem = (performance as any).memory;
  return {
    note: '單位 MB。只算從遊戲物件走得到的大型資料（型別陣列、音訊、陣列、字串、圖片），每塊只算一次；物件本身的額外開銷不含在內。',
    jsHeapMB: mem ? MB(mem.usedJSHeapSize) : null, jsHeapLimitMB: mem ? MB(mem.jsHeapSizeLimit) : null,
    countedMB: MB(total), nodes, truncated: nodes >= maxNodes,
    byKind: [...byKind].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ kind: k, MB: MB(v) })),
    byPath: [...byPrefix].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([k, v]) => ({ path: k, MB: MB(v) })),
    biggest: big.sort((a, b) => b.bytes - a.bytes).slice(0, 60).map((x) => ({ path: x.path, kind: x.kind, MB: MB(x.bytes) })),
  };
}

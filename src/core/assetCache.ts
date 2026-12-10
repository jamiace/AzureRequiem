/**
 * 第 42.13 版（使用者指定：不要每次都重新下載，就算是新版本的程式，也要先比對本機已有的資源檔，有新版才下載）。
 *
 * 大型資源檔（音效包、語音包、機體模型、配樂）存在瀏覽器的 Cache Storage（關掉網頁、重開電腦都還在）。
 * 每次開遊戲先向伺服器要這個檔案的「指紋」：只下載開頭 64 KB 與結尾 64 KB（HTTP Range），加上檔案總長度。
 *   指紋和本機存的那一份相同 → 直接用本機的，不下載；不同（檔案換過）或本機沒有 → 下載整個檔案並存起來。
 * 為什麼不用伺服器的 ETag／Last-Modified：GitHub Pages 每次推送都會重建整個網站，所有檔案的時間都變了，
 *   瀏覽器的一般快取因此把沒改過的檔案也全部重新下載。
 * 伺服器不支援 Range（回 200 而不是 206）時，第一次的探測就已經拿到整個檔案，直接用它。
 * 瀏覽器不支援 Cache Storage（例如以 file:// 開啟、非安全連線）時，照一般方式下載。
 */
const CACHE = 'azr-assets-v1';
const PART = 65536;

function fnv(h: number, b: Uint8Array) { for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619) >>> 0; } return h; }
function sigOf(total: number, head: Uint8Array, tail: Uint8Array) { return `${total}:${fnv(2166136261, head).toString(16)}:${fnv(2166136261, tail).toString(16)}`; }

async function open(): Promise<Cache | null> {
  try { if (typeof caches === 'undefined' || !window.isSecureContext) return null; return await caches.open(CACHE); } catch { return null; }
}
const abs = (url: string) => new URL(url, location.href).href;

/** 下載（或從本機取得）一個資源檔，回傳 Response 物件（status 200）；找不到回傳 null */
async function get(url: string, signal?: AbortSignal): Promise<Response | null> {
  const c = await open();
  if (!c) { try { const r = await fetch(url, { signal }); return r.ok ? r : null; } catch { return null; } }
  const key = abs(url);
  let head: Response;
  try { head = await fetch(url, { headers: { Range: `bytes=0-${PART - 1}` }, cache: 'no-store', signal }); } catch {
    // 離線：有本機的就用本機的
    const m = await c.match(key); return m || null;
  }
  if (head.status === 404) return null;
  if (head.status === 200) {      // 伺服器不支援 Range：已經是整個檔案
    const buf = new Uint8Array(await head.arrayBuffer());
    const sig = sigOf(buf.length, buf.subarray(0, PART), buf.subarray(Math.max(0, buf.length - PART)));
    const res = new Response(buf, { headers: { 'x-azr-sig': sig, 'content-type': head.headers.get('content-type') || 'application/octet-stream' } });
    try { await c.put(key, res.clone()); } catch { /* 空間不足：照樣使用 */ }
    return res;
  }
  if (head.status !== 206) { const m = await c.match(key); return m || null; }
  const cr = head.headers.get('content-range') || '', total = Number(cr.split('/')[1]);
  const hb = new Uint8Array(await head.arrayBuffer());
  if (!(total > 0)) { const r = await fetch(url, { cache: 'no-store', signal }); return r.ok ? r : null; }
  let tb = hb;
  if (total > PART) {
    try { const t = await fetch(url, { headers: { Range: `bytes=${Math.max(0, total - PART)}-${total - 1}` }, cache: 'no-store', signal }); tb = new Uint8Array(await t.arrayBuffer()); } catch { tb = new Uint8Array(0); }
  }
  const sig = sigOf(total, hb, tb.subarray(Math.max(0, tb.length - PART)));
  const old = await c.match(key);
  if (old && old.headers.get('x-azr-sig') === sig) { STATS.hit++; return old; }
  STATS.miss++;
  const r = await fetch(url, { cache: 'no-store', signal });
  if (!r.ok) return old || null;
  const blob = await r.blob();
  // 存起來的指紋用整個檔案重算（探測與下載之間檔案剛好換掉時，才不會存錯）
  const full = new Uint8Array(await blob.arrayBuffer());
  const sig2 = sigOf(full.length, full.subarray(0, PART), full.subarray(Math.max(0, full.length - PART)));
  const res = new Response(blob, { headers: { 'x-azr-sig': sig2, 'content-type': r.headers.get('content-type') || 'application/octet-stream' } });
  try { await c.put(key, res.clone()); } catch { /* 空間不足：照樣使用 */ }
  return res;
}
/** 本機命中／重新下載的次數（設定頁、除錯用） */
export const STATS = { hit: 0, miss: 0 };
export async function cachedBuffer(url: string, timeoutMs?: number): Promise<ArrayBuffer | null> {
  if (!timeoutMs) {
    const response = await get(url);
    return response ? response.arrayBuffer() : null;
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs);
  });
  try {
    const download = get(url, controller.signal).then(response => response?.arrayBuffer() ?? null).catch(() => null);
    return await Promise.race([download, deadline]);
  } finally { clearTimeout(timer); }
}
export async function cachedBlob(url: string): Promise<Blob | null> { const r = await get(url); return r ? r.blob() : null; }

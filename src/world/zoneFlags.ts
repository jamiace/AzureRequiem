/**
 * ⑦階段 b2（A/B 開關，預設關）：?zb2=1 全圖地面由同一個網格產生器＋同一個材質畫（OuterTerrain 擴到本體，本體 72 m 網格不畫）；
 *   ?zb2=2 同上，再加本體的畫在地面上的道路（柏油、標線、路燈；多用 2 個取樣器，共 15 個）。手機（低畫質）不開。
 *   不用 ?ab=：?ab=tri／?ab=1／?ab=lod 是 AzrTest 的量測模式，要能和這個開關一起用。
 */
const Q = typeof location !== 'undefined' ? location.search : '';
const m = /[?&]zb2=(\d)/.exec(Q);
export const ZB2 = m ? +m[1] : 0;

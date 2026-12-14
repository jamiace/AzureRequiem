/**
 * 第 45.26 版：第三關的場景區塊（建築、樹、高架橋）改成「分幀建立」。
 * 以前鏡頭移動時，每幀最多建一整塊；在 RTX 4080 筆電上實測，一塊高架橋 66 ms、樹 20 ms、建築 12 ms，飛行中就是一次次的卡頓。
 * 現在每個系統每幀只用固定的毫秒數（BUILD_MS），一塊分好幾幀建完；讀取時（sync）不限時間，一次建完。
 */
export type BuildJob = Generator<void, void, void>;
/** 各系統每幀可用的毫秒數【提案】：合計約 2.4 ms，飛行中每幀仍在 16.7 ms 內 */
export const BUILD_MS = { city: 0.8, trees: 1.0, via: 0.6 };
/** 執行工作直到做完或用完 ms 毫秒；做完回傳 true */
export function runJob(job: BuildJob, ms: number): boolean {
  const t0 = performance.now();
  for (;;) { if (job.next().done) return true; if (performance.now() - t0 >= ms) return false; }
}
/** 一次做完（讀取時） */
export function finishJob(job: BuildJob) { while (!job.next().done) { /* 繼續 */ } }

import { traceSection } from '../debug/FrameTrace';
/** 46.13：載入、建置的耗時紀錄（超過 30 ms 才印 [perf]），找開場卡頓用。46.15：?trace=1 時每段都記進逐幀追蹤 */
export function perfRun<T>(name: string, f: () => T): T {
  const t0 = performance.now(); const r = f(); const dt = performance.now() - t0;
  if (dt > 30) console.info('[perf]', name, Math.round(dt), 'ms');
  traceSection(name, dt);
  return r;
}

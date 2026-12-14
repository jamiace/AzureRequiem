import { PERF, ps } from '../src/core/Perf';
(globalThis as any).PerformanceObserver = class { constructor(_: any) {} observe() {} disconnect() {} };
PERF.start();
let t = 0;
for (let i = 0; i < 120; i++) {
  t += i === 50 ? 80 : 16.7;
  PERF.beginFrame(t, i / 60);
  ps('sim', () => { const e = performance.now() + 0.2; while (performance.now() < e); });
  PERF.pb('render'); PERF.pe('render'); PERF.count('drawCalls', 100 + i);
  if (i === 10) PERF.tag('phase 2');
  PERF.endFrame();
}
PERF.stop();
const s = PERF.summary();
console.log(PERF.frames.length, s.avgFps, JSON.stringify(s.cpu.sim), s.frameHistogram, s.worstFrames[0].dt, s.counts.drawCalls.max, PERF.marks.length);

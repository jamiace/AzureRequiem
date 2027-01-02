// UE5 移植的匯出程式用：瀏覽器全域物件的替身（Image、document、localStorage），要在任何遊戲模組之前 import
//   做法同 test/d01audit-test.ts；localStorage 是記憶體版（不寫檔）
const mem: Record<string, string> = {};
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
};
export {};
// Unreal 版的觀音山隧道洞口（網頁版不打開）
import { applyPortals } from '../../src/world/guanyinPortals';
applyPortals();

// 46.69：t64_ends_sample、t64_profile_off 用：不套用 d03T64Ends（要在其他模組之前載入）。環境變數 AZR_T64=drop：只拿掉舊線、改匝道，不加新線
declare const process: any;
(globalThis as any).__AZR_T64 = process.env.AZR_T64 || 'off';
export {};

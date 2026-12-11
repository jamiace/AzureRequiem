/**
 * 46.xx（導演：「loading畫面不用顯示FPS」）：右上角的 FPS 只在真的開始玩之後顯示。
 *   讀取畫面一律不顯示：開遊戲時預先編譯著色器（bootWarming，背後會「出擊」一次）、出擊前的黑畫面與預熱
 *   （launchPending、loadShown、waitingModels、compilingSortie、fxWarm）、從黑畫面淡入（introT ≥ 0），
 *   以及換關（一樣走出擊的讀取流程）。遊戲開始後照玩家的設定（showFps）顯示，和原本一樣。
 */
export interface FpsGateState {
  showFps?: boolean; mode: string;
  loadShown: boolean; launchPending: boolean; waitingModels: boolean; bootWarming: boolean;
  compiling: boolean; fxWarm: number; introT: number;
}
export function fpsVisible(s: FpsGateState): boolean {
  if (s.showFps === false || s.mode !== 'playing') return false;
  if (s.loadShown || s.launchPending || s.waitingModels || s.bootWarming || s.compiling) return false;
  return !(s.fxWarm > 0) && !(s.introT >= 0);
}

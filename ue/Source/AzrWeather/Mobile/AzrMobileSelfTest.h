// 手機版自動走查（只給測試）：命令列加 -AzrMobileTest=輸出資料夾 才會跑，跑完自己關掉。
//   電腦版交付的就是正式版（Shipping），所以正式版也要能跑：測的和給出去的是同一個檔。結果寫在該資料夾的 result.txt。
#pragma once
class AAzrMobileGameMode;
/** 開始飛行時呼叫一次；沒有給參數就什麼都不做 */
void AzrMobileSelfTestStart(AAzrMobileGameMode* Game);

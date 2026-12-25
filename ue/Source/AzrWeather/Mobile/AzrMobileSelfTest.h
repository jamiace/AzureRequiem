// 手機版自動走查（只給測試）：命令列加 -AzrMobileTest=輸出資料夾 才會跑，跑完自己關掉；正式版（Shipping）不編。
#pragma once
class AAzrMobileGameMode;
/** 開始飛行時呼叫一次；沒有給參數就什麼都不做 */
void AzrMobileSelfTestStart(AAzrMobileGameMode* Game);

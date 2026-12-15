# 舊筆記壓縮檔（2026-12-15 整理）

`舊筆記_至46.86.zip` 裡的檔案已經過期或被取代，平常不用讀；要查歷史再解開。

| 檔案 | 為什麼歸檔 | 仍有用的部分搬到 |
|---|---|---|
| `ACCEPTANCE.md`（360 KB） | 逐版修改紀錄，只寫到 42.97，之後沒有更新 | 無（版本歷史改看 git log） |
| `Azure_Requiem_完整開發交接文件_45.28.md` | 被 45.45 版完整取代（章節相同） | — |
| `Azure_Requiem_完整開發交接文件_45.45.md` | 寫於雲端沙盒時代：原始碼位置、部署方式（Dropbox、device_commit_files、交 zip）、待辦都已過時 | 圖層、著色器注意、預熱流程、測試工具、已知陷阱 → `docs/技術筆記.md`；協作規則 → `CLAUDE.md` |
| `讀取與預熱規則.md` | 原則與實作分散，和交接文件第 9 章重複 | 原則 → `CLAUDE.md`；實作 → `docs/技術筆記.md` 第 4 章 |

解開：`python -c "import zipfile;zipfile.ZipFile('docs/archive/舊筆記_至46.86.zip').extractall('<暫存資料夾>')"`。git 歷史裡也有原檔。

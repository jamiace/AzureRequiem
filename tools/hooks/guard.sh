#!/bin/sh
# 47.01（導演：GitHub 只放原始碼）：擋住素材、建置輸出、大檔進 repo。pre-commit 檢查暫存區，pre-push 檢查要推的 commit。
# 規則不放寬；真的需要的小檔寫進 tools/hooks/allow.txt（一行一個路徑）。
BLOCK_EXT='\.(ktx|ktx2|glb|gltf|bin|zip|7z|rar|exe|msi|npy|tif|tiff|mp4|webm|mov|wav|blend|fbx|psd)$'
BLOCK_DIR='(^|/)(dist|deploy|assets|assets_local|release|node_modules|photo_tiers|photo17o)/'
MAX=1048576
ROOT=$(git rev-parse --show-toplevel)
ALLOW="$ROOT/tools/hooks/allow.txt"
bad=0
check() {   # $1 = 路徑, $2 = blob
  p="$1"
  if [ -f "$ALLOW" ] && grep -qxF "$p" "$ALLOW"; then return; fi
  if printf '%s\n' "$p" | grep -qiE "$BLOCK_EXT"; then echo "  擋：素材／二進位檔  $p"; bad=1; return; fi
  if printf '%s\n' "$p" | grep -qE "$BLOCK_DIR"; then echo "  擋：建置輸出／素材資料夾  $p"; bad=1; return; fi
  if [ -n "$2" ]; then s=$(git cat-file -s "$2" 2>/dev/null || echo 0); else s=0; fi
  if [ "$s" -gt "$MAX" ]; then echo "  擋：檔案超過 1 MB（$s bytes）  $p"; bad=1; fi
}
mode="$1"
if [ "$mode" = "pre-commit" ]; then
  out=$(git -c core.quotepath=off diff --cached --name-only --diff-filter=ACMR | while IFS= read -r p; do b=$(git ls-files -s -- "$p" | awk '{print $2}'); check "$p" "$b"; done)
else
  out=""
  while read -r lref lsha rref rsha; do
    [ "$lsha" = "0000000000000000000000000000000000000000" ] && continue
    if [ "$rsha" = "0000000000000000000000000000000000000000" ]; then range="$lsha --not --remotes"; else range="$rsha..$lsha"; fi
    o=$(git rev-list $range | while read -r c; do git -c core.quotepath=off diff-tree -r --no-commit-id --diff-filter=ACMR "$c" | while read -r m1 m2 s1 s2 st p; do check "$p" "$s2"; done; done)
    out="$out$o"
  done
fi
if [ -n "$out" ]; then
  echo "$out" | sort -u
  echo "拒絕：GitHub 只放原始碼。素材、建置輸出、大檔請放 D:\\azr_store（見 CLAUDE.md）。"
  exit 1
fi
exit 0

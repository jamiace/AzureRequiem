#!/bin/bash
# 雲端容器第一次準備（root 跑）。用法：bash setup.sh <repo 的 worktree>
# 需要環境變數 GHCR_TOKEN（只能下載 Epic 映像）。不要印出、不要寫進檔案
set -e
D=$(cd "$(dirname "$0")" && pwd); W=$(realpath "$1"); A=/opt/azr
[ -n "$GHCR_TOKEN" ] || { echo "沒有 GHCR_TOKEN"; exit 1; }
[ "$(df --output=avail -BG / | tail -1 | tr -dc 0-9)" -ge 55 ] || { echo "硬碟剩不到 55 GB"; exit 1; }
apt-get install -y -qq mesa-vulkan-drivers vulkan-tools libvulkan1 pigz >/dev/null
pip install -q numpy pillow scipy numba
id ue >/dev/null 2>&1 || useradd -m ue            # Unreal 不肯用 root 跑
mkdir -p /opt/ue5 $A/ddc $A/out $A/import /tmp/xr /tmp/pull
cp "$D"/*.sh "$D"/*.py "$D"/*.json $A/; cp "$D"/pull.py "$D"/exclude.txt /tmp/pull/
(cd /tmp/pull && python3 -I pull.py $(seq 15 29))      # 0～14 層是作業系統，不用
[ "$W" = $A/proj ] || ln -sfn "$W" $A/proj
mkdir -p "$W/ue/Config/Linux"; cp "$D/LinuxEngine.ini" "$W/ue/Config/Linux/"
chown -R ue:ue /opt/ue5 $A "$W" /tmp/xr; chmod 700 /tmp/xr; chmod a+rx $A/*.sh
echo "引擎好了。接著看 README 第 2 步"
